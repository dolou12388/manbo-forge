import {test,expect} from 'bun:test'
import {admitAuto,eligibleProfiles,upsertProfile,removeProfile,rosterContext,prepareRosterReference} from './agent-roster.mjs'
import {autoPlan,manualPlan,runAssistant,teamContext} from './team.mjs'
import {keyProfile,normalizeStore,switchProfile,importLegacyKey} from './runtime-state.mjs'
import {GuidanceTurn} from './guidance-runtime.mjs'
const models=['claude-fixture','gpt-fixture','third-fixture']
const front={name:'界面设计师',model:models[0],capability:'前端组件和交互设计',enabled:true}
const back={name:'接口工程师',model:models[1],capability:'后端接口与数据库',enabled:true}
const pair=()=>upsertProfile(upsertProfile([],front,models),back,models)
const admission=(profiles,limit=2)=>admitAuto({text:'设计与接口',mode:'roster',limit},models,profiles)
test('two independent named roles bind exact distinct models in real child run payloads; replies keep snapshots',async()=>{
  const profiles=pair(),policy=admission(profiles)
  const rows=autoPlan({tasks:[{agentId:profiles[1].id,task:'接口审查'},{agentId:profiles[0].id,task:'界面审查'}]},policy,models)
  const wire=[],receivers=[],pending=[]
  for(const row of rows){
    const runId='turn-'+wire.length
    pending.push(runAssistant({row,input:{text:'设计与接口',runId,workspace:false},signal:new AbortController().signal,
      launch:cb=>{receivers.push(cb);return {location:'isolated'}},send:(_,msg)=>wire.push(msg),retire:()=>{},update(){},read:()=>{throw Error('unexpected')},redact:s=>s}))
  }
  expect(wire.map(m=>m.model)).toEqual([models[1],models[0]])
  expect(wire.every(m=>m.assistant&&!m.autoLimit&&!m.rosterIds)).toBe(true)
  expect(wire[0].guidanceContexts[0].text).toContain(back.capability)
  expect(JSON.stringify(wire[0])).not.toContain(front.capability)
  expect(wire[1].text).toContain('界面审查')
  for(const [i,msg] of wire.entries())await receivers[i]({runId:msg.runId,type:'complete',outcome:'succeeded',text:'ok'})
  await Promise.all(pending)
  const edited=upsertProfile(profiles,{...front,id:profiles[0].id,name:'新角色名',model:models[2]},models)
  expect(edited[0].id).toBe(profiles[0].id)
  expect(teamContext(rows).text).toContain(front.name)
  expect(teamContext(rows).text).not.toContain('新角色名')
  expect(policy.profiles[0].model).toBe(models[0])
  expect(Object.isFrozen(policy.profiles[0])).toBe(true)
})
test('route validation rejects entire batch before billing; unknown, disabled, stale, injection and duplicate are not substituted',()=>{
  const roles=pair()
  const disabled=upsertProfile(roles,{...front,name:'停用角色',enabled:false},models)
  const policy=admission(disabled)
  const a={agentId:roles[0].id,task:'Check API'},b={agentId:roles[1].id,task:'look at layout'}
  for(const args of [null,{},[],{tasks:[a],model:models[1]},{tasks:[a,{...b,agentId:disabled[2].id}]},{tasks:[a,{...b,agentId:'unknown'}]},
    {tasks:[a,{...b,agentId:a.agentId}]},{tasks:[a,{...b,task:'  Ｃｈｅｃｋ    API  '}]},{tasks:[{...a,model:models[2]}]},{tasks:[{...a,name:'operator'}]},
    {tasks:['assign']},{tasks:[null]},{tasks:[{...a,task:' '}]},{tasks:[{...a,task:'a'.repeat(801)}]},{tasks:[]},{tasks:[a,b,a]}])
    expect(()=>autoPlan(args,policy,models)).toThrow()
  expect(()=>autoPlan({tasks:[a,b]},policy,[models[1]])).toThrow()
  expect(()=>autoPlan({tasks:[a]},undefined,models)).toThrow()
  expect(eligibleProfiles(disabled,[models[1]]).map(p=>p.id)).toEqual([roles[1].id])
  expect(()=>admission([])).toThrow()
  expect(()=>admitAuto({text:'x',mode:'roster',model:models[0],limit:1},models,roles)).toThrow()
  expect(()=>admitAuto({text:'x',mode:'invent',model:models[0],limit:1},models,roles)).toThrow()
  expect(()=>admission(roles,4)).toThrow()
  expect(admitAuto({text:'x',model:models[1],limit:1},models,roles)).toEqual({model:models[1],limit:1})
})
test('manual mix accepts each explicit model or exact role without spoofing IDs, duplicate work, or cost escalation',()=>{
  const p=eligibleProfiles(pair(),models),a={agentId:p[0].id,task:'UI'},b={model:models[2],task:'DB'}
  const result=manualPlan([a,b],p,models);expect(result.map(r=>r.model)).toEqual([models[0],models[2]])
  expect(result.map(r=>r.name)).toEqual([front.name,'助手 2'])
  for(const v of [[a,{...b,task:'ui'}],[a,{...a,task:'DB'}],[a,{...b,agentId:'not-authorized'}],[a,{...b,model:'invented'}]])expect(()=>manualPlan(v,p,models)).toThrow()
})
test('roster becomes untrusted at admission, before any delegation, and taint follows native history',()=>{
  const session={messages:[]},catalog={skills:[]},args={session,catalog,secrets:[]}
  const baseline=new GuidanceTurn(args);expect(prepareRosterReference(null,baseline)).toEqual([]);expect(baseline.seen).toBe(false)
  const p=pair();const current=new GuidanceTurn(args)
  expect(prepareRosterReference(admission(p),current)[0].text).toContain(front.capability);expect(current.seen).toBe(true)
  session.messages.push({role:'assistant',...current.provenance()});expect(new GuidanceTurn(args).seen).toBe(true)
  const changed=upsertProfile(p,{...front,id:p[0].id,capability:'fresh capability'},models)
  const ref=prepareRosterReference(admission(changed),new GuidanceTurn(args))[0].text
  expect(ref).toContain('fresh capability');expect(ref).not.toContain(front.capability)
})
test('profile CRUD bounded, collisions and credentials rejected, stale profile can be switched off but not reactivated',()=>{
  const orig=pair(), [a,b]=orig
  for(const value of [{...front,id:'unknown'},{...front,id:b.id},{...front,model:'claude'},{...front,enabled:'yes'},{...front,forbidden:true},
    {...front,name:'x'.repeat(41)},{...front,capability:'x'.repeat(241)},{...front,name:'x\u202er'},{...front,capability:'sk-testsecret123456'},
    {...front,name:'unique',capability:'secret: sample-test-active-token'}])
    expect(()=>upsertProfile(orig,value,models,['sample-test-active-token'])).toThrow()
  expect(()=>upsertProfile(orig,{...front,name:' '+front.name+' '},models)).toThrow()
  const staleModels=[models[1]],off=upsertProfile(orig,{...front,id:a.id,enabled:false},staleModels)
  expect(off[0].enabled).toBe(false)
  expect(()=>upsertProfile(off,{...front,id:a.id},staleModels)).toThrow()
  expect(upsertProfile(off,{...front,id:a.id,model:models[1]},staleModels)[0].model).toBe(models[1])
  let full=[]
  for(let n=0;n<12;n++)full=upsertProfile(full,{...front,name:'helper'+n},models)
  expect(()=>upsertProfile(full,{...back},models)).toThrow()
  expect(removeProfile(orig,{id:a.id})).toEqual([b]);expect(()=>removeProfile(orig,{id:'unknown'})).toThrow()
  expect(JSON.parse(rosterContext(eligibleProfiles(orig,models)).text.split('\n')[1])).toHaveLength(2)
})
test('schema-5 upgrade + JSON restart roundtrip + account/key identity switching keeps roles isolated and preserves chat',()=>{
  const keyA='non-secret-fixture-key-a',keyB='non-secret-fixture-key-b'
  const initial={schemaVersion:5,profile:keyProfile(keyA),key:keyA,profiles:{},active:'s',sessions:[{id:'s',messages:[],title:'keep me'}],projects:[]}
  normalizeStore(initial);expect(initial.agentProfiles).toEqual([]);initial.agentProfiles=pair()
  const ids=initial.agentProfiles.map(p=>p.id)
  switchProfile(initial,keyProfile(keyB));expect(initial.agentProfiles).toEqual([])
  initial.agentProfiles=upsertProfile([],{...front,name:'B only'},models)
  switchProfile(initial,'user-42');expect(initial.agentProfiles).toEqual([])
  initial.agentProfiles=upsertProfile([],{...back,name:'42 only'},models)
  const restored=JSON.parse(JSON.stringify(initial));normalizeStore(restored)
  expect(restored.agentProfiles[0].name).toBe('42 only')
  switchProfile(restored,keyProfile(keyA));expect(restored.agentProfiles.map(p=>p.id)).toEqual(ids)
  expect(restored.sessions[0].title).toBe('keep me')
  restored.profiles['legacy-key']={sessions:[{id:'old',messages:[]}],active:'old',projects:[],agentProfiles:[{...restored.agentProfiles[0],name:'foreign',id:'unknown'}]}
  expect(importLegacyKey(restored)).toBe(true);expect(restored.agentProfiles.map(p=>p.id)).toEqual(ids)
  switchProfile(restored,keyProfile(keyB));expect(restored.agentProfiles.map(p=>p.name)).toEqual(['B only'])
})
