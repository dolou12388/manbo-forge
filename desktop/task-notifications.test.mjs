import {test,expect} from 'bun:test'
import {createHash} from 'node:crypto'
import {createTaskNotices,taskNoticeOwner,taskNotificationsEnabled,setTaskNotifications,taskNoticeText} from './task-notifications.mjs'
const profile=key=>'key-'+createHash('sha256').update(key).digest('hex')
test('default, strict owner, encrypted-store serialization and independent account/Key opt-outs',()=>{
  const a='synthetic-key-A',b='synthetic-key-B',db={key:a,profile:profile(a)}
  expect(taskNoticeOwner(db)).toBe(profile(a));expect(taskNotificationsEnabled(db)).toBe(true)
  setTaskNotifications(db,false);expect(taskNotificationsEnabled(db)).toBe(false)
  const reopened=JSON.parse(JSON.stringify(db));expect(taskNotificationsEnabled(reopened)).toBe(false)
  db.key=b;db.profile=profile(b);expect(taskNotificationsEnabled(db)).toBe(true)
  setTaskNotifications(db,true);db.key=a;db.profile=profile(a);expect(taskNotificationsEnabled(db)).toBe(false)
  db.key='rotated-synthetic-account-key';db.account={id:11};db.profile='user-11';expect(taskNotificationsEnabled(db)).toBe(true)
  setTaskNotifications(db,false);db.key='other-rotated-key';expect(taskNotificationsEnabled(db)).toBe(false)
  db.account={id:12};db.profile='user-12';expect(taskNotificationsEnabled(db)).toBe(true)
  db.profile='user-11';expect(taskNotificationsEnabled(db)).toBe(false);expect(()=>setTaskNotifications(db,true)).toThrow()
  db.key='';expect(taskNotificationsEnabled(db)).toBe(false)
  Object.assign(db,{key:a,profile:profile(a),account:null,taskNotificationPreferences:[]});expect(taskNotificationsEnabled(db)).toBe(false)
  expect(()=>setTaskNotifications(db,'true')).toThrow()
  setTaskNotifications(db,true);expect(taskNotificationsEnabled(db)).toBe(true)
})
function fixture(){
  let t=1000,seq=0,changes=0
  const timers=new Map(),jobs=new Map(),sessions=new Set(),native=[],opened=[]
  const c={owner:'test-owner',enabled:true,foreground:true,closed:false}
  let n
  n=createTaskNotices({context:()=>({...c}),now:()=>t,uid:()=>String(++seq),
    timer:(fn,ms)=>{const id=++seq;timers.set(id,{fn,at:t+ms});return id},cancelTimer:id=>timers.delete(id),
    valid:x=>x.owner===c.owner&&sessions.has(x.session)&&!x.session.archived&&x.projectId===x.session.projectId&&x.root===x.session.root&&(!x.session.project||!x.session.project.archived)&&
      (x.terminal?!jobs.has(x.sessionId)||jobs.get(x.sessionId)===x.job:jobs.get(x.sessionId)===x.job&&(x.kind==='tracking'||!x.job.stopping&&!x.job.finalizing&&(x.kind!=='approval'||x.job.approval?.info?.id===x.approvalId))),
    presentNative:(payload,events)=>{const row={payload,events,closed:false};native.push(row);return ()=>{row.closed=true}},
    open:id=>{const row=n.take(id);if(row)opened.push(row)},changed:()=>changes++})
  function advance(ms){const end=t+ms;for(;;){const due=[...timers].filter(([,x])=>x.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;t=due[1].at;timers.delete(due[0]);due[1].fn()}t=end}
  function job(id='a',props={}){
    const s={id,title:'PRIVATE TASK NAME',root:'D:\\private\\path',project:{archived:false}},j={id,runId:'run-'+id+'-'+seq,session:s,answer:{text:'PRIVATE RESULT',tools:[],team:[]},prompt:'PRIVATE PROMPT',...props}
    sessions.add(s);jobs.set(id,j);return j
  }
  function finish(j,outcome){jobs.delete(j.id);n.finish(j,outcome);n.observe()}
  return {n,c,jobs,sessions,native,opened,job,finish,advance,timers,changes:()=>changes}
}
test('one start, one true milestone, throttled distinct approvals, a committed terminal; no per-tool/tokens chatter',()=>{
  const f=fixture(),j=f.job(),{n}=f
  n.track(j);expect(n.view().map(x=>x.kind)).toEqual(['started'])
  n.track(j);for(let i=0;i<100;i++)n.observe()
  expect(n.view()).toHaveLength(1)
  j.answer.tools.push({phase:'completed',output:'PRIVATE TOOL'})
  f.advance(29_999);n.observe();expect(n.view()).toEqual([])
  f.advance(1);expect(n.view()[0].kind).toBe('milestone')
  const first=n.view()[0].id
  n.observe();expect(n.view()[0].id).toBe(first)
  j.approval={info:{id:'ap1',title:'PRIVATE APPROVAL',detail:'SECRET'}};n.observe()
  expect(n.view()[0].kind).toBe('approval');const ap=n.view()[0].id
  expect(JSON.stringify(n.view())).not.toContain('PRIVATE')
  n.observe();expect(n.view()[0].id).toBe(ap)
  j.approval=null;n.observe();expect(n.take(ap)).toBeNull()
  j.approval={info:{id:'ap2'}};n.observe();expect(n.view()).toEqual([])
  f.advance(60_001);j.approval={info:{id:'ap3'}};n.observe();expect(n.view()[0].kind).toBe('approval')
  f.finish(j,'succeeded');expect(n.view()[0].kind).toBe('succeeded')
  f.finish(j,'failed');expect(n.view()[0].kind).toBe('succeeded')
  f.advance(8000);expect(n.view()).toEqual([]);expect(f.timers.size).toBe(0)
})
test('native/app exclusive, fixed payload, prior closed, click only valid same run and no approval authority',()=>{
  const f=fixture(),j=f.job();f.c.foreground=false;f.n.track(j)
  expect(f.n.view()).toEqual([]);expect(f.native).toHaveLength(1)
  expect(Object.keys(f.native[0].payload).sort()).toEqual(['body','id','silent','title'])
  expect(f.native[0].payload.body).toBe(taskNoticeText('started'))
  expect(JSON.stringify(f.native[0].payload)).not.toContain('PRIVATE')
  j.approval={info:{id:'current'}};
  f.n.observe();expect(f.native).toHaveLength(2);expect(f.native[0].closed).toBe(true)
  f.native[0].events.open();expect(f.opened).toEqual([])
  f.native[1].events.open();expect(f.opened).toHaveLength(1);expect(f.opened[0].sessionId).toBe(j.id);expect(f.opened[0].approvalId).toBe('current')
  expect(j.approval.info.id).toBe('current')
  f.c.foreground=true;j.stopping=true;j.finalizing=true;f.n.observe();expect(f.n.view()).toEqual([])
  f.finish(j,'stopped');expect(f.n.view()[0].kind).toBe('stopped');expect(f.native).toHaveLength(2)
  const old=f.n.view()[0].id;j.session.archived=true;expect(f.n.take(old)).toBeNull()
})
test('disable, project/session retirement, account switch and quit remove all receipts; no scheduled double notice',()=>{
  const f=fixture();f.c.foreground=false
  const scheduled=f.job('scheduled',{scheduleRun:{id:'one'}});f.n.track(scheduled);f.finish(scheduled,'succeeded');expect(f.native).toEqual([])
  const a=f.job('a');f.n.track(a);const e=f.native.at(-1);expect(e.closed).toBe(false)
  f.c.enabled=false;f.n.observe();expect(e.closed).toBe(true);e.events.open();expect(f.opened).toEqual([])
  f.finish(a,'succeeded');expect(f.native).toHaveLength(1)
  f.c.enabled=true;const b=f.job('b');f.n.track(b);const eb=f.native.at(-1)
  b.session.project.archived=true;f.n.observe();expect(eb.closed).toBe(true)
  const c=f.job('c');f.n.track(c);const ec=f.native.at(-1);f.sessions.delete(c.session);ec.events.open();expect(f.opened).toEqual([])
  const d=f.job('d');f.n.track(d);const ed=f.native.at(-1);f.c.owner='other';f.n.observe();expect(ed.closed).toBe(true)
  ed.events.open();expect(f.opened).toEqual([])
  f.c.owner='test-owner';f.n.observe();ed.events.open();expect(f.opened).toEqual([])
  const e2=f.job('e');f.n.track(e2);const end=f.native.at(-1);f.n.close();expect(end.closed).toBe(true);expect(f.timers.size).toBe(0)
  end.events.open();expect(f.opened).toEqual([]);f.finish(e2,'failed');expect(f.native.at(-1)).toBe(end)
})
test('at most 3 notices, exact replacement, silent stalled-run reminder and no fabricated progress percent',()=>{
  const f=fixture()
  for(const id of ['a','b','c','d'])f.n.track(f.job(id))
  expect(f.n.view()).toHaveLength(3)
  f.advance(120_000);expect(f.n.view()).toHaveLength(3);expect(f.n.view().every(x=>x.kind==='progress'&&!x.text.includes('%'))).toBe(true)
  f.n.close();expect(f.timers.size).toBe(0)
})
test('only the current dialog suppresses its duplicate prompt and a handoff has no success toast',()=>{
  const f=fixture(),j=f.job(),{n}=f
  n.track(j);j.approval={info:{id:'private-approval'}};n.observe()
  expect(n.view('other')[0].currentApproval).toBeUndefined()
  expect(n.view('private-approval')[0].currentApproval).toBe(true)
  expect(JSON.stringify(n.view('private-approval'))).not.toContain('private-approval')
  f.finish(j,'background')
  expect(n.view()).toEqual([])
  expect(f.timers.size).toBe(0)
})
test('async native failure uses the same app popup; changed project binding rejects an old callback',()=>{
  const f=fixture();f.c.foreground=false
  const j=f.job('native-failed');f.n.track(j)
  const n=f.native[0]
  n.events.failed();expect(n.closed).toBe(true);expect(f.n.view()).toHaveLength(1)
  expect(f.n.view()[0].kind).toBe('started');expect(f.n.view()[0].id).toBe(n.payload.id)
  j.session.root='D:\\another-project'
  expect(f.n.take(n.payload.id)).toBeNull();n.events.open();expect(f.opened).toEqual([])
  expect(f.n.view()).toEqual([]);f.n.close()
})
