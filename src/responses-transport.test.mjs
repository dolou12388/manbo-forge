import {expect,test} from 'bun:test'
import {toResponses,sendResponses} from './responses-transport.mjs'
import {parseContextRejection} from '../desktop/models/context-overflow.mjs'
import {catalogResponses,protocolStatus,requireProtocol,refreshProtocolFacts} from '../desktop/models/chat-protocol.mjs'
import {requestSessionTitle} from '../desktop/session-title.mjs'
const model='fixture-protocol-v1',url='https://api.manbo.cloud/v1/chat/completions'
const base={model,messages:[{role:'system',content:'fixture system'},{role:'user',content:'ordinary question'}]}
const request=(body={},options={})=>new Request(url,{method:'POST',redirect:'error',headers:{authorization:'Bearer synthetic-only','x-local-private':'never-forward'},body:JSON.stringify({...base,...body}),...options})
const f={type:'function',function:{name:'read_file',description:'Read one approved file',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']}}}
const msg=(text='hello')=>({type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text}]})
const final=(items=[msg()])=>({id:'resp_synthetic',model,status:'completed',created_at:12,output:items,usage:{input_tokens:100,output_tokens:20,total_tokens:120,input_tokens_details:{cached_tokens:60},output_tokens_details:{reasoning_tokens:3}}})
const ejson=(type,obj)=>'event: '+type+'\r\ndata: '+JSON.stringify({type,...obj})+'\r\n\r\n'
const complete=(items)=>ejson('response.completed',{response:final(items)})
function sse(s,split=0){const bytes=new TextEncoder().encode(s);return new Response(new ReadableStream({start(c){const n=split||bytes.length;for(let i=0;i<bytes.length;i+=n)c.enqueue(bytes.slice(i,i+n));c.close()}}),{headers:{'content-type':'text/event-stream'}})}
const chunks=s=>s.split('\n').filter(l=>l.startsWith('data: {')).map(l=>JSON.parse(l.slice(6)))
test('select Responses only for explicitly listed path, authorized roster and credential; old or switched profiles default Chat',()=>{
 const db={profile:'a',models:[model,'b'],key:'sk-fake'},row={model_name:model,supported_endpoint_types:['r']}
 expect(requireProtocol(db,model)).toBe('chat')
 expect(catalogResponses(row,{r:{method:'POST',path:'/v1/responses'}})).toBe(true)
 expect(catalogResponses(row,{r:{method:'POST',path:'https://example.org/v1/responses'}})).toBe(false)
 refreshProtocolFacts(db,db.models,[{model_name:model,responsesSupported:true},{model_name:'unlisted',responsesSupported:true}]);db.protocolPreferences={a:'responses'}
 expect(requireProtocol(db,model)).toBe('responses');expect(()=>requireProtocol(db,'b')).toThrow();expect(()=>requireProtocol(db,'unlisted')).toThrow()
 expect(protocolStatus({...db,account:{id:'fixture'}},model)).toContain('设备授权');expect(protocolStatus({...db,key:'mba_synthetic'},model)).toContain('设备授权')
 expect(requireProtocol({...db,profile:'new'},model)).toBe('chat')
 refreshProtocolFacts(db,db.models,[{model_name:model,responsesSupported:true},{model_name:model,responsesSupported:true}]);expect(()=>requireProtocol(db,model)).toThrow()
})
test('function history, resolved tool result, text, inline selected image, output ceiling and strict=false are mapped explicitly',()=>{
 const pixels='data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',body={...base,max_tokens:333,messages:[...base.messages,{role:'assistant',content:null,tool_calls:[{id:'call_1',type:'function',function:{name:'read_file',arguments:'{"path":"a"}'}}]},{role:'tool',tool_call_id:'call_1',content:'test-file'},{role:'user',content:[{type:'text',text:'image fixture'},{type:'image_url',image_url:{url:pixels}}]}],tools:[f],tool_choice:'auto'}
 const wire=toResponses(body,model)
 expect(wire).toMatchObject({model,store:false,max_output_tokens:333,tools:[{name:'read_file',strict:false}],tool_choice:'auto'})
 expect(wire.input.slice(2)).toMatchObject([{type:'function_call',call_id:'call_1'},{type:'function_call_output',call_id:'call_1',output:'test-file'},{role:'user',content:[{type:'input_text'},{type:'input_image',image_url:pixels}]}])
 for(const invalid of [{...body,previous_response_id:'x'},{...body,tools:[{type:'web_search'}]},{...body,messages:[{role:'user',content:[{type:'image_url',image_url:{url:'https://example.org/image.png'}}]}]}])expect(()=>toResponses(invalid,model)).toThrow()
})
test('final network boundary enforces exact route, stripped headers, no stored Responses nor fallback',async()=>{
 let calls=0
 const result=await sendResponses(request(),model,async(req)=>{calls++;expect(req.url).toBe('https://api.manbo.cloud/v1/responses');expect(req.method).toBe('POST');expect(req.redirect).toBe('error');expect(req.headers.get('x-local-private')).toBeNull();expect(req.headers.get('authorization')).toBe('Bearer synthetic-only');expect(await req.json()).toMatchObject({store:false,model});return Response.json(final())})
 expect((await result.json()).choices[0].message.content).toBe('hello');expect(calls).toBe(1)
 await expect(sendResponses(request({}, {headers:{authorization:'Bearer mba_fake'}}),model,()=>{throw Error('bad dispatch')})).rejects.toThrow()
 const denied=await sendResponses(request(),model,async()=>{calls++;return new Response('untrusted secret server error',{status:403})});expect(denied.status).toBe(403);expect(await denied.text()).not.toContain('secret');expect(calls).toBe(2)
})
test('byte-split multilingual streaming, normalized usage and only public supplied summary',async()=>{
 const output=[{type:'reasoning',summary:[{type:'summary_text',text:'public summary'}],encrypted_content:'do-not-reveal-private'},msg('你好')]
 const r=await sendResponses(request({stream:true}),model,async()=>sse(ejson('response.created',{response:{id:'resp_synthetic'}})+ejson('response.output_text.delta',{output_index:1,content_index:0,delta:'你'})+complete(output),2))
 const text=await r.text(),frames=chunks(text)
 expect(frames.flatMap(x=>x.choices.map(c=>c.delta.content||'')).join('')).toBe('你好');expect(text).toContain('public summary');expect(text).not.toContain('do-not-reveal')
 expect(frames.at(-1).usage).toMatchObject({prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:60}});expect(text.endsWith('data: [DONE]\n\n')).toBe(true)
})
test('only completed, advertised function items become SDK calls; interrupted/malformed streams do not finish normally',async()=>{
 const call={type:'function_call',name:'read_file',arguments:'{"path":"x"}',call_id:'call_x',status:'completed'}
 const r=await sendResponses(request({stream:true,tools:[f]}),model,()=>sse(ejson('response.function_call_arguments.delta',{delta:'unverified'})+complete([call])))
 const text=await r.text();expect(text).not.toContain('unverified');expect(chunks(text)[0].choices[0].delta.tool_calls).toMatchObject([{index:0,id:'call_x',function:{name:'read_file'}}])
 for(const v of [ejson('response.failed',{response:{status:'failed'}}),'data: [DONE]\n\n',ejson('response.output_text.delta',{output_index:0,content_index:0,delta:'other'})+complete(),complete([{...call,name:'unadvertised'}]),complete([call,call])]){
  const bad=await sendResponses(request({stream:true,tools:[f]}),model,()=>sse(v));await expect(bad.text()).rejects.toThrow()
 }
})
test('interleaved text/parts are emitted exactly once in terminal order; response identity and tool choices are enforced',async()=>{
 const terminal=final([{...msg(),content:[{type:'output_text',text:'first'},{type:'output_text',text:'second'}]}]),event=(index,delta)=>ejson('response.output_text.delta',{output_index:0,content_index:index,delta})
 const res=await sendResponses(request({stream:true}),model,()=>sse(event(1,'se')+event(0,'fi')+event(1,'cond')+ejson('response.completed',{response:terminal}),3))
 expect(chunks(await res.text()).flatMap(x=>x.choices.map(c=>c.delta.content||'')).join('')).toBe('firstsecond')
 const crossed=await sendResponses(request({stream:true}),model,()=>sse(ejson('response.created',{response:{id:'resp_foreign'}})+ejson('response.completed',{response:terminal})))
 await expect(crossed.text()).rejects.toThrow()
 const forbidden=await sendResponses(request({tools:[f],tool_choice:'none',stream:true}),model,()=>sse(complete([{type:'function_call',name:'read_file',arguments:'{}',call_id:'call_bad'}])))
 await expect(forbidden.text()).rejects.toThrow()
 let calls=0;await expect(sendResponses(request({stop:['unsupported']}),model,async()=>{calls++;return Response.json({})})).rejects.toThrow();expect(calls).toBe(0)
})
test('bounded opaque reasoning exists only for the same call/model, with genuine prior outputs',async()=>{
 const {continuationLedger}=await import('./responses-continuation.mjs'),l=continuationLedger(model)
 const c={id:'c1',type:'function',function:{name:'read_file',arguments:'{"path":"x"}'}}
 const opaque={id:'rs_local',type:'reasoning',summary:[],encrypted_content:'only-to-same-provider'}
 const call={type:'function_call',name:'read_file',arguments:c.function.arguments,call_id:'c1'}
 l.record([opaque,call],[c],model);expect(l.include([call,{type:'function_call_output',call_id:'c1',output:'x'}],model)).toEqual([opaque,call,{type:'function_call_output',call_id:'c1',output:'x'}])
 expect(()=>l.record([opaque,call],[c],model)).toThrow();expect(()=>l.include([call],'other-model')).toThrow();expect(()=>l.include([{...call,arguments:'{}'}],model)).toThrow()
 const retry=continuationLedger(model);expect(()=>retry.record([{...opaque,encrypted_content:null},call],[c],model)).toThrow()
 expect(()=>toResponses({...base,messages:[...base.messages,{role:'assistant',content:null,tool_calls:[c]},{role:'user',content:'new prompt'}]},model)).toThrow()
})
test('summary title follows explicitly selected Responses route and existing sanitization',async()=>{
 let n=0
 const title=await requestSessionTitle({protocol:'responses',model,key:'sk-test',text:'请整理网页结构',transport:async req=>{n++;expect(req.url).toBe('https://api.manbo.cloud/v1/responses');const b=await req.json();expect(b.store).toBe(false);expect(b.tools).toBeUndefined();expect(b.max_output_tokens).toBe(80);return Response.json(final([msg('{"title":"整理网页结构"}')]))}})
 expect(title).toBe('整理网页结构');expect(n).toBe(1)
})

