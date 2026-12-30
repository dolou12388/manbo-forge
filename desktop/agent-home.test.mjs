import {expect,test} from 'bun:test'
import {draftMember,memberFor,homeViews,homeDetails,memberContext,firstReceipt} from './agent-home.mjs'
import {scopeFor,snapshotFor} from './runtime-state.mjs'

function fixture(){
  const p={id:'project',root:'D:/sandbox'}
  const db={profile:'user-1',key:'offline',projects:[p],models:['test'],sessions:[],profiles:{}}
  const input={name:'A',model:'test',capability:'',soul:'',note:'one',facts:[],effort:'default',permission:'default',skills:[]}
  const a=draftMember(db,p,input)
  const s={id:'home',agentId:a.id,projectId:p.id,root:p.root,messages:[{role:'user',turnId:'turn'}]}
  a.homeId=s.id;db.agentHomes=[a];db.sessions=[s];db.active=s.id
  return {db,p,s,a,input}
}
test('scope binds native checkpoints to the owner, member, project and chat',()=>{
  const {db,s,a}=fixture()
  expect(memberFor(db,s)).toBe(a)
  const other={...s,id:'work'}
  db.sessions.push(other)
  expect(memberFor(db,other)).toBe(a)
  const scope=scopeFor(db,s)
  s.native={scope,version:1,data:{info:{id:'native',metadata:{manboSession:s.id}},messages:[]}}
  expect(snapshotFor(db,s)).toEqual(s.native.data)
  for(const patch of [{agentId:'other'},{projectId:'other'},{session:'other'},{profile:'user-2'}]){
    s.native={scope:{...scope,...patch},version:1,data:{info:{id:'native',metadata:{manboSession:s.id}},messages:[]}}
    expect(()=>snapshotFor(db,s)).toThrow()
  }
  db.profile='user-2'
  expect(homeViews(db)).toEqual([])
  expect(()=>memberFor(db,s)).toThrow()
})
test('optimistic edits preserve SOUL and prevent deleted facts from returning',()=>{
  const {db,p,s,a}=fixture()
  const edit={...homeDetails(db,s),note:'two',soul:'user edits'}
  const next=draftMember(db,p,edit)
  db.agentHomes=[next]
  expect(()=>draftMember(db,p,edit)).toThrow()
  const form=homeDetails(db,s)
  const forgotten=draftMember(db,p,{...form,note:'',facts:form.facts.map(f=>({...f,text:''}))})
  db.agentHomes=[forgotten]
  expect(forgotten.facts.every(f=>f.deleted&&!f.text)).toBe(true)
  expect(homeDetails(db,s).facts).toEqual([])
  expect(memberContext(forgotten,s).text).toContain('user edits')
  expect(()=>draftMember(db,p,{...form,note:''})).toThrow()
  expect(()=>draftMember(db,p,{...form,revision:forgotten.revision,soul:undefined,note:''})).toThrow()
})
test('first run only commits a successful direct Home turn with matching generation',()=>{
  const {s,a}=fixture()
  s.native={data:{}}
  const j={directMemberTurn:true,memberRevision:a.revision,runId:'turn',answer:{runState:'succeeded',turnId:'turn'}}
  expect(memberContext(a,s).text).toContain('询问')
  for(const patch of [{directMemberTurn:false},{memberRevision:0},{scheduleRun:{}},{stopping:true},{recoveryRun:true},{answer:{runState:'failed'}}])
    expect(firstReceipt(a,s,{...j,...patch},1)).toBeNull()
  expect(firstReceipt(a,{...s,id:'other'},j,1)).toBeNull()
  expect(firstReceipt(a,s,j,0)).toBeNull()
  const active=firstReceipt(a,s,j,1)
  expect(active.firstRun).toBe('active')
  expect(active.revision).toBe(a.revision)
  expect(memberContext(active,s).text).not.toContain('询问')
  expect(firstReceipt(active,s,j,1)).toBeNull()
})

test('project, owner, scope and credentials are checked independently',()=>{
  const {db,p,s,a,input}=fixture()
  for(const patch of [{name:'a'},{model:'unknown'},{permission:'full'},{soul:'secret-fixture'},{skills:['missing']}]){
    expect(()=>draftMember(db,p,{...input,name:'B',...patch},['secret-fixture'],{skills:[]})).toThrow()
  }
  p.archived=true
  expect(()=>memberFor(db,s)).toThrow()
  expect(homeViews(db)).toEqual([])
  p.archived=false
  s.root='D:/other'
  expect(()=>memberFor(db,s)).toThrow()
  expect(a.firstRun).toBe('pending')
})
