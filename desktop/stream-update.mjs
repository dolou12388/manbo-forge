// A progress tick can replace only public presentation fields of a running
// answer. All other transitions still send authoritative full snapshots.
const kind='forge-answer-v1'
export function streamUpdate(base,rendererScope,active,index,answer,turnMetrics,priorText){
  // Only compare already projected text from the immediately preceding
  // publication. Redactions, rewritten prefixes and new runs use a full value.
  const text=typeof priorText==='string'&&priorText.length>64&&answer.text?.startsWith(priorText)&&
    !/[\uD800-\uDBFF]$/.test(priorText)
    ?{append:answer.text.slice(priorText.length),offset:priorText.length}:{text:answer.text}
  return {kind,base,revision:base+1,rendererScope,active,index,turnId:answer.turnId,
    ...text,thinking:answer.thinking,summarySpans:answer.summarySpans,legacyNote:answer.legacyNote,transportPhase:answer.transportPhase,retryAttempt:answer.retryAttempt,timeoutRetries:answer.timeoutRetries,publicAnswerVersion:answer.publicAnswerVersion,
    modelUsage:answer.modelUsage,turnMetrics}
}
export function acceptUpdate(previous,next){
  if(!next||previous&&Number.isFinite(previous.revision)&&next.revision<=previous.revision)return previous
  if(next.kind!==kind)return next
  if(!previous?.logged||!next.rendererScope||previous.rendererScope!==next.rendererScope||
    previous.active!==next.active||previous.revision!==next.base||next.revision!==next.base+1||
    !Number.isSafeInteger(next.index)||!next.turnId)return null
  const i=previous.sessions.findIndex(s=>s.id===next.active)
  const session=previous.sessions[i],m=session?.messages?.[next.index]
  if(m?.role!=='assistant'||m.turnId!==next.turnId||m.runState!=='running')return null
  let text=next.text
  if(next.append!==undefined||next.offset!==undefined){
    if(text!==undefined||typeof m.text!=='string'||typeof next.append!=='string'||next.offset!==m.text.length)return null
    text=m.text+next.append
  }
  if(typeof text!=='string')return null
  const messages=session.messages.slice(),sessions=previous.sessions.slice()
  messages[next.index]={...m,text,thinking:next.thinking,summarySpans:next.summarySpans,legacyNote:next.legacyNote,transportPhase:next.transportPhase,retryAttempt:next.retryAttempt,timeoutRetries:next.timeoutRetries,publicAnswerVersion:next.publicAnswerVersion,modelUsage:next.modelUsage}
  sessions[i]={...session,messages}
  return {...previous,revision:next.revision,sessions,turnMetrics:next.turnMetrics}
}
