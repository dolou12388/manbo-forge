import {usageInteger,usageLedger} from './usage-aggregate.mjs'
const origin='https://api.manbo.cloud'
export const authorizeURL='https://manbo.cloud/api/agent/authorize'
const errors={
  invalid_grant:'授权已失效，请重新登录',
  token_limit:'令牌数量已达上限，请在 ManboAPI 控制台管理令牌',
  authorization_pending:'等待浏览器确认',
  access_denied:'已取消授权',
  group_unavailable:'所选模型分组不可用或权限已变化，请重新授权并选择可用分组'
}
export async function request(path,{key,body,send=fetch,signal}={}){
  let res
  try{
    res=await send(origin+path,{
      method:body?'POST':'GET',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),
      headers:{Accept:'application/json',...(key?{Authorization:'Bearer '+key}:{}),...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    })
  }catch{signal?.throwIfAborted();throw Error('无法连接 ManboAPI，请检查网络后重试')}
  const response=await res.json().catch(()=>null)
  if(!res.ok || !response || response.success===false){
    const code=response?.error
    const message=path==='/api/agent/device' && (res.status===404||res.status===405||!response)
      ? '当前服务尚未开放桌面授权，请先使用 API Key'
      : errors[code] || (res.status===429?'请求过于频繁，请稍后重试':'ManboAPI 请求失败 · HTTP '+res.status)
    throw Object.assign(Error(message),{status:res.status,code,retryAfter:Number(res.headers.get('Retry-After'))||0})
  }
  return response
}
export function session(data){
  if(!data||typeof data.access_token!=='string'||typeof data.refresh_token!=='string'||!/^mba_[A-Za-z0-9]{40,128}$/.test(data.access_token)||!/^[A-Za-z0-9]{40,128}$/.test(data.refresh_token)
    ||!Number.isFinite(data.expires_in)||data.expires_in<=0||data.expires_in>1800||typeof data.username!=='string'||!data.username.trim()||!Number.isSafeInteger(data.user_id)||data.user_id<=0)
    throw Error('授权响应无效')
  return {key:data.access_token,account:{refresh:data.refresh_token,expires:Date.now()+data.expires_in*1000,user:data.username,id:data.user_id}}
}
// Count the reason for an empty chat catalogue rather than confusing model
// permissions or unsupported formats with failed account authorization.
// Permit common provider/effort variants, keep controls and unsafe names out.
export function chatCatalog(data){
  if(!Array.isArray(data))throw Error('模型目录响应格式异常，请刷新重试')
  const models=new Set()
  let unsupported=0,invalid=0
  for(const row of data){
    const id=row?.id
    if(typeof id!=='string'||id.length>255||!/^[-\p{L}\p{N}_.:/+@~()[\]]+$/u.test(id)||['__proto__','prototype','constructor'].includes(id)){
      invalid++;continue
    }
    if(/image|embedding|rerank|tts|whisper|(?:^|-)transcrib(?:e|er)(?:-|$)/i.test(id)){unsupported++;continue}
    models.add(id)
  }
  const message=models.size?'':!data.length?'当前令牌分组未返回模型，请检查网页令牌分组（如 Auto），再刷新模型目录':
    '服务返回 '+data.length+' 项模型，但均不可用于当前聊天客户端（非对话 '+unsupported+' 项，名称不兼容 '+invalid+' 项）'
  return {models:[...models],message,received:data.length,unsupported,invalid}
}
export function money(amount,settings){
  if(!Number.isFinite(amount))return '—'
  const unit=settings.quota_per_unit,type=settings.quota_display_type
  let value=amount/unit,symbol='$'
  if(type==='CNY'){value*=settings.usd_exchange_rate;symbol='¥'}
  if(type==='CUSTOM'){value*=settings.custom_currency_exchange_rate;symbol=settings.custom_currency_symbol||''}
  if(!(unit>0)||!Number.isFinite(value)||!['USD','CUSTOM','CNY'].includes(type))return amount.toLocaleString('zh-CN')+' 额度'
  return symbol+value.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6})
}
export async function billing(key,account,send=fetch){
  const get=path=>request(path,{key,send})
  let info,items,left,used,unlimited=false
  if(account){
    info=await get('/api/agent/billing')
    items=info.items;left=info.quota;used=info.used_quota
  }else{
    const [usage,logs,status]=await Promise.all([get('/api/usage/token/'),get('/api/log/token'),request('/api/status',{send})])
    info=status.data
    left=usage.data.total_available;used=usage.data.total_used;unlimited=usage.data.unlimited_quota
    items=logs.data?.filter(x=>x?.type===2)??[]
  }
  if(!Array.isArray(items)||!info||!Number.isFinite(used))throw Error('服务未返回有效账单')
  // Account billing is server-scoped to consume logs; key billing explicitly
  // filters type 2. Omit any explicitly non-consumption record. Raw log
  // content never enters this renderer-bound usage sample.
  const records=items.filter(row=>row&&typeof row==='object'&&(row.type===undefined||row.type===2)).slice(0,30)
  const usage=usageLedger(records,info,account?'account':'key')
  return {balance:unlimited?'不限额':money(left,info),used:money(used,info),usage,items:records.map((row,index)=>({
    time:usage?.rows[index]?.time??null,model:String(row.model_name||'—'),price:money(row.quota,info),
    input:usageInteger(row.prompt_tokens),output:usageInteger(row.completion_tokens)
  }))}
}
function wait(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return}
    const abort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
    signal.addEventListener('abort',abort,{once:true})
  })
}
export async function pair({open,publish,signal,send=fetch,sleep=wait}){
  signal.throwIfAborted()
  const info=await request('/api/agent/device',{body:{},send,signal})
  if(!/^[A-Z2-7]{10}$/.test(info.user_code)||typeof info.device_code!=='string'||!/^[A-Za-z0-9]{40,128}$/.test(info.device_code))throw Error('当前服务尚未开放桌面授权，请先使用 API Key')
  const lifetime=Number.isFinite(info.expires_in)?Math.min(600,Math.max(0,info.expires_in)):600
  const until=Date.now()+lifetime*1000
  signal.throwIfAborted()
  publish({code:info.user_code.slice(0,5)+'-'+info.user_code.slice(5),until})
  await open(authorizeURL)
  let delay=Number.isFinite(info.interval)?Math.min(30000,Math.max(5000,info.interval*1000)):5000
  while(Date.now()<until){
    await sleep(Math.min(delay,Math.max(0,until-Date.now())),signal)
    signal.throwIfAborted()
    if(Date.now()>=until)break
    try{
      // Do not abort an in-flight exchange: if issuance already succeeded,
      // return its credential so the caller can revoke it on cancellation.
      return session(await request('/api/agent/exchange',{body:{device:info.device_code},send}))
    }catch(e){
      signal.throwIfAborted()
      if(e.code==='authorization_pending')continue
      if(e.status===429||e.status>=500||!e.status){
        delay=Math.max(Math.min(delay+5000,30000),Math.min(120000,(e.retryAfter||0)*1000));continue
      }
      throw e
    }
  }
  throw Error('设备代码已过期，请重新授权')
}
