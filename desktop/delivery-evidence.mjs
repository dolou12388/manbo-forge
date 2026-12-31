// Renderer-only observations, never file capabilities or model context.
// Version ids already bind the owner, project, turn and byte digest.
const observations=new Map(),listeners=new Set()
export const observeEvidence=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
export function previewEvidence(session,turn,version){
  return observations.get(JSON.stringify([session,turn,version]))
}
export function recordPreview(session,turn,version,status){
  if(!session||!turn||!version)return
  const key=JSON.stringify([session,turn,version])
  if(observations.get(key)===status)return
  observations.delete(key)
  observations.set(key,status)
  if(observations.size>256)observations.delete(observations.keys().next().value)
  for(const fn of listeners)fn()
}
export function deliveryEvidence(row,preview,goal){
  const current=!row.state||row.state==='metadata'
  const verified=current&&row.contentVerified===true
  const snapshot=!!(row.previewId||row.versionId)
  return {
    file:({missing:'原文件缺失',changed:'文件已修改',replaced:'文件已替换',metadata:'文件属性变化'})[row.state]||'文件存在',
    content:verified?'已读取并匹配':!current?'原内容未核验':row.checkFailed?'核验失败':'待核验',
    render:!snapshot?'无交付版预览':preview||'未预览',
    goal:verified&&goal==='yes'?'用户确认达成':verified&&goal==='no'?'用户标记未达成':'待用户确认',
    verified
  }
}