test('Responses maps only an explicit finite pre-stream context rejection to the shared SDK discriminator',async()=>{
 let calls=0
 for(const stream of [true,false]){
  const res=await sendResponses(request({stream}),model,async req=>{
   calls++;expect(req.url).toBe('https://api.manbo.cloud/v1/responses')
   return Response.json({error:{code:'context_length_exceeded',type:'invalid_request_error',param:null,message:"This model's maximum context length is 131072 tokens. However, you requested 250000 tokens. Please reduce the length of the messages."}},{status:400})
  })
  expect(res.status).toBe(400)
  const body=await res.json();expect(body.error).toMatchObject({type:'invalid_request_error',code:'context_length_exceeded',max_context_tokens:131072})
  expect(body.error.message).not.toContain('250000')
  expect(parseContextRejection(res.status,body)).toEqual({kind:'context-length',maxInput:null,maxContext:131072})
 }
 expect(calls).toBe(2)
 const typed=await sendResponses(request({stream:true}),model,async()=>Response.json({error:{
  code:'context_window_exceeded',type:'invalid_request_error',message:'internal-only Bearer private-upstream-token https://hidden.invalid secret',max_input_tokens:64000
 }},{status:400,headers:{'X-Internal-Route':'never-share'}}))
 expect(typed.headers.has('X-Internal-Route')).toBe(false)
 const safe=await typed.json();expect(JSON.stringify(safe)).not.toMatch(/private-upstream-token|hidden\.invalid|secret/)
 expect(parseContextRejection(typed.status,safe)).toEqual({kind:'context-length',maxInput:64000,maxContext:null})
})

