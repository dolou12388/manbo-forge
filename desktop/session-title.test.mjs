import {test,expect} from 'bun:test'
import {titleInput,provisionalTitle,cleanGeneratedTitle,requestSessionTitle,TITLE_MAX_TOKENS,TITLE_REQUEST_LIMIT} from './session-title.mjs'
const completion=title=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title})}}]})
const params={key:'synthetic-test-key',model:'provider/demo-2(ultra)',text:'你帮我看看这个 Orca 开源项目怎么样',secrets:['synthetic-test-key']}
test('task title is descriptive and sanitized, no sidebar credentials or long payloads',()=>{
  expect(provisionalTitle(params.text)).toBe('Orca 项目调研')
  expect(provisionalTitle('请帮我优化这个登录页面')).not.toStartWith('请帮我')
  expect(provisionalTitle('API_KEY=synthetic-test-key',['synthetic-test-key'])).toBe('新任务')
  expect(titleInput('请看看 D:\\fixture\\secret\\file.ts 及 user@example.org')).not.toMatch(/secret|example.org/)
  expect(titleInput('你好 '+('x'.repeat(24000))).length).toBeLessThanOrEqual(TITLE_REQUEST_LIMIT)
  expect(titleInput('{"Cookie":"sid=secret"}')).toBe('')
  expect(titleInput('token=abc')).toBe('')
  for(const bad of ['新会话','untitled','\n测试标题','https://example.org','[S1] 标题','# 标题','abc@example.org','D:\\secret','x'.repeat(37),'synthetic-test-key'])
    expect(cleanGeneratedTitle(bad,['synthetic-test-key'])).toBe('')
})
test('title uses exactly one same ManboAPI model request, bounded JSON, no tools or history',async()=>{
  let calls=0
  const value=await requestSessionTitle({...params,transport:async(url,opt)=>{
    calls++;expect(url).toBe('https://api.manbo.cloud/v1/chat/completions')
    expect(opt.method).toBe('POST');expect(opt.redirect).toBe('error')
    expect(opt.headers.Authorization).toBe('Bearer '+params.key)
    const body=JSON.parse(opt.body)
    expect(body.model).toBe(params.model);expect(body.stream).toBe(false);expect(body.max_tokens).toBe(TITLE_MAX_TOKENS)
    expect(Object.keys(body)).toEqual(['model','stream','max_tokens','messages'])
    expect(body.messages.map(m=>m.role)).toEqual(['system','user'])
    expect(JSON.parse(body.messages[1].content)).toEqual({firstRequest:params.text})
    expect(JSON.stringify(body)).not.toContain(params.key)
    return completion('Orca 项目调研')
  }})
  expect(value).toBe('Orca 项目调研');expect(calls).toBe(1)
})
test('failed, ambiguous, malformed, tool-calling or oversized results do not retry or rename',async()=>{
  for(const res of [new Response('bad',{status:429}),new Response('bad',{status:403}),new Response('a'.repeat(20000)),
    Response.json({choices:[{finish_reason:'length',message:{content:'{"title":"完整标题"}'}}]}),
    Response.json({choices:[{finish_reason:'stop',message:{content:'标题不是 JSON'}}]}),
    Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"标题一"}',tool_calls:[{}]}}]}),
    Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"标题一","other":"标题二"}'}}]}),
    Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"标题一"}'}},{finish_reason:'stop',message:{content:'{"title":"标题二"}'}}]})]){
    let calls=0;expect(await requestSessionTitle({...params,transport:async()=>{calls++;return res}})).toBe('');expect(calls).toBe(1)
  }
})
test('no request for credentials or pre-cancelled task, late result after cancellation discarded',async()=>{
  let calls=0
  const transport=async()=>{calls++;return completion('仍未获授权')}
  expect(await requestSessionTitle({...params,text:'password=secret',transport})).toBe('')
  expect(await requestSessionTitle({...params,signal:AbortSignal.abort(),transport})).toBe('')
  expect(calls).toBe(0)
  const ac=new AbortController()
  let release
  const pending=requestSessionTitle({...params,signal:ac.signal,transport:async()=>{calls++;return new Promise(r=>release=r)}})
  ac.abort();release(completion('迟到标题'))
  expect(await pending).toBe('');expect(calls).toBe(1)
})
