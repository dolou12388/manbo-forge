// Persistent scheduling policy. No timer, IO, credentials, model provider,
// approval policy or task execution in this module. The main process commits
// a claim before dispatch and settles it using the exact native job run ID.
import {randomUUID,createHash} from 'node:crypto'
import {projectFor} from './project-state.mjs'

export const SCHEDULE_LIMITS=Object.freeze({tasks:20,name:80,prompt:8000,minIntervalMinutes:15,maxIntervalMinutes:43200,maxRuns:365,graceMs:60000,history:30})
const L=SCHEDULE_LIMITS
const minuteMs=60000,dayMs=86400000,maxStamp=253402300799999
const kinds=new Set(['once','daily','interval'])
const outcomes=new Set(['running','succeeded','failed','interrupted','stopped'])
const reasons=new Set(['manual','scheduled','succeeded','failed','interrupted','stopped','restart','admission-failed','save-failed','approval-denied','timeout','cancelled','scope-invalid','recovery-required','account-changed','clock-gap','missed','budget','unknown'])
const pauses=new Set(['missed','clock-gap','scope-invalid','recovery-required','account-changed','approval-denied','interrupted','failed','stopped','invalid','completed','budget','disabled'])
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const control=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const promptControl=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const profileOk=p=>typeof p==='string'&&(/^(?:key-[a-f0-9]{64}|user-[A-Za-z0-9_-]{1,128})$/).test(p)
const idOk=x=>typeof x==='string'&&idPattern.test(x)
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=maxStamp
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max
const str=(x,max)=>typeof x==='string'&&x.trim()&&x.length<=max&&!control.test(x)
const modelOk=x=>typeof x==='string'&&x.length>0&&x.length<=255&&/^[-\p{L}\p{N}_.:/+@~()[\]]+$/u.test(x)&&!['__proto__','prototype','constructor'].includes(x)&&!/image|embedding|rerank|tts|whisper/i.test(x)
const plainError=()=>{throw Error('定时任务数据无效，请检查设置')}
const nowOk=now=>{if(!stamp(now))plainError();return now}
function own(db){
  if(typeof db.key!=='string'||!db.key||!profileOk(db.profile))return null
  const accountId=db.account?.id
  if(db.account&&!(typeof accountId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(accountId)||Number.isSafeInteger(accountId)&&accountId>0))return null
  const expected=db.account?'user-'+String(accountId):'key-'+createHash('sha256').update(db.key,'utf8').digest('hex')
  return expected===db.profile?db.profile:null
}
function ensureOwner(db){const p=own(db);if(!p)throw Error('请登录后管理定时任务');return p}
function rows(db,p,create=false){
  if(!record(db.schedules)){if(!create)return [];db.schedules=Object.create(null)}
  if(!Object.hasOwn(db.schedules,p)){if(!create)return [];db.schedules[p]=[]}
  const all=db.schedules[p]
  if(!Array.isArray(all)||all.length>L.tasks)throw Error('定时任务存储异常，请重新打开客户端')
  return all
}
const hasRun=s=>s.history.some(r=>r.outcome==='running')
const effectiveMax=s=>s.kind==='once'?1:s.maxRuns
const exhausted=s=>s.runCount>=effectiveMax(s)
const rev=s=>{if(s.revision>=Number.MAX_SAFE_INTEGER-1)throw Error('定时任务版本超限');s.revision++}
function pause(s,reason){
  if(s.enabled===false&&s.nextRunAt===null&&s.pausedReason===reason)return false
  s.enabled=false;s.nextRunAt=null;s.pausedReason=reason;rev(s);return true
}
function statusOf(s){if(hasRun(s))return 'running';if(s.enabled)return 'scheduled';if(s.pausedReason==='completed'||s.pausedReason==='budget')return 'completed';return s.pausedReason==='disabled'||s.pausedReason===null?'disabled':'paused'}
function target(db,s){
  if(!Array.isArray(db.sessions)||!Array.isArray(db.models)||!db.models.includes(s.model))return null
  const matching=db.sessions.filter(x=>x?.id===s.sessionId)
  if(matching.length!==1)return null
  const current=matching[0]
  if(current.archived===true||current.model!==s.model)return null
  const root=current.root||'',projectId=current.projectId||null
  if(typeof root!=='string'||root.length>4096||control.test(root))return null
  if(root){
    const p=projectFor(db,current)
    if(!p||p.archived===true||p.id!==projectId||p.root!==root)return null
  }else if(projectId!==null)return null
  return {sessionId:current.id,projectId,root,model:current.model}
}
const sameTarget=(a,b)=>a&&b&&a.sessionId===b.sessionId&&a.projectId===b.projectId&&a.root===b.root&&a.model===b.model
function targetIssue(db,s){
  if(!sameTarget(s,target(db,s)))return 'scope-invalid'
  const current=db.sessions.find(x=>x.id===s.sessionId)
  if(current?.recovery?.length)return 'recovery-required'
  return null
}
export function scheduleTargetValid(db,s){return !!own(db)&&!targetIssue(db,s)}

