// Encrypted session metadata helpers. SDK measurements remain distinct from
// provider-reported tokens, and an old model's measurements are not reused as
// the new model's context window.
import {createHash} from 'node:crypto'
import {autoContextPreference,contextPolicy} from './models/context-policy.mjs'
const int=(v,min=0,max=100000000)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const stamp=v=>int(v,1,253402300799999)
const modelOk=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v)
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const numeric=['used','estimatedTotal','measured','estimated','trigger','reserve','lastOutput','lastReasoning','compactionCount','providerInput','providerOutput']
export function safeContextUsage(raw,model,policy){
  if(!raw||raw.model!==model||!modelOk(model)||!int(raw.limit,1024)||!int(raw.input,256,raw.limit)||!int(raw.output,64,raw.limit)||
    !int(raw.used)||!stamp(raw.at)||!['estimated','provider'].includes(raw.source)||
    (policy&&(raw.limit!==policy.limit||raw.output!==policy.output||raw.input>policy.limit)))return null
  const out={model,limit:raw.limit,input:raw.input,output:raw.output,source:raw.source,at:raw.at}
  for(const field of numeric)if(int(raw[field]))out[field]=raw[field]
  if(['primary','compaction'].includes(raw.providerKind))out.providerKind=raw.providerKind
  return out
}
const outcomes=new Set(['running','succeeded','failed','interrupted'])
const reasons=new Set(['auto','manual'])
function safeCompact(row){
  if(!row||!uuid.test(row.runId||'')||!reasons.has(row.reason)||!outcomes.has(row.outcome)||!modelOk(row.model)||!stamp(row.startedAt)||
    (row.outcome!=='running'&&(!stamp(row.finishedAt)||row.finishedAt<row.startedAt)))return null
  return {runId:row.runId,reason:row.reason,outcome:row.outcome,model:row.model,startedAt:row.startedAt,
    ...(row.outcome==='running'?{}:{finishedAt:row.finishedAt}),...(typeof row.error==='string'&&row.error?{error:row.error.slice(0,180)}:{})}
}
export function recordCompaction(s,value){
  const row=safeCompact(value);if(!row)throw Error('上下文压缩记录无效')
  const old=Array.isArray(s.contextHistory)?s.contextHistory.filter(r=>r.runId!==row.runId):[]
  s.contextHistory=[...old,row].slice(-12)
  s.contextCompaction=row
  return row
}
export function normalizeContextSessions(db,now=Date.now()){
  let changed=false
  for(const bucket of [db,...Object.values(db.profiles||{})])for(const s of bucket.sessions||[]){
    if(!s||typeof s!=='object')continue
    const raw=s.contextUsage
    if(raw){
      const checked=safeContextUsage(raw,raw.model)
      if(JSON.stringify(raw)!==JSON.stringify(checked)){if(checked)s.contextUsage=checked;else delete s.contextUsage;changed=true}
    }
    if(s.contextLastAttempt){
      const checked=safeContextUsage(s.contextLastAttempt,s.contextLastAttempt.model)
      if(JSON.stringify(s.contextLastAttempt)!==JSON.stringify(checked)){if(checked)s.contextLastAttempt=checked;else delete s.contextLastAttempt;changed=true}
    }
    const current=s.contextCompaction
    const history=Array.isArray(s.contextHistory)?s.contextHistory.map(safeCompact).filter(Boolean).slice(-12):[]
    if(s.contextHistory!==undefined&&JSON.stringify(s.contextHistory)!==JSON.stringify(history)){s.contextHistory=history;changed=true}
    const active=safeCompact(current)
    if(active?.outcome==='running'){
      recordCompaction(s,{...active,outcome:'interrupted',finishedAt:Math.max(active.startedAt,now),error:'上次压缩中断，旧上下文已保留；不会自动重试'})
      s.contextAutoHold=true;s.contextLastAttempt=null;changed=true
    }else if(current&&JSON.stringify(current)!==JSON.stringify(active)){if(active)s.contextCompaction=active;else delete s.contextCompaction;changed=true}
    // This runs before runtime-state's normal crash migration; a previous
    // automatically authorized in-flight turn has an uncertain model cost.
    if(s.messages?.some(m=>m?.role==='assistant'&&m.runState==='running')&&s.contextLastAttempt!==null){s.contextLastAttempt=null;changed=true}
    if(s.messages?.some(m=>m?.role==='assistant'&&m.runState==='running'&&m.contextAutoAllowed===true)&&s.contextAutoHold!==true){
      s.contextAutoHold=true;changed=true
    }
  }
  return changed
}
export function contextRevision(db,s,policy,job){
  return createHash('sha256').update(JSON.stringify([db.profile,s?.id,s?.model,s?.messages?.length,s?.native?.data?.messages?.length,
    policy.limit,policy.input,policy.output,policy.source,autoContextPreference(db),!!s?.contextAutoHold,s?.contextCompaction?.runId,s?.contextCompaction?.outcome,
    s?.contextUsage?.at,job?.runId])).digest('hex').slice(0,32)
}
const compactable=s=>!!s?.native&&Array.isArray(s.native.data?.messages)&&s.native.data.messages.some(m=>m.type==='user')&&
  s.messages?.some(m=>m.role==='assistant'&&m.runState==='succeeded'&&!m.plain)
