// P73: main-process only. No arbitrary hosts, clients, paths, redirects or retries.
import {createHash} from 'node:crypto'
import {inspectImage} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import {privateResearchText} from './research-sources.mjs'

const base='https://api.manbo.cloud',gen='/v1/images/generations',edit='/v1/images/edits'
const max=6*1024*1024,sha=b=>createHash('sha256').update(b).digest('hex')
const fail=m=>{throw Error(m)}
const cancelled=s=>{if(s?.aborted)fail('已取消；若请求已提交，费用可能已产生，不会自动重试')}
const rec=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const safeModel=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/+-]{0,126}$/.test(x)
// Exact, versioned service contract (Manbo Image Studio app.py generate/edit).
// Never infer an editing protocol from a substring or a general chat/vision flag.
const officialImageStudioModel='gpt-image-2'
async function jsonBounded(r,n,signal){
  cancelled(signal)
  if(!r?.ok)fail('ManboAPI 未完成请求 · HTTP '+Number(r?.status||0)+'；不会自动重试')
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')||'')||!r.body||Number(r.headers.get('content-length'))>n)fail('ManboAPI 响应类型或长度无效')
  const rd=r.body.getReader(),chunks=[];let size=0
  try{for(;;){cancelled(signal);const {done,value}=await rd.read();if(done)break;if((size+=value.byteLength)>n){await rd.cancel();fail('ManboAPI 响应超出安全上限')}chunks.push(value)}}
  finally{rd.releaseLock()}
  cancelled(signal)
  try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{fail('ManboAPI 返回了无效 JSON')}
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
export async function requestImage(plan,{key,reference,signal,send=fetch}){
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
  // Never follow image URLs returned by the API. A single request may already have incurred fees.
  let out
  try{out=await jsonBounded(await send(base+url,{method:'POST',headers,body,signal:sig,redirect:'error',credentials:'omit'}),4*Math.ceil(max/3)+65536,sig)}
  catch(e){cancelled(sig);if(e.message?.startsWith('ManboAPI'))throw e;fail('图像请求未完成；可能已计费，不会自动重试')}
  const encoded=out?.data?.[0]?.b64_json
  if(!Array.isArray(out?.data)||out.data.length!==1||typeof encoded!=='string'||!encoded.length||encoded.length>4*Math.ceil(max/3)||encoded.length%4||out.data[0].url)fail('图像服务未返回约定的单张内嵌 PNG；不下载外部网址，不重试')
  const bytes=Buffer.from(encoded,'base64')
  if(bytes.length>max||bytes.toString('base64')!==encoded)fail('图像结果不是有效的 base64')
  const parsed=inspectImage(bytes,'image/png');await validatePngStream(parsed);cancelled(sig)
  return {bytes:parsed.clean,mime:'image/png',width:parsed.width,height:parsed.height,sha256:sha(parsed.clean)}
}
