import {test,expect} from 'bun:test'
import {randomUUID,createHash} from 'node:crypto'
import {claimSchedule,finishSchedule,mutateSchedule,normalizeSchedules,scanSchedules,scheduleViews,nextDailyRun,pauseSchedule,pauseSchedules,scheduleTargetValid} from './schedules.mjs'
const key='synthetic-scheduler-fixture-key'
const keyProfile=k=>'key-'+createHash('sha256').update(k).digest('hex')
const T=Date.parse('2026-12-25T00:00:00Z'),M=60000
function dbFixture(){
  const db={key,profile:keyProfile(key),models:['fixture-model','second-model'],sessions:[{id:'s0',model:'fixture-model',root:'',projectId:null,recovery:[]},{id:'s1',model:'second-model',root:'D:\\synthetic',projectId:'p1',recovery:[]}],projects:[{id:'p1',root:'D:\\synthetic',archived:false,name:'Fixture'}],profiles:{}}
  normalizeSchedules(db,T);return db
}
function spec(extra={}){return {name:'Synthetic schedule',prompt:'Local fixture text',sessionId:'s0',model:'fixture-model',kind:'interval',intervalMinutes:15,maxRuns:3,enabled:true,...extra}}
function create(db,extra={},now=T){return mutateSchedule(db,'scheduleSave',spec(extra),now)}
function one(db,s){return scheduleViews(db,T).find(r=>r.id===s.id)}
const edit=(db,s,more,now=T)=>mutateSchedule(db,'scheduleSave',spec({...more,id:s.id,revision:s.revision}),now)
test('strict ownership and pinned targets, no implicit sharing/profile migration or invalid owner dispatch',()=>{
  const d=dbFixture(),a=create(d),b=create(d,{sessionId:'s1',model:'second-model'})
  expect(b.root).toBe('D:\\synthetic');expect(b.projectId).toBe('p1')
  expect(one(d,b).root).toBeUndefined();expect(one(d,b).canRun).toBe(true)
  const original=d.profile
  d.key='synthetic-other';d.profile=keyProfile(d.key)
  expect(scheduleViews(d,T)).toEqual([])
  expect(()=>claimSchedule(d,a.id,{manual:true,now:T})).toThrow()
  const c=create(d);expect(scheduleViews(d,T).map(s=>s.id)).toEqual([c.id])
  d.profile=original;expect(scheduleViews(d,T)).toEqual([]) // mismatched key/profile
  expect(()=>create(d)).toThrow();expect(scanSchedules(d,T+15*M)).toEqual({due:[],changed:false})
  d.key=key;expect(scheduleViews(d,T).map(s=>s.id)).toEqual([a.id,b.id])
  d.schedules.legacy=[a];normalizeSchedules(d,T);expect(d.schedules.legacy).toBeUndefined()
  d.projects[0].archived=true;expect(scanSchedules(d,T+1).changed).toBe(true);expect(one(d,b).pausedReason).toBe('scope-invalid')
  expect(()=>claimSchedule(d,b.id,{manual:true,now:T+1})).toThrow()
})
test('invalid IPC and stale edits, exact count bounds, no hidden re-enable',()=>{
  const d=dbFixture()
  const invalid=[
    {name:''},{prompt:'a'.repeat(8001)},{prompt:'x\u0000y'},{model:'second-model'}, {intervalMinutes:14},{intervalMinutes:15.5},{intervalMinutes:43201},{maxRuns:0},{maxRuns:366},{enabled:'true'},
    {kind:'once',startAt:T-1,maxRuns:1},{kind:'daily',hour:24,minute:0,timeZone:'UTC'},{kind:'daily',hour:1,minute:0,timeZone:'https://test.invalid'},
    {profile:'forged'},{root:'D:\\other'},{runCount:99},{id:'fake'},{revision:2}
  ]
  for(const v of invalid)expect(()=>create(d,v)).toThrow()
  const disabled=create(d,{enabled:false});expect(one(d,disabled).status).toBe('disabled');expect(one(d,disabled).nextRunAt).toBeNull()
  const revision=disabled.revision
  edit(d,disabled,{prompt:'Changed',enabled:true});expect(one(d,disabled).enabled).toBe(false)
  expect(()=>mutateSchedule(d,'scheduleSave',spec({id:disabled.id,revision}),T)).toThrow('已更新')
  expect(()=>mutateSchedule(d,'scheduleSave',spec({id:disabled.id}),T)).toThrow('已更新')
  expect(()=>mutateSchedule(d,'scheduleEnable',{id:disabled.id,enabled:true,revision},T)).toThrow()
  mutateSchedule(d,'scheduleEnable',{id:disabled.id,enabled:true,revision:disabled.revision},T);expect(one(d,disabled).enabled).toBe(true)
  for(let i=0;i<19;i++)create(d,{enabled:false})
  expect(scheduleViews(d,T)).toHaveLength(20);expect(()=>create(d)).toThrow('20')
})
test('grace boundary, busy does not consume, late no backlog and gap pause even future',()=>{
  const d=dbFixture(),a=create(d),b=create(d,{intervalMinutes:30}),at=a.nextRunAt
  expect(scanSchedules(d,at-1)).toEqual({due:[],changed:false})
  expect(scanSchedules(d,at)).toEqual({due:[a.id],changed:false})
  expect(scanSchedules(d,at+60000)).toEqual({due:[a.id],changed:false})
  expect(a.runCount).toBe(0)
  expect(scanSchedules(d,at+60001).changed).toBe(true);expect(a.pausedReason).toBe('missed');expect(a.enabled).toBe(false);expect(a.nextRunAt).toBeNull()
  expect(scanSchedules(d,at+60002,{gap:true}).changed).toBe(true);expect(b.pausedReason).toBe('clock-gap')
  expect(scanSchedules(d,at+60003,{gap:true}).changed).toBe(false)
})
test('daily fixed IANA DST forward skips nonexistent minute; fall-back chooses one earliest',()=>{
  const f=(after,h,m,z='America/New_York',lastDailyDate=null)=>new Date(nextDailyRun({hour:h,minute:m,timeZone:z,lastDailyDate},Date.parse(after))).toISOString()
  expect(f('2026-03-07T08:00:00Z',2,30)).toBe('2026-03-09T06:30:00.000Z')
  expect(f('2026-11-01T04:00:00Z',1,30)).toBe('2026-11-01T05:30:00.000Z')
  expect(f('2026-11-01T05:30:00Z',1,30)).toBe('2026-11-02T06:30:00.000Z')
  expect(f('2026-11-01T05:40:00Z',1,30)).toBe('2026-11-02T06:30:00.000Z')
  expect(f('2026-11-01T04:00:00Z',1,30,'America/New_York','2026-11-01')).toBe('2026-11-02T06:30:00.000Z')
  expect(f('2026-12-25T00:00:00Z',8,15,'Asia/Shanghai')).toBe('2026-12-25T00:15:00.000Z')
  expect(f('2026-04-04T12:00:00Z',1,45,'Australia/Lord_Howe')).toBe('2026-04-04T14:45:00.000Z')
  expect(()=>nextDailyRun({hour:9,minute:0,timeZone:'invalid'},T)).toThrow()
})
test('persisted unique claim, budget/running guards, settlement idempotence, failure reason whitelist',()=>{
  const d=dbFixture(),s=create(d),at=s.nextRunAt,runId=randomUUID()
  const claim=claimSchedule(d,s.id,{now:at+1,runId})
  expect(claim.run.runId).toBe(runId);expect(claim.run.outcome).toBe('running');expect(claim.schedule.runCount).toBe(1)
  expect(one(d,s).status).toBe('running');expect(one(d,s).nextRunAt).toBe(at+15*M)
  expect(scanSchedules(d,at+2).due).toEqual([])
  expect(()=>claimSchedule(d,s.id,{now:at+2,manual:true})).toThrow()
  expect(()=>edit(d,s,{name:'During active'})).toThrow()
  expect(()=>mutateSchedule(d,'scheduleRemove',{id:s.id,revision:s.revision},T)).toThrow()
  expect(finishSchedule(d,'user-other',s.id,runId,'succeeded','succeeded',at+5)).toBe(false)
  expect(finishSchedule(d,d.profile,s.id,runId,'succeeded','succeeded',at+5)).toBe(true)
  expect(finishSchedule(d,d.profile,s.id,runId,'failed','secret raw error',at+6)).toBe(false)
  expect(one(d,s).status).toBe('scheduled')
  expect(()=>claimSchedule(d,s.id,{now:at+15*M,runId})).toThrow('已经使用')
  const second=claimSchedule(d,s.id,{now:at+15*M})
  expect(finishSchedule(d,d.profile,s.id,second.run.runId,'failed','raw test secret path',at+16*M)).toBe(true)
  expect(one(d,s).pausedReason).toBe('failed');expect(one(d,s).status).toBe('paused')
  expect(s.history.at(-1).reason).toBe('failed');expect(s.runCount).toBe(2)
  expect(scanSchedules(d,at+100*M).due).toEqual([])
  mutateSchedule(d,'scheduleEnable',{id:s.id,enabled:true,revision:s.revision},at+100*M)
  expect(s.nextRunAt).toBe(at+115*M)
  const last=claimSchedule(d,s.id,{now:s.nextRunAt})
  expect(s.enabled).toBe(false);expect(s.runCount).toBe(3)
  finishSchedule(d,d.profile,s.id,last.run.runId,'succeeded','succeeded',at+116*M);expect(one(d,s).status).toBe('completed')
  expect(()=>claimSchedule(d,s.id,{now:at+120*M,manual:true})).toThrow()
})
test('manual disabled/paused stays disabled; near occurrence consumed; once cannot repeat; running disable does not stop job',()=>{
  const d=dbFixture(),a=create(d),next=a.nextRunAt
  const early=claimSchedule(d,a.id,{manual:true,now:T+M});expect(a.nextRunAt).toBe(next)
  finishSchedule(d,d.profile,a.id,early.run.runId,'succeeded','succeeded',T+M+500)
  const near=claimSchedule(d,a.id,{manual:true,now:next-60000})
  expect(near.run.scheduledAt).toBe(next);expect(a.nextRunAt).toBe(next+15*M)
  mutateSchedule(d,'scheduleEnable',{id:a.id,enabled:false,revision:a.revision},next-59000)
  expect(a.enabled).toBe(false);expect(near.run.outcome).toBe('running')
  finishSchedule(d,d.profile,a.id,near.run.runId,'succeeded','succeeded',next-58000)
  expect(one(d,a).status).toBe('disabled')
  const userRun=claimSchedule(d,a.id,{manual:true,now:next+1});expect(a.enabled).toBe(false)
  finishSchedule(d,d.profile,a.id,userRun.run.runId,'succeeded','succeeded',next+2);expect(one(d,a).status).toBe('completed')
  const once=create(d,{kind:'once',startAt:T+24*M,maxRuns:1})
  const q=claimSchedule(d,once.id,{now:T+2*M,manual:true});expect(q.run.scheduledAt).toBe(T+24*M)
  finishSchedule(d,d.profile,once.id,q.run.runId,'succeeded','succeeded',T+3*M)
  expect(scanSchedules(d,T+24*M).due).toEqual([]);expect(()=>claimSchedule(d,once.id,{now:T+24*M,manual:true})).toThrow()
})
test('restart records uncertain claims interrupted and expires due, never auto replays; clock reversal floor retained',()=>{
  const d=dbFixture(),a=create(d),b=create(d,{kind:'once',startAt:T+16*M,maxRuns:1}),c=create(d,{intervalMinutes:30})
  const claimed=claimSchedule(d,a.id,{now:a.nextRunAt})
  const copy=JSON.parse(JSON.stringify(d))
  expect(normalizeSchedules(copy,T+16*M)).toBe(true)
  const recovered=one(copy,a);expect(recovered.enabled).toBe(false);expect(recovered.pausedReason).toBe('interrupted');expect(recovered.history.at(-1).reason).toBe('restart');expect(recovered.runCount).toBe(1)
  expect(one(copy,b).pausedReason).toBe('missed');expect(one(copy,c).enabled).toBe(true)
  expect(scanSchedules(copy,T+16*M).due).toEqual([])
  expect(finishSchedule(copy,d.profile,a.id,claimed.run.runId,'succeeded','succeeded',T+16*M)).toBe(false)
  expect(normalizeSchedules(copy,T+16*M)).toBe(false)
  mutateSchedule(copy,'scheduleEnable',{id:a.id,enabled:true,revision:recovered.revision},T)
  expect(one(copy,a).nextRunAt).toBe(T+30*M);expect(scanSchedules(copy,T+15*M).due).toEqual([])
})
test('scope/recovery/account change and approval denial all pause with exact reasons',()=>{
  const d=dbFixture(),a=create(d),b=create(d,{sessionId:'s1',model:'second-model'})
  d.sessions[0].recovery=['previous-uncertain']
  expect(scheduleTargetValid(d,a)).toBe(false);expect(scanSchedules(d,T+1).changed).toBe(true);expect(a.pausedReason).toBe('recovery-required')
  expect(()=>claimSchedule(d,a.id,{now:T+1,manual:true})).toThrow()
  expect(()=>create(d)).toThrow();d.sessions[0].recovery=[]
  mutateSchedule(d,'scheduleEnable',{id:a.id,enabled:true,revision:a.revision},T+2)
  expect(pauseSchedule(d,a.id,'scope-invalid',T+3)).toBe(true)
  const r=claimSchedule(d,b.id,{now:T+1,manual:true})
  expect(finishSchedule(d,d.profile,b.id,r.run.runId,'failed','approval-denied',T+2)).toBe(true);expect(b.pausedReason).toBe('approval-denied')
  mutateSchedule(d,'scheduleEnable',{id:b.id,enabled:true,revision:b.revision},T+3)
  expect(pauseSchedules(d,'account-changed',T+4)).toBe(true);expect(b.pausedReason).toBe('account-changed')
  d.sessions[1].model='fixture-model';expect(()=>claimSchedule(d,b.id,{now:T+5,manual:true})).toThrow()
})
test('malformed/duplicate legacy plans disabled and sanitized, edits require explicit valid reconfiguration',()=>{
  const d=dbFixture(),a=create(d)
  const x={...a,id:randomUUID(),schema:99,name:'unknown private value',enabled:true}
  d.schedules[d.profile]=[a,{...a},x,{...a,id:randomUUID(),nextRunAt:1,history:[{raw:'private'}]}]
  expect(normalizeSchedules(d,T)).toBe(true)
  const list=scheduleViews(d,T);expect(list).toHaveLength(4);expect(new Set(list.map(r=>r.id)).size).toBe(4)
  expect(list.every(r=>r.pausedReason==='invalid'&&!r.enabled&&r.prompt==='请重新设置任务内容')).toBe(true)
  expect(scanSchedules(d,T+15*M).due).toEqual([])
  expect(()=>claimSchedule(d,list[0].id,{manual:true,now:T})).toThrow()
})
test('long task cannot burst missed interval after completion; bounded history',()=>{
  const d=dbFixture(),a=create(d,{maxRuns:40})
  let firstId
  for(let i=0;i<39;i++){
    const at=T+i*10*M,claim=claimSchedule(d,a.id,{manual:true,now:at});firstId??=claim.run.runId
    finishSchedule(d,d.profile,a.id,claim.run.runId,'succeeded','succeeded',at+1000)
  }
  expect(a.runCount).toBe(39);expect(a.history).toHaveLength(30);expect(a.claimIds).toHaveLength(39)
  expect(()=>claimSchedule(d,a.id,{manual:true,now:T+390*M,runId:firstId})).toThrow('已经使用')
  expect(scheduleViews(d,T)[0].claimIds).toBeUndefined()
  const d2=dbFixture(),b=create(d2),start=b.nextRunAt,q=claimSchedule(d2,b.id,{now:start})
  finishSchedule(d2,d2.profile,b.id,q.run.runId,'succeeded','succeeded',start+15*M)
  expect(b.pausedReason).toBe('missed');expect(scanSchedules(d2,start+16*M).due).toEqual([])
})
test('resume skips due even inside grace while preserving future; clock jump pauses all; stale actions rejected',()=>{
  const d=dbFixture(),a=create(d),b=create(d,{intervalMinutes:30}),at=a.nextRunAt
  expect(scanSchedules(d,at+1,{resume:true})).toEqual({due:[],changed:true})
  expect(a.pausedReason).toBe('missed');expect(b.enabled).toBe(true)
  expect(scanSchedules(d,at+2,{gap:true})).toEqual({due:[],changed:true});expect(b.pausedReason).toBe('clock-gap')
  expect(()=>mutateSchedule(d,'scheduleEnable',{id:a.id,enabled:true},at+3)).toThrow('已更新')
  expect(()=>mutateSchedule(d,'scheduleRemove',{id:a.id},at+3)).toThrow('已更新')
  mutateSchedule(d,'scheduleRemove',{id:a.id,revision:a.revision},at+3);expect(d.sessions).toHaveLength(2);expect(scheduleViews(d,T)).toHaveLength(1)
})
test('authorized catalog model variants, exact project pin, unchanged timing metadata edit preserves next',()=>{
  const d=dbFixture(),a=create(d),initial=a.nextRunAt
  edit(d,a,{name:'Changed only'},T+5*M);expect(a.nextRunAt).toBe(initial)
  edit(d,a,{name:'Changed after miss'},initial+60001);expect(a.enabled).toBe(false);expect(a.pausedReason).toBe('missed')
  const model='中文模型+fast(ultra)[v2]';d.models.push(model);d.sessions[1].model=model
  const b=create(d,{sessionId:'s1',model});expect(b.model).toBe(model)
  d.projects[0].root='d:\\synthetic'
  expect(scanSchedules(d,T).changed).toBe(true);expect(b.pausedReason).toBe('scope-invalid')
})
test('manual run on disabled daily then enable near daily occurrence does not double-run',()=>{
  const d=dbFixture(),a=create(d,{kind:'daily',hour:0,minute:1,timeZone:'UTC',enabled:false})
  const r=claimSchedule(d,a.id,{manual:true,now:T+30000})
  finishSchedule(d,d.profile,a.id,r.run.runId,'succeeded','succeeded',T+31000)
  mutateSchedule(d,'scheduleEnable',{id:a.id,enabled:true,revision:a.revision},T+32000)
  expect(a.nextRunAt).toBe(T+24*60*M+60000)
})