export function contextView(db,s,job){
  const policy=contextPolicy(db,s?.model,{auto:!s?.contextAutoHold&&!s?.recovery?.length})
  const usage=safeContextUsage(job?.contextUsage||s?.contextUsage,s?.model,policy)
  const attempt=safeContextUsage(job?.contextUsage??(s&&Object.hasOwn(s,'contextLastAttempt')?s.contextLastAttempt:s?.contextUsage),s?.model,policy)
  const hold=!!s?.contextAutoHold
  const canCompact=!!db.key&&!!s&&!s.archived&&db.models?.includes(s.model)&&!job&&!s.recovery?.length&&compactable(s)
  const autoCompact=autoContextPreference(db)
  return {model:s?.model||'',limit:policy.limit,input:policy.input,output:policy.output,source:policy.source,knownWindow:policy.knownWindow,
    used:usage?.used??null,usageSource:usage?(usage.source==='provider'?'provider':'sdk-estimate'):'unknown',
    ...(int(attempt?.providerInput)?{providerInput:attempt.providerInput}:{}),...(int(attempt?.providerOutput)?{providerOutput:attempt.providerOutput}:{}),...(attempt?.providerKind?{providerKind:attempt.providerKind}:{}),
    ...(usage?.at?{checkedAt:usage.at}:{}),...(int(usage?.trigger)?{trigger:usage.trigger}:{}),
    autoCompact,effectiveAuto:job?.contextPolicy?job.contextPolicy.autoCompact:!!autoCompact&&!hold&&!s?.recovery?.length,hold,canCompact,
    revision:contextRevision(db,s,policy,job),compaction:safeCompact(s?.contextCompaction)}
}

// Native transfer exports all history. A real newly completed compaction
// message is required, with unchanged native session identity and same model.
export function newCompactionCount(before,after){
  const prior=new Set((before?.messages||[]).filter(m=>m?.type==='compaction').map(m=>m.id))
  return (Array.isArray(after?.messages)?after.messages:[]).filter(m=>m?.type==='compaction'&&!prior.has(m.id)).length
}
export function verifyNativeCompaction(before,after,model,reason){
  if(!after||!Array.isArray(after.messages)||before&&after.info?.id!==before.info?.id)return false
  const prior=new Set((before?.messages||[]).filter(m=>m?.type==='compaction').map(m=>m.id))
  const rows=after.messages.filter(m=>m?.type==='compaction'&&!prior.has(m.id)),r=rows[0]
  return rows.length===1&&r.status==='completed'&&r.reason===reason&&r.model?.id===model&&r.model?.providerID==='manbo'&&
    typeof r.summary==='string'&&!!r.summary.trim()&&!r.native
}

export function nativeCompactionProviderUsage(before,after,model,reason){
  if(!verifyNativeCompaction(before,after,model,reason))return null
  const prior=new Set((before?.messages||[]).filter(m=>m?.type==='compaction').map(m=>m.id))
  const t=after.messages.find(m=>m?.type==='compaction'&&!prior.has(m.id))?.tokens
  const parts=[t?.input,t?.cache?.read,t?.cache?.write]
  // SDK normalized provider-token receipt, not the post-summary projection.
  if(!parts.every(n=>int(n)))return null
  const n=parts.reduce((a,b)=>a+b,0)
  if(!int(n,1))return null
  return {providerInput:n,...(int(t?.output,1)?{providerOutput:t.output}:{}),providerKind:'compaction'}
}
