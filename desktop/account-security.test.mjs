import {expect,test} from 'bun:test'
import {chatCatalog,pair,session,request} from './account.mjs'

const creds={access_token:'mba_'+'A'.repeat(52),refresh_token:'B'.repeat(52),user_id:10,username:'fixture',expires_in:1800}

test('empty model catalogue is distinct from unsupported rows and invalid response',()=>{
  const empty=chatCatalog([])
  expect(empty.models).toEqual([])
  expect(empty.message).toContain('分组未返回模型')
  const filters=chatCatalog([{id:'gpt-image-2'},{id:'embed-embedding'},{id:'invalid name'},{id:'__proto__'},null])
  expect(filters.received).toBe(5)
  expect(filters.unsupported).toBe(2)
  expect(filters.invalid).toBe(3)
  expect(filters.message).toContain('非对话 2 项')
  expect(()=>chatCatalog({models:[]})).toThrow('模型目录响应格式异常')
})
test('safe provider/effort aliases remain exact and deduplicate',()=>{
  const names=['deepseek-v4-flash','provider/chat[fast]','gpt-6.2(ultra)','中文模型+fast']
  expect(chatCatalog(names.concat(names).map(id=>({id}))).models).toEqual(names)
  expect(chatCatalog([{id:'bad\u202e.exe'},{id:'bad\nname'},{id:'constructor'}]).models).toEqual([])
})
test('validate response types and maximum access lifetime',()=>{
  for(const data of [null,{...creds,expires_in:1801},{...creds,username:' '},{...creds,refresh_token:42},{...creds,access_token:'mba_'+'A'.repeat(129)}]){
    expect(()=>session(data)).toThrow('授权响应无效')
  }
})
test('request uses Retry-After hints and does not expose raw response errors',async()=>{
  const error=await request('/api/agent/exchange',{body:{},send:async()=>Response.json({error:'private-token-fixture'},{status:429,headers:{'Retry-After':'60'}})}).catch(e=>e)
  expect(error.message).not.toContain('fixture')
  expect(error.status).toBe(429)
  expect(error.retryAfter).toBe(60)
})
test('cancelling wakes a real pending poll delay immediately',async()=>{
  const controller=new AbortController()
  let calls=0
  const before=Date.now()
  await expect(pair({signal:controller.signal,open:()=>setTimeout(()=>controller.abort(),15),publish:()=>{},
    send:async()=>{calls++;return Response.json({user_code:'ABCDE23456',device_code:'D'.repeat(52)})}})).rejects.toThrow()
  expect(Date.now()-before).toBeLessThan(1000)
  expect(calls).toBe(1)
})
test('in-flight exchange returning a credential remains available for caller revocation',async()=>{
  const controller=new AbortController()
  const result=await pair({signal:controller.signal,open:()=>{},publish:()=>{},sleep:async()=>{},
    send:async(url)=>{if(url.endsWith('/device'))return Response.json({user_code:'ABCDE23456',device_code:'D'.repeat(52)})
      controller.abort()
      return Response.json(creds)
    }})
  expect(result.account.refresh).toBe(creds.refresh_token)
  expect(controller.signal.aborted).toBe(true)
})
