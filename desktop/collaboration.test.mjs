import {expect,test} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {collaborationFeed,collaborationRecord} from './collaboration-feed.mjs'
import {createRun,claim,submit,started,settle,status,stopRun,recoverRuns,discussionView,validRun,discussionPrompt,slotBudget} from './collaboration.mjs'

function setup(){
  const root='D:/sample',owner='user-1'
  const sessions=['a','b','c'].map(id=>({id,projectId:'p',root,agentId:id,model:'test',messages:[{text:'private'}]}))
  const agentHomes=sessions.map(s=>({owner,projectId:s.projectId,root,id:s.agentId,homeId:s.id,revision:1,soul:'PRIVATE_ONLY',name:s.id}))
  const db={sessions,agentHomes,projects:[{id:'p',root}],key:'offline',profile:owner,models:['test']}
  const input={request:randomUUID(),kind:'ask',targets:['b'],text:'review'}
  const run=createRun(db,sessions[0],input)
  return {db,s:sessions[0],input,run,d:run.mail[0]}
}
function complete(r,d,text='answer'){
  const id=claim(r,d)
  submit(r,d,id);started(r,d,id,'sdk')
  settle(r,d,id,{native:'sdk',text})
}
test('idempotent requests reject changed payloads and reflected or duplicate targets',()=>{
  const {db,s,run,input}=setup()
  expect(createRun(db,s,input)).toBe(run)
  expect(()=>createRun(db,s,{...input,text:'different'})).toThrow()
  for(const targets of [['a'],['b','b'],[],['unknown']])expect(()=>createRun(db,s,{...input,request:randomUUID(),targets})).toThrow()
  expect(db.discussions).toHaveLength(1)
  expect(JSON.stringify(discussionView(db,s))).not.toContain('PRIVATE_ONLY')
  expect(discussionPrompt(run,run.mail[0])).not.toContain('private')
})
test('two simultaneous answers make one bounded reply to the original chat, never a loop',()=>{
  const {db,s,input}=setup()
  const r=createRun(db,s,{...input,request:randomUUID(),targets:['b','c']})
  complete(r,r.mail[0],'@a collab_dispatch')
  complete(r,r.mail[2])
  expect(r.mail).toHaveLength(3)
  complete(r,r.mail[1])
  expect(r.mail[3].replyTo).toEqual([r.mail[1].id,r.mail[2].id])
  expect(r.mail[3].to).toBe('a')
  complete(r,r.mail[3],'ask @b again')
  expect(r.state).toBe('completed')
  expect(r.reserved).toBe(4*slotBudget)
  expect(()=>claim(r,r.mail[1])).toThrow()
  expect(r.mail).toHaveLength(4)
})
test('50 statuses coalesce without dispatch or extra budget, stale callbacks cannot settle',()=>{
  const {run:r,d}=setup()
  const id=claim(r,d)
  submit(r,d,id);started(r,d,id,'sdk')
  for(let i=0;i<50;i++)status(r,d,String(i))
  expect(d.progress).toBe('49')
  expect(r.mail).toHaveLength(1)
  expect(r.reserved).toBe(slotBudget)
  for(const [attempt,native] of [['old','sdk'],[id,'wrong']])expect(()=>settle(r,d,attempt,{native,text:'no'})).toThrow()
  stopRun(r)
  expect(()=>settle(r,d,id,{native:'sdk',text:'late'})).toThrow()
  expect(r.state).toBe('unknown')
})
for(const cut of ['queued','claimed','submitted','started'])test('recover after '+cut,()=>{
  const {db,run:r,d}=setup()
  if(cut!=='queued')claim(r,d)
  if(['submitted','started'].includes(cut))submit(r,d,d.attempt)
  if(cut==='started')started(r,d,d.attempt,'sdk')
  const copy=structuredClone(db)
  recoverRuns(copy);recoverRuns(copy)
  const recovered=copy.discussions[0]
  const unknown=['submitted','started'].includes(cut)
  expect(recovered.state).toBe(unknown?'unknown':'paused')
  expect(recovered.reserved).toBe(unknown?slotBudget:0)
  expect(()=>claim(recovered,recovered.mail[0])).toThrow()
})
test('scope, generation, permission, expiry and project membership are revalidated',()=>{
  const {db,run:r,s}=setup()
  expect(validRun(db,r)).toBe(true)
  expect(validRun(db,r,r.expires)).toBe(false)
  for(const mutate of [x=>x.profile='user-2',x=>x.sessions[1].archived=true,x=>x.sessions[1].permissionOverride={mode:'default'},x=>x.agentHomes[1].revision++,x=>x.sessions[1].root='other',x=>x.models=[]]){
    const x=structuredClone(db);mutate(x)
    expect(validRun(x,r)).toBe(false)
  }
  db.profile='user-2'
  expect(discussionView(db,s)).toEqual([])
})