test('Responses context translation fails closed for other errors, partial results and unreliable bodies',async()=>{
 const code={code:'context_length_exceeded',type:'invalid_request_error',message:'untrusted provider detail'}
 const mixed=[
  Response.json({error:code,usage:{input_tokens:2}},{status:400}),
  Response.json({error:{...code,metadata:{usage:2}}},{status:400}),
  Response.json({error:{...code,partial:{text:'partial'}}},{status:400}),
  Response.json({error:{...code,code:'rate_limit_exceeded'}},{status:400}),
  Response.json({error:{...code,code:'input_too_long'}},{status:400}),
  Response.json({error:{...code,param:'max_tokens'}},{status:400}),
  Response.json({error:{...code,type:'server_error'}},{status:400}),
  Response.json({error:{message:code.message}},{status:400}),
  Response.json({error:code},{status:413}),
  Response.json({error:code},{status:500}),
  new Response(JSON.stringify({error:code}),{status:400,headers:{'content-type':'text/event-stream'}}),
  new Response('{broken',{status:400,headers:{'content-type':'application/json'}}),
  Response.json({error:{...code,message:'x'.repeat(66000)}},{status:400}),
  Response.json({error:code},{status:400,headers:{'content-length':'66000'}}),
 ]
 for(const fixture of mixed){
  let calls=0
  const res=await sendResponses(request({stream:true}),model,async()=>{calls++;return fixture})
  expect(calls).toBe(1);expect(res.status).toBe(fixture.status)
  const generic=await res.json()
  expect(generic).toEqual({error:{message:'ManboAPI Responses HTTP '+res.status}})
  expect(parseContextRejection(res.status,generic)).toBeNull()
 }
 // A 200/SSE error can indicate generated/charged output. Never synthesize
 // an HTTP rejection or recover silently from its failure.
 const failed=await sendResponses(request({stream:true}),model,()=>sse(ejson('response.failed',{response:{error:code,usage:{input_tokens:20}}})))
 expect(failed.status).toBe(200);await expect(failed.text()).rejects.toThrow()
})