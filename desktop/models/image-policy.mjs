import {catalogResponses} from './chat-protocol.mjs'
import {readModelLimits} from './context-policy.mjs'
// Capability information comes only from the currently authorized model list
// and ManboAPI's public exact-ID model catalog. No name heuristics or paid probes.
const catalogURL='https://api.manbo.cloud/api/pricing'
const MAX_CATALOG_BYTES=2*1024*1024
export const IMAGE_ONLY_PROMPT='[仅图片，默认请求] 请描述本轮图片中的内容。'
const unknown=()=>({status:'unknown',source:'unknown'})
function merge(map,id,status){
  const previous=map.get(id)
  map.set(id,previous&&previous!==status?'unknown':status)
}
function explicitFacts(data,allowed){
  const result=new Map(),ids=new Set(allowed)
  for(const row of Array.isArray(data)?data:[]){
    if(!ids.has(row?.id))continue
    const sets=[row.input_modalities,row?.architecture?.input_modalities,row?.capabilities?.input].filter(x=>Array.isArray(x)&&x.length&&x.length<=16&&x.every(k=>typeof k==='string'&&k.length<40))
    for(const items of sets){const values=items.map(k=>k.trim().toLowerCase());merge(result,row.id,values.includes('image')?'supported':'unsupported')}
  }
  return result
}
export function catalogImageCapabilities(data,allowed){
  return [...explicitFacts(data,allowed)].filter(([,status])=>status!=='unknown').map(([model,status])=>({model,status}))
}
// Platform catalog tags are advertised capability, not a claim that a paid
// model call correctly recognized an image. Absence of a tag is NOT negative.
export function publicCatalogFacts(rows,allowed){
  const result=new Map(),ids=new Set(allowed)
  for(const row of Array.isArray(rows)?rows:[]){
    const model=row?.model_name
    if(!ids.has(model))continue
    const exact=explicitFacts([{...row,id:model}],[model])
    if(exact.has(model)){merge(result,model,exact.get(model));continue}
    if(typeof row.tags!=='string'||row.tags.length>512)continue
    const tags=new Set(row.tags.split(/[,，;；|]/).map(x=>x.trim().toLowerCase()))
    const pos=['多模态','视觉','图像输入','图片输入','vision','multimodal','image input'].some(tag=>tags.has(tag))
    const neg=['仅文本','纯文本','只支持文本','text-only'].some(tag=>tags.has(tag))
    if(pos||neg)merge(result,model,pos&&neg?'unknown':pos?'supported':'unsupported')
  }
  return result
}
export async function fetchPublicImageCatalog({send=fetch,signal}={}){
  try{
    const timeout=AbortSignal.timeout(4000)
    const r=await send(catalogURL,{method:'GET',redirect:'error',credentials:'omit',headers:{Accept:'application/json'},signal:signal?AbortSignal.any([timeout,signal]):timeout})
    if(!r.ok||!r.body||Number(r.headers.get('content-length'))>MAX_CATALOG_BYTES)return []
    const reader=r.body.getReader(),chunks=[]
    let length=0
    try{
      for(;;){
        const part=await reader.read()
        if(part.done)break
        length+=part.value.byteLength
        if(length>MAX_CATALOG_BYTES){await reader.cancel();return []}
        chunks.push(part.value)
      }
    }finally{reader.releaseLock()}
    const p=JSON.parse(Buffer.concat(chunks,length).toString('utf8'))
    if(p?.success!==true||!Array.isArray(p.data)||p.data.length>20000)return []
    // Do not persist price, description, owner accounts, links or any arbitrary field.
    return p.data.filter(x=>typeof x?.model_name==='string'&&x.model_name.length<=255).map(x=>({
      model_name:x.model_name,tags:typeof x.tags==='string'&&x.tags.length<=512?x.tags:undefined,
      input_modalities:x.input_modalities,architecture:{input_modalities:x.architecture?.input_modalities},capabilities:{input:x.capabilities?.input},contextLimits:readModelLimits(x),responsesSupported:catalogResponses(x,p.supported_endpoint)
    }))
  }catch{return []}
}
export function capabilityScope(db){return JSON.stringify([db.profile,db.account?.user?.group||db.account?.group||null])}
function commitFacts(db,explicit,allowed,publicRows){
  const advertised=publicCatalogFacts(publicRows,allowed),rows=[]
  for(const id of new Set(allowed)){
    if(explicit.has(id))rows.push({model:id,status:explicit.get(id),source:'gateway'})
    else if(advertised.has(id))rows.push({model:id,status:advertised.get(id),source:'catalog'})
  }
  db.modelImageFacts={scope:capabilityScope(db),rows,checkedAt:Date.now()}
  delete db.manualImageFacts // obsolete hand-entered overrides must not affect routing
}
export function refreshCapabilities(db,data,allowed,publicRows=[]){
  commitFacts(db,explicitFacts(data,allowed),allowed,publicRows)
}
export function refreshPublicCapabilities(db,publicRows){
  if(!db.key||!Array.isArray(db.models)||!publicRows.length)return false
  const explicit=new Map()
  if(db.modelImageFacts?.scope===capabilityScope(db))for(const row of db.modelImageFacts.rows||[]){
    if(db.models.includes(row.model)&&(!row.source||row.source==='gateway')&&['supported','unsupported','unknown'].includes(row.status))explicit.set(row.model,row.status)
  }
  commitFacts(db,explicit,db.models,publicRows)
  return true
}
export function getCapability(db,model){
  if(db.key&&db.models?.includes(model)&&db.modelImageFacts?.scope===capabilityScope(db)){
    const fact=db.modelImageFacts.rows?.find(x=>x.model===model)
    if(fact&&['supported','unsupported'].includes(fact.status)&&(!fact.source||['gateway','catalog'].includes(fact.source)))return {status:fact.status,source:fact.source||'gateway'}
  }
  return unknown()
}
// Keep stale legacy callers fail-closed; a renderer can no longer assert vision.
export function setManualCapability(){throw Error('模型能力由 ManboAPI 自动判断，无需手动设置')}

export function turnInput(kind,value,draft,capability){
  const obj=value&&typeof value==='object'&&!Array.isArray(value)?value:null
  const rawText=kind==='send'&&!obj?value:obj?.text
  if(typeof rawText!=='string'||rawText.length>24000)throw Error('消息格式无效或超过 24000 字符')
  if(obj&&Object.keys(obj).some(k=>!({send:['text','attachmentIds'],autoSend:['text','attachmentIds','limit','mode','model','peerCollaboration',...(obj.mode==='graph'?['budget']:[])],teamSend:['text','attachmentIds','tasks']}[kind]||[]).includes(k)))throw Error('消息中包含不支持的字段')
  const ids=obj&&Object.hasOwn(obj,'attachmentIds')?obj.attachmentIds:[]
  if(!Array.isArray(ids)||ids.length>8||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))||new Set(ids).size!==ids.length)throw Error('图片列表无效')
  if(draft.length!==ids.length||ids.some((id,i)=>id!==draft[i]?.id))throw Error('附件草稿已变化，请确认当前图片后再发送')
  const text=rawText.trim()
  if(!ids.length&&!text)throw Error('请输入文字或添加图片')
  if(ids.length&&/^\/(github|search|bing|baidu|ddg)(?:\s|$)/i.test(text))throw Error('搜索命令不能发送图片，请移除附件或改为普通对话')
  if(ids.length&&capability.status==='unsupported')throw Error('当前模型不支持图片，请切换模型或移除附件')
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