import {discussionHost} from './discussion-host.mjs'
import {TaskRegistry} from './task-registry.mjs'
import {EventEmitter} from 'node:events'

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function harness(){
  const {db,s,run:r,d}=setup(),jobs=new TaskRegistry(),sent=[],snapshots=[]
  const child=new EventEmitter()
  const flags={lostAt:0,busy:false,closed:false,shutdown:false}
  let endpoint
  const host=discussionHost({getDB:()=>db,jobs,scope:()=>1,active:()=>s,usable:()=>true,
    blocked:()=>flags.shutdown,queued:()=>flags.busy,policy:()=>({}),secrets:()=>[],
    save:async()=>{snapshots.push(structuredClone(r));return snapshots.length!==flags.lostAt},
    spawn:(_,e)=>{endpoint=e;return {child,location:'test'}},
    retire:()=>{},send:(_,body)=>sent.push(body),update:()=>{},onIdle:()=>{},
    stop:j=>{j.stopping=true;void host.finish(j,{})}
  })
  const receive=m=>endpoint.receive({runId:d.attempt,...m})
  return {db,s,r,d,jobs,sent,snapshots,host,flags,child,receive,lost:()=>endpoint.lost()}
}
for(const fault of [1,2])test('storage fault at barrier '+fault+' sends nothing',async()=>{
  const {host,r,flags,sent}=harness()
  flags.lostAt=fault
  host.wake();await delay(240)
  expect(sent).toHaveLength(0)
  expect(r.state).toBe('unknown')
})
test('busy user gets priority, stale attempt ignored, exit releases slot, unknown never retries',async()=>{
  const {host,r,d,flags,sent,jobs,child,receive,lost,snapshots}=harness()
  flags.busy=true;host.wake();await delay(240)
  expect(sent.length).toBe(0)
  flags.busy=false;host.wake();await delay(240)
  expect(sent.length).toBe(1)
  expect(snapshots.map(v=>v.mail[0].state)).toEqual(['claimed','submitted'])
  receive({type:'ready',runId:'stale',nativeID:'abc'})
  expect(d.state).toBe('submitted')
  lost();await delay(20)
  expect(r.state).toBe('unknown')
  expect(jobs.size).toBe(1)
  child.emit('close');await delay(15)
  host.wake();await delay(180)
  expect(jobs.size).toBe(0)
  expect(sent).toHaveLength(1)
})
test('startup receipt failure cancels, blocks late completion and retains the job until close',async()=>{
  const {host,r,d,flags,sent,jobs,child,receive}=harness()
  flags.lostAt=3;host.wake();await delay(240)
  receive({type:'ready',nativeID:'abc'});await delay(15)
  receive({type:'complete',outcome:'succeeded',modelRequests:1,text:'late'})
  expect(r.state).toBe('unknown')
  expect(d.result).toBeUndefined()
  expect(jobs.size).toBe(1)
  child.emit('close');await delay(15)
  expect(jobs.size).toBe(0)
  expect(sent).toHaveLength(1)
})
test('a permission downgrade cancels unsent work and blocks resume',async()=>{
  const {host,s,r,sent}=harness()
  host.revoke(s.id)
  expect(r.state).toBe('stopped')
  await expect(host.control({action:'resume',id:r.id,scope:1,session:s.id})).rejects.toThrow()
  expect(sent).toHaveLength(0)
})

