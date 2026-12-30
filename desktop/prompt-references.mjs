// Renderer-only prompt selection helpers. Candidate tokens come exclusively
// from the trusted preload broker; labels and file paths never become a
// substitute for the actual opaque admission tokens.
export const MAX_REFERENCE_COUNT=8
const direct=/^\/(github|search|bing|baidu|ddg)(?:\s+([\s\S]*))?$/i
export const directCommand=text=>String(text||'').trim().match(direct)
const commands=[
  {kind:'command',label:'/search',detail:'网页搜索'},
  {kind:'command',label:'/github',detail:'GitHub 项目'},
  {kind:'command',label:'/bing',detail:'必应搜索'},
  {kind:'command',label:'/baidu',detail:'百度搜索'},
  {kind:'command',label:'/ddg',detail:'DuckDuckGo 搜索'}
]
export function promptTrigger(text,caret,end=caret){
  if(typeof text!=='string'||!Number.isInteger(caret)||caret!==end||caret<0||caret>text.length)return null
  // Direct public search commands own their entire query, including literal @.
  if(/^\s*\/(?:github|search|bing|baidu|ddg)\s+/i.test(text))return null
  const line=text.slice(0,caret),lastBreak=line.lastIndexOf('\n')
  for(let i=caret-1;i>lastBreak;i--){
    const marker=line[i],before=i>0?line[i-1]:''
    if(marker!=='@'&&marker!=='/')continue
    // Slashes embedded in paths/URLs and @ in ordinary email addresses are text.
    if(marker==='/'&&i>0&&!/\s|[（(「『【]/u.test(before))continue
    if(marker==='@'&&i>0&&/[A-Za-z0-9_+.-]/.test(before))continue
    const query=line.slice(i+1)
    if(query.length>160||/[\r\n]/.test(query)||marker==='/'&&/[\s/\\]/.test(query))continue
    return {kind:marker==='@'?'workspace':'commands',marker,start:i,end:caret,query,atBeginning:!text.slice(0,i).trim()}
  }
  return null
}
export function localCommands(trigger){
  return trigger?.kind==='commands'&&trigger.atBeginning?commands.filter(c=>c.label.slice(1).startsWith(trigger.query.toLowerCase())):[]
}
export function applyPromptSelection(text,trigger,replacement=''){
  if(!trigger||text.slice(trigger.start,trigger.end)!==trigger.marker+trigger.query)return null
  return {text:text.slice(0,trigger.start)+replacement+text.slice(trigger.end),caret:trigger.start+replacement.length}
}
export function referenceBinding(state,session){
  if(!session?.id||session.archived||(state.projects||[]).some(p=>p.id===session.projectId&&p.archived))return null
  return JSON.stringify([state.rendererScope||state.account||'',session.id,session.projectId||'',session.root||'',session.model||''])
}
export function safeReferenceCandidate(value){
  if(!value||!['file','folder','skill','mcp'].includes(value.kind)||typeof value.token!=='string'||!value.token.length||value.token.length>512||typeof value.label!=='string'||!value.label.trim())return null
  return {token:value.token,kind:value.kind,label:value.label.slice(0,240),...(typeof value.detail==='string'&&value.detail?{detail:value.detail.slice(0,500)}:{})}
}
export function addReference(entries,value){
  const item=safeReferenceCandidate(value)
  if(!item)return {error:'该引用不可用。'}
  if(entries.some(r=>r.token===item.token||r.kind===item.kind&&r.label===item.label&&r.detail===item.detail))return {entries,duplicate:true}
  if(entries.length>=MAX_REFERENCE_COUNT)return {error:'每条消息最多 8 项引用。'}
  return {entries:[...entries,item]}
}
export function referenceSendIssue(entries,command,team){
  if(!entries.length)return ''
  if(command)return '引用不会发送给搜索引擎。请移除引用或改为普通对话。'
  if(team)return '引用仅用于主模型，请关闭子代理或移除引用。'
  return ''
}
