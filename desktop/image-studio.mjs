// P73: main-process only. No arbitrary hosts, clients, paths, redirects or retries.
import {createHash} from 'node:crypto'
import {inspectImage} from './attachments/image-format.mjs'
import {chromiumStudioPng} from './attachments/codec.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import {privateResearchText} from './research-sources.mjs'

const base='https://api.manbo.cloud',gen='/v1/images/generations',edit='/v1/images/edits'
const max=6*1024*1024,sha=b=>createHash('sha256').update(b).digest('hex')
const fail=(m,studioCode)=>{const e=Error(m);if(studioCode)e.studioCode=studioCode;throw e}
const cancelled=s=>{if(s?.aborted)fail('本地等待已取消；若请求已提交，费用可能已产生，不会自动重试','wait-stopped')}
const rec=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const safeModel=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/+-]{0,126}$/.test(x)
// Exact, versioned service contract (Manbo Image Studio app.py generate/edit).
// Never infer an editing protocol from a substring or a general chat/vision flag.
const officialImageStudioModel='gpt-image-2'
async function jsonBounded(r,n,signal,stats){
  if(stats){stats.status=Number.isSafeInteger(r?.status)?r.status:0;stats.media=/^application\/json(?:\s*;|$)/i.test(r?.headers?.get('content-type')||'')?'json':r?.headers?.get('content-type')?'other':'missing'}
  cancelled(signal)
  if(!r?.ok)fail('ManboAPI 未完成请求 · HTTP '+Number(r?.status||0)+'；不会自动重试','http-status')
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')||'')||!r.body)fail('ManboAPI 响应不是预期的 JSON，无法确认图像结果','response-media')
  if(Number(r.headers.get('content-length'))>n)fail('ManboAPI 响应超出安全上限','response-limit')
  const rd=r.body.getReader(),chunks=[];let size=0
  try{for(;;){cancelled(signal);const {done,value}=await rd.read();if(done)break;if(stats)stats.bodyBytes=size+value.byteLength;if((size+=value.byteLength)>n){await rd.cancel();fail('ManboAPI 响应超出安全上限','response-limit')}chunks.push(value)}}
  catch(e){if(e.studioCode)throw e;cancelled(signal);fail('ManboAPI 回传连接中断，未接收完整响应；不会自动重试','response-incomplete')}
  finally{rd.releaseLock()}
  cancelled(signal)
  try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{fail('ManboAPI 返回了无效或不完整的 JSON','response-json')}
}
export function imageModels(rows,pricing,device,header,permittedHeader=''){
  if(!Array.isArray(rows)||rows.length>20000||pricing?.success!==true||!Array.isArray(pricing.data)||pricing.data.length>20000)return []
  const ints=new Set(rows.map(x=>x?.id).filter(safeModel)),deviceTokens=new Set(String(header||'').slice(0,180).split(',').map(s=>s.trim()))
  const deviceModels=new Set(String(permittedHeader||'').slice(0,2048).split(',').map(s=>s.trim()).filter(safeModel))
  const counts=new Map();for(const r of pricing.data)if(safeModel(r?.model_name))counts.set(r.model_name,(counts.get(r.model_name)||0)+1)
  const output=[]
  for(const row of pricing.data){
    const id=row?.model_name
    if(!ints.has(id)||(device&&!deviceModels.has(id))||counts.get(id)!==1||!Array.isArray(row.supported_endpoint_types)||row.supported_endpoint_types.length>32)continue
    const paths=new Set(row.supported_endpoint_types.map(t=>typeof t==='string'&&Object.hasOwn(pricing.supported_endpoint||{},t)?pricing.supported_endpoint[t]:null).filter(e=>e?.method==='POST').map(e=>e.path))
    const generate=paths.has(gen)&&(!device||deviceTokens.has('images.generate'))
    const editOK=(paths.has(edit)||(id===officialImageStudioModel&&paths.has(gen)))&&(!device||deviceTokens.has('images.edit'))
    if(generate||editOK)output.push({id,generate,edit:editOK})
  }
  return output.sort((a,b)=>a.id.localeCompare(b.id))
}
export async function getImageModels({key,device,signal,send=fetch}){
  if(typeof key!=='string'||!key||device!==key.startsWith('mba_'))fail('图像模型授权状态已变化')
  const sig=AbortSignal.any([signal,AbortSignal.timeout(10000)])
  const read=(url,headers)=>send(base+url,{method:'GET',headers:{Accept:'application/json',...headers},signal:sig,redirect:'error',credentials:'omit',cache:'no-store'})
  const [catalog,prices]=await Promise.all([read('/v1/models',{Authorization:'Bearer '+key}),read('/api/pricing',{})])
  const [authorized,pricing]=await Promise.all([jsonBounded(catalog,2*1024*1024,sig),jsonBounded(prices,2*1024*1024,sig)])
  if(device&&!catalog.headers.get('x-manbo-forge-image-scopes'))throw Object.assign(Error('此设备授权尚未开放图像操作。可使用具有图片模型权限的 API Key；未发起付费请求'),{code:'IMAGE_DEVICE_SCOPE_REQUIRED'})
  return imageModels(authorized?.data,pricing,device,catalog.headers.get('x-manbo-forge-image-scopes'),catalog.headers.get('x-manbo-forge-image-models'))
}
export function imagePlan(args,{models,refs,secrets=[],preferred=''}){
  if(!rec(args)||Object.keys(args).some(k=>!['operation','model','prompt','reference'].includes(k))||
     !['generate','edit'].includes(args.operation)||typeof args.prompt!=='string'||!args.prompt.trim()||args.prompt.length>3000||
     /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(args.prompt)||privateResearchText(args.prompt,secrets))fail('图像请求无效或提示词包含凭证；未向图像模型发送')
  if(preferred&&args.model&&preferred!==args.model)fail('所请求模型与已指定的生图模型不同；请修改常规设置，未发起付费请求')
  const selected=preferred||args.model,op=args.operation,choices=models.filter(x=>x[op]),model=selected?choices.find(x=>x.id===selected):choices[0]
  if(selected&&!model)fail('指定的生图模型当前不可用或不支持此操作；未改用其他模型，未发起付费请求')
  if(!model)fail('当前凭证没有可验证的'+(op==='edit'?'图像编辑':'图像生成')+'模型，未发起付费请求')
  const reference=op==='edit'&&refs.find(x=>x.label===args.reference)
  if(op==='edit'&&!reference||op==='generate'&&args.reference!==undefined)fail('编辑仅接受本轮已附图片或本会话可信图像版本；不读取任意路径和网址')
  return Object.freeze({op,model:model.id,prompt:args.prompt.trim(),reference:reference||null})
}
// Exactly the gateway's recognized object-data / array-data contract.
// The relay recognizes b64_json and url, including split entries; the
// official Manbo image client prefers inline bytes. We never follow URLs,
// even when supplied beside a valid image, and never search nested fields.
function responseMetadata(out,stats){
  const data=out?.data
  const items=Array.isArray(data)?data:rec(data)?[data]:[]
  stats.shape=Array.isArray(data)?'array':rec(data)?'object':data===null?'null':data===undefined?'missing':'other'
  stats.entries=items.length
  const bounded=items.slice(0,8).filter(rec)
  stats.inlineFields=bounded.filter(x=>Object.hasOwn(x,'b64_json')).length
  stats.inlineValues=bounded.filter(x=>typeof x.b64_json==='string'&&x.b64_json.length>0).length
  stats.maxInlineChars=Math.max(0,...bounded.map(x=>typeof x.b64_json==='string'?x.b64_json.length:0))
  stats.urlFields=bounded.filter(x=>Object.hasOwn(x,'url')).length
  return items
}
function diagnostics(stats){
  // Fixed labels/enums + nonnegative numeric facts only. No upstream URL,
  // prompt, arbitrary metadata value or response body can enter a receipt.
  const num=x=>Number.isSafeInteger(x)&&x>=0?x:0
  return '（HTTP '+num(stats.status)+' '+(['json','other','missing'].includes(stats.media)?stats.media:'missing')+'；'+num(stats.bodyBytes)+' B；data='+(['array','object','null','missing','other'].includes(stats.shape)?stats.shape:'unknown')+'/'+num(stats.entries)+'；内嵌字段 '+num(stats.inlineFields)+'，非空 '+num(stats.inlineValues)+'，最长 '+num(stats.maxInlineChars)+'；网址字段 '+num(stats.urlFields)+(stats.imageFormat?'；格式 '+stats.imageFormat:'')+'）'
}
function inlineImage(out,stats){
  const items=responseMetadata(out,stats)
  if(!items.length||items.length>8||items.some(x=>!rec(x)))fail('图像服务响应并非支持的单图对象或条目列表，不重试','response-image-contract')
  let value=null
  for(const entry of items){
    if(!Object.hasOwn(entry,'b64_json')||entry.b64_json===null||entry.b64_json==='')continue
    const field=entry.b64_json
    if(typeof field!=='string'||field.length%4)fail('图像结果不是有效的标准 base64','response-base64')
    if(field.length>4*Math.ceil(max/3))fail('图像内嵌值超出安全上限','response-limit')
    if(value!==null&&value!==field)fail('图像服务返回多份不同的内嵌图像；无法确认单张成果，不重试','response-image-contract')
    value=field
  }
  if(value===null){
    if(items.some(x=>typeof x.url==='string'&&x.url.length>0))fail('图像服务仅提供临时网址；当前没有经过验证的安全图片交付通道，未访问外部网址，不重试','response-url-only')
    fail('图像服务没有返回可用的单张内嵌图片，不重试','response-image-contract')
  }
  const bytes=Buffer.from(value,'base64')
  if(!bytes.length||bytes.length>max||bytes.toString('base64')!==value)fail('图像结果不是有效的标准 base64','response-base64')
  return bytes
}
function actualImageMime(bytes){
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png'
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg'
  if(bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP')return 'image/webp'
  return ''
}
const pngResult=async(bytes,stats,signal,decodePng)=>{
  const mime=actualImageMime(bytes)
  stats.imageFormat=mime==='image/png'?'PNG':mime==='image/jpeg'?'JPEG':mime==='image/webp'?'WebP':'unrecognized'
  if(!mime)fail('收到图像响应但实际字节不是支持的静态 PNG、JPEG 或 WebP','response-png')
  let info
  try{info=inspectImage(bytes,mime);if(mime==='image/png')await validatePngStream(info)}
  catch(e){fail('收到图像响应但格式或像素校验未通过：'+String(e.message||'格式或像素数据无效').slice(0,100),mime==='image/png'?'response-png':'response-image-invalid')}
  if(mime==='image/png'&&info.orientation===1)return info
  cancelled(signal)
  let normalized
  try{
    const converted=await decodePng(info,mime,{maxBytes:max,signal})
    if(converted?.mime!=='image/png'||typeof converted.data!=='string'||converted.data.length>4*Math.ceil(max/3)||converted.data.length%4)throw Error()
    const png=Buffer.from(converted.data,'base64')
    if(!png.length||png.length>max||png.toString('base64')!==converted.data)throw Error()
    normalized=inspectImage(png,'image/png')
    const width=info.orientation>=5?info.height:info.width,height=info.orientation>=5?info.width:info.height
    if(normalized.width!==width||normalized.height!==height||normalized.orientation!==1||converted.width!==width||converted.height!==height)throw Error()
    await validatePngStream(normalized)
  }catch{cancelled(signal);fail('收到兼容格式图片，但隔离 PNG 转换未能在原尺寸和安全容量内完成','response-image-normalize')}
  return normalized
}
export async function requestImage(plan,{key,reference,signal,send=fetch,decodePng=chromiumStudioPng}){
  cancelled(signal)
  const sig=AbortSignal.any([signal,AbortSignal.timeout(240000)]),headers={Authorization:'Bearer '+key,Accept:'application/json'}
  const fields={model:plan.model,prompt:plan.prompt,size:'1024x1024',quality:'medium',output_format:'png',response_format:'b64_json'}
  let body,url
  if(plan.op==='generate'){
    headers['Content-Type']='application/json';body=JSON.stringify({...fields,n:1});url=gen
  }else if(plan.op==='edit'&&reference?.bytes instanceof Uint8Array&&reference.bytes.length<=max&&reference.bytes.length>0&&['image/png','image/jpeg'].includes(reference.mime)){
    const info=inspectImage(reference.bytes,reference.mime);if(reference.mime==='image/png')await validatePngStream(info)
    body=new FormData();for(const [k,v] of Object.entries(fields))body.append(k,v)
    body.append('image[]',new Blob([info.clean],{type:reference.mime}),reference.mime==='image/png'?'reference.png':'reference.jpg');url=edit
  }else fail('参考图不可用，未提交编辑')
  cancelled(sig)
  // Never follow image URLs returned by the API. Exactly one billed request.
  const stats={}
  try{
    const out=await jsonBounded(await send(base+url,{method:'POST',headers,body,signal:sig,redirect:'error',credentials:'omit'}),4*Math.ceil(max/3)+65536,sig,stats)
    const bytes=inlineImage(out,stats),parsed=await pngResult(bytes,stats,sig,decodePng)
    cancelled(sig)
    return {bytes:parsed.clean,mime:'image/png',width:parsed.width,height:parsed.height,sha256:sha(parsed.clean)}
  }catch(e){
    if(e?.studioCode&&e.studioCode!=='wait-stopped')fail(e.message+' '+diagnostics(stats),e.studioCode)
    if(signal?.aborted)cancelled(signal)
    if(sig.aborted)fail('等待图像响应超时；可能已计费，不会自动重试 '+diagnostics(stats),'response-timeout')
    fail('图像请求未完成；可能已计费，不会自动重试 '+diagnostics(stats),'transport-unknown')
  }
}