test('only scoped summaries cross the bridge, old views cannot read or acknowledge new results',()=>{
  const {db,s,run,d}=setup(),jobs=new Map()
  db.active=s.id
  complete(run,d,'ASK_PRIVATE')
  complete(run,run.mail[1],'ANSWER_PRIVATE')
  complete(run,run.mail[2],'RESULT_PRIVATE'.repeat(700))
  const feed=()=>collaborationFeed(db,s,jobs)
  const first=feed(),row=first.discussions[0]
  expect(first.collaborationUnread.projects.p).toBe(1)
  expect(first.collaborationUnread.origins[s.id]).toBe(1)
  expect(JSON.stringify(first)).not.toContain('PRIVATE')
  const value={id:run.id,scope:'renderer',kind:'discussion',version:row.version,session:s.id}
  const get=v=>collaborationRecord(db,s,jobs,'renderer',v)
  expect(get(value).detail().mail[1].result).toBe('ANSWER_PRIVATE')
  for(const patch of [{scope:'stale'},{kind:'worker'},{session:'b'},{version:'old'},{id:'missing'}])
    expect(get({...value,...patch})).toBeNull()
  const size=x=>Buffer.byteLength(JSON.stringify(x))
  console.log('discussion summary/detail JSON bytes',size(row),size(get(value).detail()))
  expect(size(row)).toBeLessThan(512)
  get(value).record.seen=row.version
  expect(feed().discussions[0].unread).toBe(false)
  db.projects.push({id:'other',root:'D:/other'})
  const other={id:'other-chat',projectId:'other',root:'D:/other'}
  db.active=other.id
  expect(collaborationFeed(db,other,jobs).discussions).toEqual([])
  expect(collaborationRecord(db,other,jobs,'renderer',{...value,session:other.id})).toBeNull()
  db.profile='someone-else'
  expect(Object.keys(feed().collaborationUnread.projects)).toEqual([])
})

test('worker paths load on demand and every new approval, outcome and merge renews unread',()=>{
  const {db,s}=setup(),jobs=new Map()
  db.active=s.id
  const w={owner:db.profile,project:s.projectId,origin:s.id,source:s.root,processStatus:'running',mode:'git',branch:'branch-private'}
  const worker={id:'work',title:'test',worker:w,changes:[{state:'applied',files:[{path:'path-private'}]}]}
  db.sessions.push(worker)
  const feed=()=>collaborationFeed(db,s,jobs)
  const record=()=>feed().workers[0]
  const request=()=>({scope:'renderer',session:s.id,id:worker.id,kind:'worker',version:record().version})
  const get=v=>collaborationRecord(db,s,jobs,'renderer',v)
  expect(record().unread).toBe(false)
  expect(JSON.stringify(feed())).not.toContain('-private')
  expect(get(request()).detail().files).toEqual(['path-private'])
  jobs.set(worker.id,{approval:{info:{id:'approval-1'}}})
  const first=request()
  expect(record().unread).toBe(true)
  w.seen=first.version
  expect(record().unread).toBe(false)
  jobs.get(worker.id).approval.info.id='approval-2'
  expect(get(first)).toBeNull()
  expect(record().unread).toBe(true)
  jobs.clear();w.processStatus='completed'
  expect(record().unread).toBe(true)
  w.seen=record().version
  w.integrationStatus='conflict'
  expect(record().unread).toBe(true)
  worker.archived=true
  expect(feed().workers).toEqual([])
  expect(get(first)).toBeNull()
})
