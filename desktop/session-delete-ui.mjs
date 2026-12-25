// Renderer only: capture the explicit deletion scope and backend revision.
// Main independently repeats exact owner, ID, count and safety validation.
export function sessionDeletionPlan(state,target){
  const d=state.sessionDeletion
  if(!d?.available||typeof d.revision!=='string'||!d.revision)return {reason:d?.blockedReason||'当前无法删除会话，请重新打开应用后重试。'}
  if(d.busy||state.tasks?.length||state.awaiting||state.busy)return {reason:d.blockedReason||'请先结束运行中的任务或待审批操作。'}
  const ids=new Set(Array.isArray(d.blockedIds)?d.blockedIds:[])
  if(target?.scope==='archived'){
    const all=Array.isArray(d.archivedIds)?d.archivedIds:[]
    const actual=(state.sessions||[]).filter(s=>s.archived===true).map(s=>s.id)
    if(d.archivedCount!==all.length||new Set(all).size!==all.length||all.length!==actual.length||actual.some(id=>!all.includes(id)))return {reason:'归档状态已变化，请重新确认。'}
    if(!all.length)return {reason:'没有单独归档的会话。'}
    if(all.some(id=>ids.has(id)))return {reason:'部分归档会话关联定时任务或未结算运行，请先处理，不能跳过这些会话。'}
    return {payload:{scope:'archived',ids:[...all],count:all.length,revision:d.revision},type:'deleteArchivedSessions'}
  }
  const session=(state.sessions||[]).find(s=>s.id===target?.id)
  if(!session)return {reason:'会话已不存在。'}
  if(ids.has(session.id))return {reason:'此会话关联定时任务或未结算运行，请先处理或移除关联计划。'}
  return {payload:{scope:'session',id:session.id,count:1,revision:d.revision},type:'deleteSession'}
}
export function deletePlanMatches(captured,state){
  if(!captured?.payload)return false
  const current=sessionDeletionPlan(state,captured.payload)
  return current.type===captured.type&&JSON.stringify(current.payload)===JSON.stringify(captured.payload)
}
// Local view data belongs to extant conversations only. Prune using exact
// session identifiers, not title/name or the currently selected conversation.
export function pruneSessionMap(value,ids,composite=false){
  const keep=ids instanceof Set?ids:new Set(ids)
  const good=key=>composite?[...keep].some(id=>key.startsWith(id+':')):keep.has(key)
  const entries=Object.entries(value),filtered=entries.filter(([key])=>good(key))
  return entries.length===filtered.length?value:Object.fromEntries(filtered)
}
