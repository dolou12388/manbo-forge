// Refuse to silently strip private inputs or rewrite historical SDK messages.
export function editMode(messages,index,retraction){
  const m=messages?.[index]
  if(m?.role!=='user'||m.localResume===1)return null
  const complex=!!(m.attachments?.length||m.documents?.length||m.references?.length||m.replyRef||m.reply||m.scheduledTaskId||messages[index+1]?.team?.length)
  return !complex&&index===messages.length-2&&m.turnId&&retraction?.turnId===m.turnId&&retraction.available&&!retraction.recovery?'replace':'append'
}
export function editedText(value){
  if(typeof value!=='string'||!value.trim()||value.length>24000)throw Error('请输入修改后的问题（最多 24000 字符）')
  if(/^\s*\/(?:github|search|bing|baidu|ddg)(?:\s|$)/i.test(value))throw Error('消息编辑仅发送普通对话；搜索命令请使用输入区')
  return value.trim()
}
export function pendingEditScope(s){
  return JSON.stringify([s.id,s.root||'',s.projectId||'',s.model,s.messages.length,s.messages.at(-1)?.turnId||'',s.messages.at(-1)?.startedAt||0])
}
