import {randomUUID} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {isPublicBrowserIP} from './browser-proxy.mjs'
import {money,request} from './account.mjs'

const path='/api/agent/'
const amount=n=>Number.isSafeInteger(n)&&n>0
const sources=new Map([['first_login','首次登录'],['streak','连续使用'],['qqbot_binding','QQbot 绑定']])
const requestId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const noWriteErrors=new Map([[400,new Set(['invalid_request'])],[401,new Set(['invalid_grant'])],[403,new Set(['consent_required','disabled','invalid_scope'])],[429,new Set(['rate_limited','too_many_requests'])]])
export const pendingReceipt=(db,owner)=>requestId.test(db.walletRequests?.[owner])?db.walletRequests[owner]:null
const code=/^[0-9a-f]{32}$/i
function price(n,bill){
  const c=bill?.usage?.currency
  return money(n,c?{quota_per_unit:c.unit,quota_display_type:'CUSTOM',custom_currency_exchange_rate:c.multiplier,custom_currency_symbol:c.symbol}:{})
}
function history(rows,bill,gifts=false){
  if(!Array.isArray(rows))return []
  return rows.slice(0,30).flatMap(row=>{
    if(!amount(row?.created_at)||row.created_at>Math.floor(Date.now()/1000)+300||!amount(row.quota))return []
    const label=gifts?sources.get(row.source):'兑换码'
    return label?[{time:row.created_at*1000,label,price:price(row.quota,bill)}]:[]
  })
}
function checkedWallet(data,id){
  if(data?.user_id!==id||typeof data.enable_redemption!=='boolean'||typeof data.allow_redeem!=='boolean')throw Error('账户信息已变化，请刷新账单')
  return data
}
export async function walletSummary(key,id,bill,send=fetch){
  const [w,g]=await Promise.allSettled(['wallet','gifts'].map(route=>request(path+route,{key,send})))
  const result={}
  if(w.status==='fulfilled'){
    const info=checkedWallet(w.value,id)
    result.enabled=info.enable_redemption
    result.allowed=info.allow_redeem
    result.shop=!!(result.enabled&&typeof info.topup_link==='string'&&info.topup_link.startsWith('https://'))
    result.receipts=history(info.recent,bill)
    if(Number.isSafeInteger(info.quota))bill.balance=price(info.quota,bill)
  }
  if(g.status==='fulfilled'){
    const x=g.value
    result.gifts=history(x.recent,bill,true)
    result.bySource=Array.from(sources,([source,label])=>({source,label,quota:x.totals?.[source]}))
      .filter(item=>amount(item.quota)).map(({source,label,quota})=>({source,label,price:price(quota,bill)}))
    if(amount(x.total))result.total=price(x.total,bill)
    if(amount(x.days)&&x.days<=366&&Number.isInteger(x.progress)&&x.progress>=0&&x.progress<=x.days&&amount(x.next_quota)){
      result.streak={days:x.days,progress:x.progress,today:x.today===true,next:price(x.next_quota,bill)}
    }
  }
  return result
}
export async function shopTarget(key,id,send=fetch,resolve=lookup){
  const w=checkedWallet(await request(path+'wallet',{key,send}),id)
  const raw=w.topup_link
  const denied=Error('商城地址暂不可用，请刷新账单')
  if(!w.enable_redemption||typeof raw!=='string'||raw.length>2048||!raw.startsWith('https://')||/[\\\s\x00-\x1f]/.test(raw))throw denied
  let timeout
  try{
    const u=new URL(raw)
    if(u.port||u.username||u.password||u.protocol!=='https:'||raw.split('/')[2].includes('@'))throw denied
    const host=u.hostname.replace(/^\[|\]$/g,'')
    if(!/[.:]/.test(host)||/(^|\.)(localhost|local|internal|lan|home\.arpa)\.?$/i.test(host))throw denied
    const ips=await Promise.race([resolve(host,{all:true}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(denied),2500)})])
    if(!ips.length||ips.some(({address})=>!isPublicBrowserIP(address)))throw denied
    return u.href
  }catch{throw denied}finally{clearTimeout(timeout)}
}

// A durable opaque ID is the only local write before submitting the code.
// A failed/ambiguous POST never triggers another POST with a code.
export async function transact({db,save,bill,confirm,send=fetch,valid},op,input){
  const id=db.account?.id,owner=db.profile,key=db.key
  if(!id||!key||!valid())throw Error('请先登录 ManboAPI 账号')
  const rows=db.walletRequests??={}
  let ref=rows[owner]
  if(op==='redeem'){
    if(ref)throw Error('请先核对上次兑换结果')
    if(!bill?.wallet?.enabled||!bill.wallet.allowed||typeof input!=='string'||!code.test(input))throw Error('请检查授权和兑换码')
    if(!await confirm(db.account.user))return
    if(!valid()||key!==db.key)throw Error('账户已变化，请重新确认')
    if(rows[owner])throw Error('请先核对上次兑换结果')
    ref=randomUUID()
    rows[owner]=ref
    if(!await save(true)){rows[owner]=null;throw Error('无法保存请求编号，未提交兑换')}
  }else if(op!=='receipt'||!requestId.test(ref))throw Error('没有待核对的兑换')
  if(!valid()||key!==db.key)throw Error('账户已变化，请刷新账单')
  const body={user_id:id,request_id:ref}
  if(op==='redeem')body.key=input
  let result
  try{
    result=await request(path+(op==='redeem'?'redeem':'redeem/receipt'),{key,body,send})
  }catch(e){
    // A status alone (including an HTML error from an intermediary) is not a receipt.
    if(op==='redeem'&&noWriteErrors.get(e.status)?.has(e.code)){
      rows[owner]=null
      return {state:'denied',text:e.status===429?'请求过于频繁，请稍后再试':'兑换未获授权，请刷新账单并核对登录状态'}
    }
  }
  if(!valid())return
  if(result?.request_id===ref&&result.user_id===id){
    if(result.state==='credited'&&amount(result.quota)&&amount(result.created_at)){
      rows[owner]=null
      return {state:'credited',text:'已到账 '+price(result.quota,bill),time:result.created_at*1000}
    }
    if(result.state==='rejected'){
      rows[owner]=null
      return {state:'rejected',text:'未能兑换，请核对兑换码或联系管理员'}
    }
  }
  return {state:'unknown',text:'兑换结果待核对，请勿重复提交'}
}
