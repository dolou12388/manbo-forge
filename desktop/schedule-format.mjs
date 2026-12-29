// Renderer-only formatting and safe datetime-local conversion in the pinned
// IANA timezone. The scheduler independently validates every submitted field.
export const scheduleStatuses=Object.freeze({running:'运行中',scheduled:'已启用',paused:'已暂停',completed:'已完成',disabled:'未启用'})
export const scheduleOutcomes=Object.freeze({running:'运行中',succeeded:'已完成',failed:'失败',interrupted:'已中断',stopped:'已停止'})
export const scheduleReasons=Object.freeze({missed:'错过执行时间', 'clock-gap':'系统休眠或时钟变化', 'scope-invalid':'目标会话、工作区或模型已变化', interrupted:'上次执行中断', failed:'本轮执行失败', stopped:'本轮主动停止',invalid:'计划配置无效',completed:'已完成计划',budget:'运行次数已用完',disabled:'已停用',restart:'应用重启，本轮没有恢复', 'admission-failed':'本轮未能开始', 'save-failed':'任务状态未能安全保存', 'approval-denied':'操作未获批准',timeout:'执行超时',cancelled:'已取消',unknown:'本轮没有完成','recovery-required':'目标会话有待处理的恢复任务','account-changed':'登录账号已切换'})
export const pad=n=>String(n).padStart(2,'0')
export function scheduleZone(value){
  try{if(typeof value==='string'&&value.length<=100){new Intl.DateTimeFormat('en',{timeZone:value}).format(0);return value}}catch{}
  return 'UTC'
}
function isoParts(ms,zone){
  const fmt=new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  return Object.fromEntries(fmt.formatToParts(ms).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]))
}
export function localDateInput(ms,zone){
  if(!Number.isFinite(ms))return ''
  const p=isoParts(ms,scheduleZone(zone))
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute
}
export function parseScheduleInstant(value,zone){
  const parts=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value||'')
  if(!parts)return {error:'请选择日期和时间。'}
  const [,y,m,d,h,min]=parts.map(Number),guess=Date.UTC(y,m-1,d,h,min)
  if(y<1970||y>9999||m<1||m>12||d<1||d>31||h>23||min>59||localDateInput(guess,'UTC')!==value)return {error:'日期或时间无效。'}
  // Sample offsets around the civil instant rather than interpreting the input
  // in the browser process timezone. Reject non-existent/ambiguous DST times.
  const tz=scheduleZone(zone),offsets=new Set()
  for(let dt=-36*3600000;dt<=36*3600000;dt+=3*3600000){
    const sample=guess+dt,p=isoParts(sample,tz)
    const asUTC=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)
    offsets.add(asUTC-sample)
  }
  const matches=[...offsets].map(offset=>guess-offset).filter(ms=>localDateInput(ms,tz)===value)
  if(matches.length!==1)return {error:matches.length?'该时间在时区切换时重复，请选择另一时间。':'该时间在此时区不存在，请选择另一时间。'}
  return {startAt:matches[0]}
}
export const scheduleLimit=s=>s.kind==='once'?1:Number(s.maxRuns)||1
export function scheduleCadence(s){
  return s.kind==='daily'?'每天 '+pad(s.hour)+':'+pad(s.minute):s.kind==='interval'?'每 '+s.intervalMinutes+' 分钟':'单次执行'
}
export function scheduleDate(ms,zone){
  if(!Number.isFinite(ms)||ms<=0)return '—'
  return localDateInput(ms,zone).replace('T',' ')
}
export function eligibleScheduleSessions(state){
  return (state.sessions||[]).filter(s=>!s.agentId&&!s.archived&&!state.projects?.some(p=>p.id===s.projectId&&p.archived)&&(state.models||[]).includes(s.model))
}
export function scheduleEligibility(row,state){
  const target=eligibleScheduleSessions(state).find(s=>s.id===row.sessionId)
  if(row.targetValid===false||!target||target.model!==row.model)return '目标会话或当前模型已变化，请编辑计划。'
  if(row.pausedReason==='invalid')return '计划配置无效，请编辑计划。'
  if(Number(row.runCount)>=scheduleLimit(row))return '运行次数已用完，请新建计划。'
  if(row.status==='running'||row.history?.some(h=>h.outcome==='running'))return '已有运行中的任务。'
  if(state.tasks?.some(t=>t.id===row.sessionId))return '目标会话有运行中的任务。'
  return ''
}
export function validateScheduleDraft(draft,state,{now=Date.now(),editing=false}={}){
  if(!draft.name.trim()||draft.name.length>80)return {error:'请填写任务名称（最多 80 字符）。'}
  if(!draft.prompt.trim()||draft.prompt.length>8000)return {error:'请填写任务内容（最多 8,000 字符）。'}
  const session=eligibleScheduleSessions(state).find(s=>s.id===draft.sessionId)
  if(!session)return {error:'请选择有效会话及可用模型。'}
  const maxRuns=draft.kind==='once'?1:Number(draft.maxRuns)
  if(!Number.isInteger(maxRuns)||maxRuns<1||maxRuns>365)return {error:'运行次数应为 1–365。'}
  const timeZone=scheduleZone(draft.timeZone)
  const base={name:draft.name.trim(),prompt:draft.prompt,sessionId:session.id,model:session.model,kind:draft.kind,timeZone,maxRuns,enabled:!!draft.enabled}
  if(draft.kind==='once'){
    const parsed=parseScheduleInstant(draft.start,timeZone)
    if(parsed.error)return parsed
    if(parsed.startAt<=now)return {error:'单次执行时间应晚于现在。'}
    return {value:{...base,startAt:parsed.startAt}}
  }
  if(draft.kind==='daily'){
    const hour=Number(draft.hour),minute=Number(draft.minute)
    if(!Number.isInteger(hour)||hour<0||hour>23||!Number.isInteger(minute)||minute<0||minute>59)return {error:'请选择有效的时刻。'}
    return {value:{...base,hour,minute}}
  }
  if(draft.kind==='interval'){
    const intervalMinutes=Number(draft.intervalMinutes)
    if(!Number.isInteger(intervalMinutes)||intervalMinutes<15||intervalMinutes>43200)return {error:'间隔应为 15–43200 分钟。'}
    return {value:{...base,intervalMinutes}}
  }
  return {error:'请选择执行频率。'}
}
