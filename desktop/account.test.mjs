import {expect,test} from 'bun:test'
import {session,billing,authorizeURL,pair,money,chatCatalog} from './account.mjs'

const valid={access_token:'mba_'+'A'.repeat(52),refresh_token:'B'.repeat(52),user_id:10,username:'demo',expires_in:1800}
const currency={quota_display_type:'CNY',quota_per_unit:500000,usd_exchange_rate:1}
test('device flow never puts secrets in verification URL, survives polling and backoff',async()=>{
  const delays=[],urls=[]
  let attempts=0
  const result=await pair({
    signal:new AbortController().signal,
    open:url=>urls.push(url),publish:d=>expect(d.code).toBe('ABCDE-23456'),
    sleep:ms=>delays.push(ms),
    send:async(url,options)=>{
      expect(options.redirect).toBe('error')
      if(url.endsWith('/device'))return Response.json({user_code:'ABCDE23456',device_code:'D'.repeat(52)})
      expect(JSON.parse(options.body).device).toBe('D'.repeat(52))
      if(++attempts===1)return Response.json({error:'authorization_pending'},{status:400})
      if(attempts===2)return Response.json({},{status:429})
      return Response.json(valid)
    }
  })
  expect(result.account.id).toBe(10)
  expect(urls).toEqual([authorizeURL])
  expect(delays).toEqual([5000,5000,10000])
})
test('cancelling leaves no polling request',async()=>{
  const controller=new AbortController()
  let count=0
  await expect(pair({signal:controller.signal,open:()=>controller.abort(),publish:()=>{},sleep:async()=>{},
    send:async()=>{count++;return Response.json({user_code:'ABCDE23456',device_code:'D'.repeat(52)})}})).rejects.toThrow()
  expect(count).toBe(1)
})
test('reject invalid desktop credentials',()=>{
  expect(()=>session({...valid,refresh_token:''})).toThrow()
  expect(()=>session({...valid,expires_in:-1})).toThrow()
})
test('use configured balance scale and never display unlimited keys as account balances',async()=>{
  expect(money(1,currency)).toBe('¥0.000002')
  const result=await billing('demo',null,async(url,opt)=>{
    if(url.endsWith('/status')){
      expect(opt.headers.Authorization).toBeUndefined()
      return Response.json({data:currency})
    }
    expect(opt.headers.Authorization).toBe('Bearer demo')
    if(url.endsWith('/token/'))return Response.json({data:{unlimited_quota:true,total_used:100000}})
    return Response.json({data:[{type:1},{type:2,model_name:'demo',quota:1000,content:'sensitive'}]})
  })
  expect(result.balance).toBe('不限额')
  expect(result.used).toBe('¥0.20')
  expect(result.items.length).toBe(1)
  expect(JSON.stringify(result)).not.toContain('sensitive')
})
test('account billing uses only the scoped API',async()=>{
  const result=await billing(valid.access_token,{},async(url,opt)=>{
    expect(url).toBe('https://api.manbo.cloud/api/agent/billing')
    expect(opt.headers.Authorization).toBe('Bearer '+valid.access_token)
    return Response.json({...currency,quota:750000,used_quota:250000,items:[]})
  })
  expect(result.balance).toBe('¥1.50')
  expect(result.used).toBe('¥0.50')
})

test('heatmap uses only returned consumption rows, bounded raw numbers and no log metadata',async()=>{
  const created_at=Math.floor(Date.now()/1000)-60
  const real={type:2,created_at,prompt_tokens:0,completion_tokens:25,quota:50000,model_name:'fixture',content:'PRIVATE_LOG_CONTENT',token_name:'SECRET_TOKEN_NAME'}
  const keyed=await billing('offline-key',null,async url=>{
    if(url.endsWith('/status'))return Response.json({data:currency})
    if(url.endsWith('/token/'))return Response.json({data:{total_available:100000,total_used:50000,unlimited_quota:false}})
    return Response.json({data:[{...real,type:1},...Array.from({length:31},()=>real),{...real,type:5}]})
  })
  expect([keyed.balance,keyed.used,keyed.items.length]).toEqual(['¥0.20','¥0.10',30])
  expect(keyed.usage.scope).toBe('key');expect(keyed.usage.rows).toHaveLength(30)
  expect(keyed.usage.rows[0]).toEqual({time:created_at*1000,input:0,output:25,quota:50000})
  expect(JSON.stringify(keyed)).not.toContain('PRIVATE_LOG_CONTENT');expect(JSON.stringify(keyed)).not.toContain('SECRET_TOKEN_NAME')
  const scoped=await billing(valid.access_token,{},async()=>Response.json({...currency,quota:250000,used_quota:250000,items:[{created_at,prompt_tokens:undefined,quota:undefined},{...real,type:1}]}))
  expect(scoped.balance).toBe('¥0.50');expect(scoped.usage.scope).toBe('account')
  expect(scoped.items).toHaveLength(1);expect(scoped.usage.rows[0]).toMatchObject({time:created_at*1000,input:null,output:null,quota:null})
  expect(scoped.items[0].input).toBeNull();expect(scoped.items[0].output).toBeNull()
})

test('transcription-only models never become selectable chat models',()=>{
 expect(chatCatalog(['whisper-1','gpt-4o-mini-transcribe','gpt-4o-transcribe','gpt-4o'].map(id=>({id})))).toMatchObject({models:['gpt-4o'],unsupported:3})
})
