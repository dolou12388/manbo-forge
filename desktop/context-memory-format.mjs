// Renderer metadata helpers. Never infer model capabilities, memory references
// or verified fact claims from a model-generated answer.
export const memoryKinds=Object.freeze({fact:'事实',decision:'决策',todo:'待办'})
export function memorySourceOptions(session,state){
  if(!session?.projectId||session.archived||session.recoveryAvailable||state.projects?.find(p=>p.id===session.projectId)?.archived)return []
  const messages=Array.isArray(session.messages)?session.messages:[]
  const counts=new Map()
  for(const m of messages)if(typeof m.turnId==='string')counts.set(m.turnId,(counts.get(m.turnId)||0)+1)
  let ordinal=0
  return messages.flatMap((m,i)=>{
    if(m.role==='user')ordinal++
    const user=messages[i-1]
    if(m.role!=='assistant'||m.runState!=='succeeded'||m.scheduleOutcome&&m.scheduleOutcome!=='succeeded'||typeof m.turnId!=='string'||!m.turnId||counts.get(m.turnId)!==2||user?.role!=='user'||user.turnId!==m.turnId)return []
    // Provenance is a pointer only, not an extraction of historic message text.
    return [{id:'turn-'+i,source:{type:'session',sessionId:session.id,turnId:m.turnId},label:'第 '+ordinal+' 轮'+(formatMemoryTime(m.startedAt)?' · '+formatMemoryTime(m.startedAt):'')}]
  }).slice(-50).reverse()
}
export function equalMemorySource(a,b){
  if(!a||!b||a.type!==b.type)return false
  return a.type==='manual'||a.type==='session'&&a.sessionId===b.sessionId&&a.turnId===b.turnId
}
export function memorySourceLabel(source,state,projectId){
  if(source?.type!=='session')return '手动记录'
  const session=state?.sessions?.find(s=>s.id===source.sessionId&&s.projectId===projectId)
  return session?.title?'来源：'+session.title:'历史对话'
}
export function formatMemoryTime(value){
  if(!Number.isFinite(value)||value<=0)return ''
  try{return new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}catch{return ''}
}
export function memoryRecordIssue({kind,title,content,source}){
  if(!Object.hasOwn(memoryKinds,kind))return '请选择记忆类别。'
  if(typeof title!=='string'||!title.trim()||title.length>80)return '请填写标题（最多 80 字符）。'
  if(typeof content!=='string'||!content.trim()||content.length>1200)return '请填写记忆内容（最多 1,200 字符）。'
  if(!source||!['manual','session'].includes(source.type)||source.type==='session'&&(!source.sessionId||!source.turnId))return '请选择有效来源。'
  return ''
}
