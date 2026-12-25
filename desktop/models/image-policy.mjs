// An ID alone, its vendor name or a prior login cannot establish image support.
const gateway='https://api.manbo.cloud/v1'
const key=(scope,id)=>JSON.stringify([gateway,scope,id])
export const IMAGE_ONLY_PROMPT='[仅图片，默认请求] 请描述本轮图片中的内容。'
export function catalogImageCapabilities(data,allowed){
  const candidates=new Map(),result=[]
  for(const row of Array.isArray(data)?data:[]){
    if(!allowed.includes(row?.id))continue
    const sets=[row.input_modalities,row?.architecture?.input_modalities,row?.capabilities?.input].filter(x=>Array.isArray(x)&&x.length&&x.length<=16&&x.every(k=>typeof k==='string'&&k.length<40))
    for(const values of sets){const status=values.includes('image')?'supported':'unsupported';const prior=candidates.get(row.id);candidates.set(row.id,prior&&prior!==status?'unknown':status)}
  }
  for(const [model,status] of candidates)if(status!=='unknown')result.push({model,status})
  return result
}
export function capabilityScope(db){return JSON.stringify([db.profile,db.account?.user?.group||db.account?.group||null])}
export function refreshCapabilities(db,data,allowed){
  const scope=capabilityScope(db)
  db.modelImageFacts={scope,rows:catalogImageCapabilities(data,allowed)}
}
export function getCapability(db,model){
  const scope=capabilityScope(db)
  if(db.key&&db.models?.includes(model)){
    const fact=db.modelImageFacts?.scope===scope&&db.modelImageFacts.rows?.find(x=>x.model===model)
    if(fact&&['supported','unsupported'].includes(fact.status))return {status:fact.status,source:'gateway'}
    const s=db.manualImageFacts?.[key(scope,model)]
    if(s==='supported'||s==='unsupported')return {status:s,source:'manual'}
  }
  return {status:'unknown',source:'unknown'}
}
export function setManualCapability(db,model,status){
  if(!db.key||!db.models.includes(model)||!['supported','unsupported','unknown'].includes(status))throw Error('模型或视觉能力设置无效')
  if(getCapability(db,model).source==='gateway')throw Error('模型目录已明确提供此项能力，不使用手动覆盖')
  const table={...db.manualImageFacts},k=key(capabilityScope(db),model)
  if(status==='unknown')delete table[k];else table[k]=status
  db.manualImageFacts=table
}
export function turnInput(kind,value,draft,capability){
  const obj=value&&typeof value==='object'&&!Array.isArray(value)?value:null
  const rawText=kind==='send'&&!obj?value:obj?.text
  if(typeof rawText!=='string'||rawText.length>24000)throw Error('消息格式无效或超过 24000 字符')
  if(obj&&Object.keys(obj).some(k=>!({send:['text','attachmentIds'],autoSend:['text','attachmentIds','limit','mode','model','peerCollaboration'],teamSend:['text','attachmentIds','tasks']}[kind]||[]).includes(k)))throw Error('消息中包含不支持的字段')
  const ids=obj&&Object.hasOwn(obj,'attachmentIds')?obj.attachmentIds:[]
  if(!Array.isArray(ids)||ids.length>8||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))||new Set(ids).size!==ids.length)throw Error('图片列表无效')
  if(draft.length!==ids.length||ids.some((id,i)=>id!==draft[i]?.id))throw Error('附件草稿已变化，请确认当前图片后再发送')
  const text=rawText.trim()
  if(!ids.length&&!text)throw Error('请输入文字或添加图片')
  if(ids.length&&/^\/(github|search|bing|baidu|ddg)(?:\s|$)/i.test(text))throw Error('搜索命令不能发送图片，请移除附件或改为普通对话')
  if(ids.length&&capability.status!=='supported')throw Error(capability.status==='unknown'?'视觉能力未确认；请选择已确认的模型或移除附件':'当前模型不支持图片，请切换模型或移除附件')
  return {text:text||IMAGE_ONLY_PROMPT,refs:[...draft]}
}
export const privateImageTasks=[
  '仅从本地代码了解与用户文字需求有关的项目结构；不推断截图内容。',
  '仅从本地代码分析与用户文字需求有关的实现和验证建议；不推断截图内容。',
  '检查用户文字需求涉及的测试和兼容性；不推断截图内容。'
]
export function restoreFailedAttachments(draft,refs){
  // Preserve a newly edited draft. All original refs also remain in the sent
  // message so they can be recovered explicitly even when the draft is full.
  return draft.length?draft:[...refs]
}