// Date calculation uses calendar labels, NEVER elapsed 24h or local device
// timezone. Candidate UTC offsets are sampled around the target day, then the
// exact formatted minute is verified. A fall-back overlap chooses the first
// UTC instant; a spring-forward nonexistent minute has no occurrence.
const fmtCache=new Map()
function formatter(zone){
  if(typeof zone!=='string'||zone.length>128||!/^[A-Za-z_][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)*$/.test(zone))plainError()
  let f=fmtCache.get(zone)
  if(f)return f
  try{f=new Intl.DateTimeFormat('en-US',{timeZone:zone,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});f.format(0)}catch{throw Error('请选择有效的 IANA 时区')}
  if(fmtCache.size>=100)fmtCache.delete(fmtCache.keys().next().value)
  fmtCache.set(zone,f);return f
}
function localParts(ts,zone){
  const p=Object.fromEntries(formatter(zone).formatToParts(ts).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]))
  return {y:p.year,m:p.month,d:p.day,h:p.hour,minute:p.minute,second:p.second}
}
function dateKey(p){return String(p.y).padStart(4,'0')+'-'+String(p.m).padStart(2,'0')+'-'+String(p.d).padStart(2,'0')}
function keyOk(v){return v===null||typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&stamp(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v}
const utc=(y,m,d,h=0,minute=0,second=0)=>Date.UTC(y,m-1,d,h,minute,second)
function dateAt(ts){const d=new Date(ts);return {y:d.getUTCFullYear(),m:d.getUTCMonth()+1,d:d.getUTCDate()}}
function dailyInstant(p,h,m,zone){
  const nominal=utc(p.y,p.m,p.d,h,m)
  if(!stamp(nominal))return null
  const offsets=new Set()
  for(let sample=nominal-36*3600000;sample<=nominal+36*3600000;sample+=6*3600000){
    if(!stamp(sample))continue
    const q=localParts(sample,zone)
    offsets.add(utc(q.y,q.m,q.d,q.h,q.minute,q.second)-sample)
  }
  const candidates=[]
  for(const offset of offsets){
    const ts=nominal-offset;if(!stamp(ts))continue
    const q=localParts(ts,zone)
    if(q.y===p.y&&q.m===p.m&&q.d===p.d&&q.h===h&&q.minute===m&&q.second===0)candidates.push(ts)
  }
  return candidates.length?Math.min(...candidates):null
}
export function nextDailyRun({hour,minute,timeZone,lastDailyDate=null},after){
  nowOk(after);if(!int(hour,0,23)||!int(minute,0,59)||!keyOk(lastDailyDate))plainError()
  formatter(timeZone)
  const local=localParts(after,timeZone),base=utc(local.y,local.m,local.d)
  // Seven calendar days covers ordinary DST, international date-line
  // skips, and midnight transitions. The date floor prevents duplicate
  // occurrences after a clock reversal, even if the schedule was edited.
  const floor=lastDailyDate?Date.parse(lastDailyDate+'T00:00:00Z')+dayMs:0
  const start=Math.max(base,floor)
  for(let i=0;i<8;i++){
    const ts=start+i*dayMs;if(!stamp(ts))return null
    const p=dateAt(ts),at=dailyInstant(p,hour,minute,timeZone)
    if(at!==null&&at>after)return at
  }
  return null
}
function nextFrom(s,after){
  if(exhausted(s))return null
  const floor=Math.max(after,s.lastOccurrenceAt??0)
  if(s.kind==='once')return s.startAt>floor?s.startAt:null
  if(s.kind==='daily')return nextDailyRun(s,floor)
  const x=floor+s.intervalMinutes*minuteMs
  return stamp(x)?x:null
}
function occurrence(s,at){
  if(s.lastOccurrenceAt!==null&&at<=s.lastOccurrenceAt)return false
  if(s.kind==='once')return at===s.startAt
  if(s.kind==='interval')return s.lastOccurrenceAt===null||at>=s.lastOccurrenceAt+s.intervalMinutes*minuteMs
  const p=localParts(at,s.timeZone),k=dateKey(p)
  return (!s.lastDailyDate||k>s.lastDailyDate)&&dailyInstant(p,s.hour,s.minute,s.timeZone)===at
}
function config(x){
  if(!record(x)||!str(x.name,L.name)||typeof x.prompt!=='string'||!x.prompt.trim()||x.prompt.length>L.prompt||promptControl.test(x.prompt)||!str(x.sessionId,128)||!modelOk(x.model)||!kinds.has(x.kind)||!int(x.maxRuns,1,L.maxRuns))plainError()
  const out={name:x.name.trim(),prompt:x.prompt.trim(),sessionId:x.sessionId,model:x.model,kind:x.kind,maxRuns:x.maxRuns,
    startAt:null,hour:null,minute:null,timeZone:null,intervalMinutes:null}
  if(x.kind==='once'){if(!stamp(x.startAt)||x.maxRuns!==1)plainError();out.startAt=x.startAt}
  else if(x.kind==='daily'){if(!int(x.hour,0,23)||!int(x.minute,0,59))plainError();formatter(x.timeZone);Object.assign(out,{hour:x.hour,minute:x.minute,timeZone:x.timeZone})}
  else{if(!int(x.intervalMinutes,L.minIntervalMinutes,L.maxIntervalMinutes))plainError();out.intervalMinutes=x.intervalMinutes}
  return out
}
function validateClaimRun(r){
  if(!record(r)||!idOk(r.runId)||!stamp(r.startedAt)||!stamp(r.scheduledAt)||!outcomes.has(r.outcome)||typeof r.manual!=='boolean'||!reasons.has(r.reason))plainError()
  if(r.outcome==='running'?r.finishedAt!==null:!stamp(r.finishedAt))plainError()
  // A backwards clock is real: finishedAt stores at least startedAt.
  if(r.finishedAt!==null&&r.finishedAt<r.startedAt)plainError()
  return {runId:r.runId,scheduledAt:r.scheduledAt,startedAt:r.startedAt,finishedAt:r.finishedAt,outcome:r.outcome,manual:r.manual,reason:r.reason}
}
function checkedStored(s){
  const c=config(s)
  if(s.schema!==1||!idOk(s.id)||!int(s.revision,1,Number.MAX_SAFE_INTEGER-2)||!(s.projectId===null||str(s.projectId,128))||typeof s.root!=='string'||s.root.length>4096||control.test(s.root)||typeof s.enabled!=='boolean'||!int(s.runCount,0,L.maxRuns)||s.runCount>s.maxRuns||
    !(s.nextRunAt===null||stamp(s.nextRunAt))||!(s.lastOccurrenceAt===null||stamp(s.lastOccurrenceAt))||!keyOk(s.lastDailyDate)||!(s.pausedReason===null||pauses.has(s.pausedReason))||
    !Array.isArray(s.history)||s.history.length>L.history||s.history.length>s.runCount||!Array.isArray(s.claimIds)||s.claimIds.length!==s.runCount&&s.pausedReason!=='invalid'||s.claimIds.length>s.runCount||s.claimIds.length>L.maxRuns||s.claimIds.some(id=>!idOk(id))||new Set(s.claimIds).size!==s.claimIds.length)plainError()
  const history=s.history.map(validateClaimRun),distinct=new Set(history.map(r=>r.runId))
  if(distinct.size!==history.length||history.some(r=>!s.claimIds.includes(r.runId))||history.filter(r=>r.outcome==='running').length>1||history.some((r,i)=>r.outcome==='running'&&i!==history.length-1))plainError()
  if(s.enabled&&exhausted(s)&&s.nextRunAt!==null)plainError()
  if(!s.enabled&&s.nextRunAt!==null||s.enabled&&!exhausted(s)&&s.nextRunAt===null||s.nextRunAt!==null&&!occurrence(s,s.nextRunAt)||s.enabled&&s.pausedReason!==null)plainError()
  if(s.kind==='once'&&s.runCount>1)plainError()
  return {schema:1,id:s.id,...c,projectId:s.projectId,root:s.root,enabled:s.enabled,runCount:s.runCount,nextRunAt:s.nextRunAt,lastOccurrenceAt:s.lastOccurrenceAt,lastDailyDate:s.lastDailyDate,pausedReason:s.pausedReason,history,claimIds:[...s.claimIds],revision:s.revision}
}
function disabledInvalid(s,used){
  // Unknown or corrupt plans must not be silently executable. Retain only safe
  // display fields and mark invalid; an explicit valid edit+enable is required.
  const safeText=(x,n,fallback,rx=control)=>typeof x==='string'&&!rx.test(x)&&x.trim()?x.trim().slice(0,n):fallback
  const id=idOk(s?.id)&&!used.has(s.id)?s.id:randomUUID()
  const maxRuns=int(s?.maxRuns,1,L.maxRuns)?s.maxRuns:1
  const runCount=int(s?.runCount,0,maxRuns)?s.runCount:0
  return {schema:1,id,name:'无效定时任务',prompt:'请重新设置任务内容',sessionId:'invalid',model:'invalid',
    kind:'interval',startAt:null,hour:null,minute:null,timeZone:null,intervalMinutes:L.minIntervalMinutes,maxRuns,projectId:null,root:'',enabled:false,nextRunAt:null,runCount,lastOccurrenceAt:null,lastDailyDate:null,
    pausedReason:'invalid',history:[],claimIds:[],revision:int(s?.revision,1,Number.MAX_SAFE_INTEGER-2)?s.revision+1:1}
}
export function normalizeSchedules(db,now=Date.now()){
  nowOk(now)
  const prior=db.schedules,current=own(db),normalized=Object.create(null)
  if(record(prior))for(const [owner,list] of Object.entries(prior)){
    // Only known private account namespaces; never migrate legacy/global
    // tasks implicitly into a credential scope.
    if(!profileOk(owner)||!Array.isArray(list))continue
    const used=new Set(),overflow=list.length>L.tasks,counts=new Map()
    for(const row of list.slice(0,L.tasks))if(idOk(row?.id))counts.set(row.id,(counts.get(row.id)||0)+1)
    normalized[owner]=list.slice(0,L.tasks).map(raw=>{
      let s
      try{if(overflow||!idOk(raw?.id)||counts.get(raw.id)!==1)plainError();s=checkedStored(raw)}catch{s=disabledInvalid(raw,used)}
      used.add(s.id)
      if(hasRun(s)){
        for(const r of s.history)if(r.outcome==='running'){r.outcome='interrupted';r.finishedAt=Math.max(now,r.startedAt);r.reason='restart'}
        pause(s,'interrupted')
      }else if(s.enabled&&(!s.nextRunAt||s.nextRunAt<=now)){
        // Closed process has no verified current wake/admission; never catch up.
        pause(s,exhausted(s)?'budget':'missed')
      }else if(s.enabled&&owner===current&&targetIssue(db,s))pause(s,targetIssue(db,s))
      return s
    })
  }
  if(current&&!Object.hasOwn(normalized,current))normalized[current]=[]
  const changed=JSON.stringify(prior)!==JSON.stringify(normalized)
  if(changed)db.schedules=normalized
  return changed
}
export function scheduleViews(db,now=Date.now()){
  nowOk(now)
  const p=own(db);if(!p)return []
  return rows(db,p).map(row=>{
    const {root,schema,lastDailyDate,lastOccurrenceAt,claimIds,...copy}=structuredClone(row)
    return {...copy,status:statusOf(row),targetValid:!targetIssue(db,row),canRun:!exhausted(row)&&!hasRun(row)&&row.pausedReason!=='invalid'&&!targetIssue(db,row)}
  })
}
function keys(value,allowed){if(!record(value)||Object.keys(value).some(k=>!allowed.includes(k)))plainError()}
function find(db,p,id){
  if(!idOk(id))plainError()
  const all=rows(db,p),matches=all.filter(s=>s.id===id)
  if(matches.length!==1)throw Error('未找到当前账号的定时任务')
  return matches[0]
}
function version(s,v,required=false){
  if(!record(v))plainError()
  const x=v.version??v.revision
  if(v.version!==undefined&&v.revision!==undefined&&v.version!==v.revision||x!==undefined&&(!Number.isSafeInteger(x)||x!==s.revision)||required&&x===undefined)throw Error('定时任务已更新，请刷新后重新操作')
}
function enable(s,db,now){
  if(exhausted(s))throw Error('定时任务已达到运行次数上限；请新建任务')
  if(targetIssue(db,s)||s.pausedReason==='invalid')throw Error('定时任务的会话或模型已变更，请重新编辑')
  const at=nextFrom(s,Math.max(now,...s.history.filter(r=>r.manual).map(r=>Math.min(maxStamp,r.startedAt+L.graceMs))))
  if(at===null)throw Error('没有可执行的未来时间，请重新编辑定时')
  s.enabled=true;s.nextRunAt=at;s.pausedReason=null;rev(s)
}
export function mutateSchedule(db,action,value,now=Date.now()){
  nowOk(now);const p=ensureOwner(db)
  if(action==='scheduleSave'){
    keys(value,['id','name','prompt','sessionId','model','kind','startAt','hour','minute','timeZone','intervalMinutes','maxRuns','enabled','version','revision'])
    if(value.enabled!==undefined&&typeof value.enabled!=='boolean')plainError()
    const c=config(value),scope=target(db,c);if(!scope||targetIssue(db,scope))throw Error('请选择当前账号中未归档、无需恢复且模型可用的目标会话')
    const all=rows(db,p,true)
    if(value.id===undefined||value.id===null||value.id===''){
      if(value.version!==undefined||value.revision!==undefined||all.length>=L.tasks)throw Error('每个账号最多保存 20 个定时任务')
      const row={schema:1,id:randomUUID(),...c,projectId:scope.projectId,root:scope.root,enabled:false,runCount:0,nextRunAt:null,lastOccurrenceAt:null,lastDailyDate:null,pausedReason:'disabled',history:[],claimIds:[],revision:1}
      if(value.enabled===true)enable(row,db,now)
      all.push(row);return row
    }
    const old=find(db,p,value.id);version(old,value,true)
    if(hasRun(old))throw Error('运行中的定时任务不能编辑')
    if(c.maxRuns<old.runCount||c.kind==='once'&&old.runCount>1)throw Error('运行次数上限不能低于已尝试次数')
    const row={...old,...c,root:scope.root,projectId:scope.projectId,enabled:false,nextRunAt:null,pausedReason:'disabled',history:old.history,claimIds:old.claimIds}
    if(old.pausedReason==='invalid'){row.runCount=0;row.history=[];row.claimIds=[];row.lastOccurrenceAt=null;row.lastDailyDate=null}
    // Active edits keep existing intent only if the revised config remains
    // eligible. Paused/disabled edits do not implicitly enable.
    if(exhausted(row))row.pausedReason='budget'
    else if(old.enabled&&value.enabled!==false){
      const timing=['kind','startAt','hour','minute','timeZone','intervalMinutes'].every(k=>row[k]===old[k])
      if(timing&&old.nextRunAt<now-L.graceMs)row.pausedReason='missed'
      else{
        const at=timing&&stamp(old.nextRunAt)&&occurrence(row,old.nextRunAt)?old.nextRunAt:nextFrom(row,Math.max(now,...row.history.filter(r=>r.manual).map(r=>Math.min(maxStamp,r.startedAt+L.graceMs))))
        if(at===null)throw Error('没有可执行的未来时间，请重新编辑定时')
        row.enabled=true;row.nextRunAt=at;row.pausedReason=null
      }
    }
    rev(row);Object.assign(old,row);return old
  }
  if(action==='scheduleEnable'){
    keys(value,['id','enabled','version','revision'])
    if(typeof value.enabled!=='boolean')plainError()
    const s=find(db,p,value.id);version(s,value,true)
    if(hasRun(s)&&value.enabled)throw Error('请先等待运行结束或停止任务')
    if(value.enabled){if(s.enabled)return s;enable(s,db,now)}else pause(s,'disabled')
    return s
  }
  if(action==='scheduleRemove'){
    keys(value,['id','version','revision']);const s=find(db,p,value.id);version(s,value,true)
    if(hasRun(s))throw Error('运行中的定时任务不能删除')
    const all=rows(db,p);all.splice(all.indexOf(s),1);return s
  }
  throw Error('未知的定时任务操作')
}
export function pauseSchedule(db,id,reason,now=Date.now()){
  nowOk(now);const p=own(db)
  if(!p||!idOk(id)||!pauses.has(reason))return false
  const all=rows(db,p).filter(s=>s.id===id)
  if(all.length!==1||!all[0].enabled)return false
  return pause(all[0],reason)
}
export function pauseSchedules(db,reason,now=Date.now()){
  nowOk(now);const p=own(db);if(!p||!pauses.has(reason))return false
  let changed=false
  for(const s of rows(db,p))if(s.enabled)changed=pause(s,reason)||changed
  return changed
}
export function scanSchedules(db,now=Date.now(),{gap=false,resume=false}={}){
  nowOk(now);const p=own(db);if(!p)return {due:[],changed:false}
  const due=[];let changed=false
  for(const s of rows(db,p)){
    if(!s.enabled)continue
    if(gap){changed=pause(s,'clock-gap')||changed;continue}
    if(resume&&stamp(s.nextRunAt)&&s.nextRunAt<=now){changed=pause(s,'missed')||changed;continue}
    if(hasRun(s))continue
    if(exhausted(s)){changed=pause(s,'budget')||changed;continue}
    const issue=targetIssue(db,s);if(issue){changed=pause(s,issue)||changed;continue}
    if(!stamp(s.nextRunAt)||!occurrence(s,s.nextRunAt)){changed=pause(s,'invalid')||changed;continue}
    if(s.nextRunAt>now)continue
    if(now-s.nextRunAt>L.graceMs){changed=pause(s,'missed')||changed;continue}
    due.push(s.id)
  }
  due.sort((a,b)=>find(db,p,a).nextRunAt-find(db,p,b).nextRunAt||a.localeCompare(b))
  return {due,changed}
}
export function claimSchedule(db,id,{now=Date.now(),manual=false,runId}={}){
  nowOk(now);if(typeof manual!=='boolean')plainError()
  const p=ensureOwner(db),s=find(db,p,id)
  if(hasRun(s)||exhausted(s)||targetIssue(db,s)||s.pausedReason==='invalid')throw Error('当前定时任务不能开始，请检查会话和剩余运行次数')
  if(runId!==undefined&&!idOk(runId))plainError()
  const unique=runId||randomUUID()
  if(rows(db,p).some(r=>r.claimIds.includes(unique)))throw Error('该运行标识已经使用')
  if(!manual&&(!s.enabled||!stamp(s.nextRunAt)||s.nextRunAt>now||now-s.nextRunAt>L.graceMs||!occurrence(s,s.nextRunAt)))throw Error('不存在当前可以执行的定时发生')
  const prior=s.nextRunAt
  // A manual run near an automatically scheduled occurrence explicitly consumes
  // it. A once schedule is consumed regardless of its scheduled timestamp.
  const consume=!manual||s.kind==='once'||s.enabled&&stamp(prior)&&prior<=now+L.graceMs
  const scheduledAt=consume&&stamp(prior)?prior:manual?now:s.nextRunAt
  if(consume){
    const at=s.kind==='once'?s.startAt:scheduledAt
    s.lastOccurrenceAt=Math.max(s.lastOccurrenceAt??0,at)
    if(s.kind==='daily'){const k=dateKey(localParts(at,s.timeZone));if(!s.lastDailyDate||k>s.lastDailyDate)s.lastDailyDate=k}
  }
  s.runCount++;s.claimIds.push(unique)
  const run={runId:unique,scheduledAt,startedAt:now,finishedAt:null,outcome:'running',manual,reason:manual?'manual':'scheduled'}
  s.history.push(run);if(s.history.length>L.history)s.history.splice(0,s.history.length-L.history)
  if(exhausted(s)){s.enabled=false;s.nextRunAt=null;s.pausedReason=s.kind==='once'?'completed':'budget'}
  else if(consume&&s.enabled){
    const next=nextFrom(s,manual?Math.max(now,scheduledAt):scheduledAt)
    if(next===null){s.enabled=false;s.nextRunAt=null;s.pausedReason='completed'}else{s.nextRunAt=next;s.pausedReason=null}
  }
  // A manual run cannot reactivate a disabled/paused task.
  rev(s)
  return {schedule:s,run}
}
export function finishSchedule(db,profile,id,runId,outcome,reason,now=Date.now()){
  nowOk(now)
  if(!profileOk(profile)||!idOk(id)||!idOk(runId)||!outcomes.has(outcome)||outcome==='running')return false
  // Settlement is bound to the profile captured by the committed Job. It may
  // be nonactive when the task ends, but no renderer input may select it.
  if(!record(db.schedules)||!Object.hasOwn(db.schedules,profile))return false
  const all=rows(db,profile),matches=all.filter(s=>s.id===id);if(matches.length!==1)return false
  const s=matches[0],running=s.history.filter(h=>h.runId===runId&&h.outcome==='running')
  if(running.length!==1)return false
  const r=running[0];r.outcome=outcome;r.finishedAt=Math.max(r.startedAt,now);r.reason=reasons.has(reason)?reason:outcome
  if(outcome!=='succeeded'){s.enabled=false;s.nextRunAt=null;s.pausedReason=reason==='approval-denied'?'approval-denied':outcome}
  else if(exhausted(s)){s.enabled=false;s.nextRunAt=null;s.pausedReason=s.kind==='once'?'completed':'budget'}
  // A long task is not followed by a burst of backlogged automatic occurrences.
  else if(s.enabled&&(!stamp(s.nextRunAt)||s.nextRunAt<=now)){s.enabled=false;s.nextRunAt=null;s.pausedReason='missed'}
  rev(s)
  return true
}
