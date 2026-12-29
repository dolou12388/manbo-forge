// A progress tick can replace only public presentation fields of a running
// answer. All other transitions still send authoritative full snapshots.
const kind='forge-answer-v1'
export function streamUpdate(base,rendererScope,active,index,answer,turnMetrics){
  return {kind,base,revision:base+1,rendererScope,active,index,turnId:answer.turnId,
    text:answer.text,thinking:answer.thinking,summarySpans:answer.summarySpans,legacyNote:answer.legacyNote,transportPhase:answer.transportPhase,retryAttempt:answer.retryAttempt,timeoutRetries:answer.timeoutRetries,publicAnswerVersion:answer.publicAnswerVersion,
    modelUsage:answer.modelUsage,turnMetrics}
}
export function acceptUpdate(previous,next){
  if(!next||previous&&Number.isFinite(previous.revision)&&next.revision<=previous.revision)return previous
  if(next.kind!==kind)return next
  if(!previous?.logged||!next.rendererScope||previous.rendererScope!==next.rendererScope||
    previous.active!==next.active||previous.revision!==next.base||next.revision!==next.base+1||
    !Number.isSafeInteger(next.index)||typeof next.text!=='string'||!next.turnId)return null
  const i=previous.sessions.findIndex(s=>s.id===next.active)
  const session=previous.sessions[i],m=session?.messages?.[next.index]
  if(m?.role!=='assistant'||m.turnId!==next.turnId||m.runState!=='running')return null
  const messages=session.messages.slice(),sessions=previous.sessions.slice()
  messages[next.index]={...m,text:next.text,thinking:next.thinking,summarySpans:next.summarySpans,legacyNote:next.legacyNote,transportPhase:next.transportPhase,retryAttempt:next.retryAttempt,timeoutRetries:next.timeoutRetries,publicAnswerVersion:next.publicAnswerVersion,modelUsage:next.modelUsage}
  sessions[i]={...session,messages}
  return {...previous,revision:next.revision,sessions,turnMetrics:next.turnMetrics}
}
