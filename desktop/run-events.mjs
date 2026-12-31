// Private, append-only audit metadata on the owning assistant turn. No
// arguments, message text, executable queue, or grants. Sequence is the
// 1-based array position. The host alone mints turn and approval IDs.
const limit=8192
const kinds=new Set(['start','tool','approval','allow','deny','stop','revokeSite','outcome','received'])
const decisions=new Set(['allow','deny'])
const validCall=n=>Number.isSafeInteger(n)&&n>0
const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)

export function startRunEvents(answer){
  if(!validId(answer.turnId)||answer.runEvents)throw Error('运行事件归属无效')
  const log=answer.runEvents={v:1,rows:[['start']]}
  const seen=new Set(),pending=new Map()
  return (kind,callId,approvalId)=>{
    if(!kinds.has(kind)||kind==='start'||log.truncated)return false
    const approval=kind==='approval'||decisions.has(kind)
    const runOnly=kind==='stop'||kind==='revokeSite'
    if(!runOnly&&!validCall(callId)||approval&&!validId(approvalId))return false
    const key=approval?kind+'/'+approvalId:kind+'/'+(runOnly?'':callId)
    if(seen.has(key)&&kind!=='revokeSite')return false
    if(decisions.has(kind)&&pending.get(approvalId)!==callId)return false
    if(approval&&!seen.has('tool/'+callId))return false
    if(kind==='outcome'&&!seen.has('tool/'+callId)||kind==='received'&&!seen.has('outcome/'+callId))return false
    if(log.rows.length>=limit){log.truncated=true;return false}
    seen.add(key)
    if(kind==='approval')pending.set(approvalId,callId)
    if(decisions.has(kind))pending.delete(approvalId)
    log.rows.push(runOnly?[kind]:approval?[kind,callId,approvalId]:[kind,callId])
    return true
  }
}

// For host-side reconciliation only. A terminal event is derived from the
// saved turn so a failed checkpoint cannot leave behind a success event.
export function runEventsSince(answer,after=0){
  const log=answer?.runEvents
  if(!validId(answer?.turnId)||log?.v!==1||!Array.isArray(log.rows)||log.rows.length>limit||
    !Number.isSafeInteger(after)||after<0)return []
  const result=[]
  for(let i=after;i<log.rows.length;i++){
    const row=log.rows[i]
    if(!Array.isArray(row)||!kinds.has(row[0]))return []
    const [kind,callId,approvalId]=row
    const event={id:answer.turnId+'/'+(i+1),seq:i+1,kind}
    if(validCall(callId))event.callId=callId
    if(validId(approvalId))event.approvalId=approvalId
    if(decisions.has(kind)||kind==='stop'||kind==='revokeSite')event.commandId=event.id
    result.push(event)
  }
  if(after<=log.rows.length&&['succeeded','failed','interrupted'].includes(answer.runState)){
    const seq=log.rows.length+1
    result.push({id:answer.turnId+'/'+seq,seq,kind:'finish',outcome:answer.runState})
  }
  return result
}
