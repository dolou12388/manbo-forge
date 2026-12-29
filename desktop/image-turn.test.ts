import {describe,expect,test} from 'bun:test'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
import {stripUserImageFiles,userImageFiles,guardUserImageTransport} from './image-turn'

describe('P68.1 current user image boundary',()=>{
  const [a,b]=syntheticPair().map((p:Buffer)=>({mime:'image/png',base64:p.toString('base64')}))
  test('only inline files in exact user order; no local path or original metadata',()=>{
    const files=userImageFiles([b,a])
    expect(files.map(f=>f.uri)).toEqual(['data:image/png;base64,'+b.base64,'data:image/png;base64,'+a.base64])
    expect(files.map(f=>f.name)).toEqual(['image-1.png','image-2.png'])
    expect(files.every(f=>f.source.type==='inline')).toBe(true)
  })
  test('text-only is unchanged and read-only assistant cannot receive a picture',()=>{
    expect(userImageFiles(undefined)).toEqual([])
    expect(userImageFiles([],true)).toEqual([])
    expect(()=>userImageFiles([a],true)).toThrow()
  })
  test('reject remote/local URL, wrong MIME, malformed encoding and wrong signature',()=>{
    for(const x of [
      {...a,base64:'file:///secret.png'},
      {...a,base64:'https://example.invalid/p.png'},
      {...a,base64:a.base64+'!'},
      {...a,mime:'image/svg+xml'},
      {...a,mime:'image/jpeg'},
      {...a,base64:Buffer.alloc(64).toString('base64')},
    ])expect(()=>userImageFiles([x])).toThrow()
  })
  test('reject count and total wire budget',()=>{
    expect(()=>userImageFiles(Array(9).fill(a))).toThrow()
    expect(()=>userImageFiles([{...a,base64:'A'.repeat(4*1024*1024+4)}])).toThrow()
    const data=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(3*1024*1024-8)]).toString('base64')
    expect(()=>userImageFiles(Array(4).fill({...a,base64:data}))).toThrow('budget')
  })
  test('native snapshot strips only user image files and is idempotent',()=>{
    const file={data:a.base64,mime:'image/png',source:{type:'inline'}}
    const user={type:'user',text:'reference',files:[file]}
    const agent={type:'assistant',content:[{type:'text',text:'answer'}]}
    const tool={type:'tool',content:'local result'}
    const snap={info:{id:'session'},messages:[user,agent,tool]} as any
    const clean=stripUserImageFiles(snap)
    expect(JSON.stringify(clean)).not.toContain(a.base64)
    expect(clean.messages[0].type).toBe('user')
    expect(clean.messages[1]).toBe(agent)
    expect(clean.messages[2]).toBe(tool)
    expect(snap.messages[0]).toBe(user)
    expect(stripUserImageFiles(clean)).toEqual(clean)
  })
})

describe('P68.1 retry guard',()=>{
  const req=(name:string)=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'fixture',messages:[{role:'user',content:name}]})})
  test('distinct tool continuation passes, duplicate never calls transport again',async()=>{
    let sent=0
    const send=guardUserImageTransport(async()=>{sent++;return new Response('fixture')})
    expect((await send(req('first'))).status).toBe(200)
    expect((await send(req('tool result'))).status).toBe(200)
    expect((await send(req('tool result'))).status).toBe(400)
    expect((await send(req('different after retry'))).status).toBe(400)
    expect(sent).toBe(2)
  })
  test('HTTP/network failure forbids subsequent requests even if messages change',async()=>{
    let sent=0
    const http=guardUserImageTransport(async()=>{sent++;return new Response('',{status:429})})
    expect((await http(req('first'))).status).toBe(429)
    expect((await http(req('second'))).status).toBe(400)
    const network=guardUserImageTransport(async()=>{sent++;throw Error('fixture timeout')})
    await expect(network(req('first'))).rejects.toThrow()
    expect((await network(req('second'))).status).toBe(400)
    expect(sent).toBe(2)
  })
})

test('P68.1 failed SSE reader fails closed even if messages change',async()=>{
  let sent=0
  const send=guardUserImageTransport(async()=>{
    sent++
    return new Response(new ReadableStream({start(c){c.error(Error('fixture broken stream'))}}),{headers:{'content-type':'text/event-stream'}})
  })
  const request=(text:string)=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'fixture',messages:[{role:'user',content:text}]})})
  const response=await send(request('image'))
  await expect(response.text()).rejects.toThrow()
  expect((await send(request('second'))).status).toBe(400)
  expect(sent).toBe(1)
})
test('P68.1 final wire body budget includes history and tool schema',async()=>{
  let sent=0
  const send=guardUserImageTransport(async()=>{sent++;return new Response('ok')})
  const request=(text:string)=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'fixture',messages:[{role:'user',content:text}],tools:[{description:'fixture'}]})})
  expect((await send(request('x'.repeat(12*1024*1024)))).status).toBe(400)
  expect((await send(request('small after rejection'))).status).toBe(400)
  expect(sent).toBe(0)
})

describe('P73 protocol-aware SSE completion',()=>{
 const req=(text:string)=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'fixture',messages:[{role:'user',content:text}]})})
 async function fromFragments(parts:string[],eof=false){
   let sent=0,cancelled=0
   const guard=guardUserImageTransport(async()=>{
     sent++
     if(sent>1)return new Response('next request')
     return new Response(new ReadableStream<Uint8Array>({
       start(c){for(const part of parts)c.enqueue(new TextEncoder().encode(part));if(eof)c.close()},
       cancel(){cancelled++}
     }),{headers:{'content-type':'text/event-stream'}})
   })
   const first=await guard(req('first')),reader=first.body!.getReader()
   for(const ignored of parts)expect((await reader.read()).done).toBe(false)
   if(eof)expect((await reader.read()).done).toBe(true)
   else await reader.cancel()
   return {guard,counts:()=>[sent,cancelled]}
 }
 test('fragmented CRLF [DONE] event and duplicate terminal allow only next distinct request',async()=>{
   const r=await fromFragments(['data: {"choices":[{"delta":{"content":"[DONE]"}}]}\n\n','data: [DO','NE]\r','\n','\r\n','data:[DONE]\n\n'])
   expect((await r.guard(req('next tool result'))).status).toBe(200)
   expect((await r.guard(req('next tool result'))).status).toBe(400)
   expect(r.counts()).toEqual([2,1])
 })
 test('a valid terminal does not permit repeating the same original request',async()=>{
   const r=await fromFragments(['data: [DONE]\n\n'])
   expect((await r.guard(req('first'))).status).toBe(400)
   expect(r.counts()).toEqual([1,1])
 })
 test('content, overflow, incomplete event, trailing data and EOF without terminator stay blocked',async()=>{
   for(const parts of [
     ['data: {"content":"data: [DONE]"}\n\n'],
     ['data: [DONE] suffix\n\n'],
     ['data: '+'x'.repeat(200)+'data: [DONE]\n\n'],
     ['data: [DONE]\r\n'],
     ['data: [DONE]\ndata: unrelated\n\n'],
     ['data: [DONE]\n\ndata: {"content":"not complete"}\n\n'],
     ['data: [DO']
   ]){
     const r=await fromFragments(parts)
     expect((await r.guard(req('new request'))).status).toBe(400)
     expect(r.counts()).toEqual([1,1])
   }
   const eof=await fromFragments(['data: {"choices":[]}\n\n'],true)
   expect((await eof.guard(req('new request'))).status).toBe(400)
   expect(eof.counts()).toEqual([1,0])
 },30000)
 test('SDK cancellation before delayed terminal drains same response before allowing a distinct request',async()=>{
   const enc=new TextEncoder();let sent=0
   const guard=guardUserImageTransport(async()=>{
     sent++
     if(sent>1)return new Response('next')
     return new Response(new ReadableStream<Uint8Array>({
       start(c){c.enqueue(enc.encode('data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n'));setTimeout(()=>c.enqueue(enc.encode('data:[DONE]\n\n')),30)}
     }),{headers:{'content-type':'text/event-stream'}})
   })
   const response=await guard(req('first')),r=response.body!.getReader();expect((await r.read()).done).toBe(false)
   const close=r.cancel(),next=guard(req('tool result'));await close
   expect((await next).status).toBe(200);expect(sent).toBe(2)
   expect((await guard(req('tool result'))).status).toBe(400)
 })
 test('SDK step abort does not cancel same-response tail, but explicit user stop does',async()=>{
   const enc=new TextEncoder(),sdk=new AbortController(),user=new AbortController()
   let sent=0,upstreamAborted=false
   const guard=guardUserImageTransport(async(request)=>{
     sent++
     if(sent>1)return new Response('next')
     request.signal.addEventListener('abort',()=>{upstreamAborted=true},{once:true})
     return new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(enc.encode('data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n'));setTimeout(()=>c.enqueue(enc.encode('data: [DONE]\n\n')),30)}}),{headers:{'content-type':'text/event-stream'}})
   },undefined,user.signal)
   const r=(await guard(new Request(req('first'),{signal:sdk.signal}))).body!.getReader();await r.read()
   sdk.abort();const pending=r.cancel()
   expect((await guard(req('tool result'))).status).toBe(200);await pending
   expect(upstreamAborted).toBe(false);expect(sent).toBe(2)
   user.abort();expect((await guard(req('after user stop'))).status).toBe(400);expect(sent).toBe(2)
   const user2=new AbortController(),sdk2=new AbortController()
   let attempts=0
   const interrupted=guardUserImageTransport(async()=>{
     attempts++
     return new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(enc.encode('data: partial\n\n'))}}),{headers:{'content-type':'text/event-stream'}})
   },undefined,user2.signal)
   const rr=(await interrupted(new Request(req('first'),{signal:sdk2.signal}))).body!.getReader();await rr.read()
   sdk2.abort();const at=Date.now(),close=rr.cancel()
   user2.abort();await close;expect(Date.now()-at).toBeLessThan(1000)
   expect((await interrupted(req('after stop'))).status).toBe(400);expect(attempts).toBe(1)
 })
})

test('only a broker-marked exact rejection may release one transport barrier; duplicate input and later errors remain stopped',async()=>{
 const request=(text:string)=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'fixture',messages:[{role:'user',content:text}]})})
 const marked=Response.json({error:{code:'context_length_exceeded'}},{status:400})
 const permitted=new WeakSet([marked])
 let sent=0
 const transport=guardUserImageTransport(async()=>{
  sent++
  return sent===1?marked:sent===2?new Response('summary'):Response.json({error:{code:'context_length_exceeded'}},{status:400})
 },undefined,undefined,response=>permitted.delete(response))
 expect((await transport(request('original'))).status).toBe(400)
 expect((await transport(request('summary'))).status).toBe(200)
 expect((await transport(request('resumed'))).status).toBe(400)
 expect((await transport(request('retry'))).status).toBe(400)
 expect(sent).toBe(3)
 let duplicates=0
 const first=Response.json({error:{code:'context_length_exceeded'}},{status:400})
 const set=new WeakSet([first])
 const isolated=guardUserImageTransport(async()=>{duplicates++;return first},undefined,undefined,response=>set.delete(response))
 await isolated(request('same'));expect((await isolated(request('same'))).status).toBe(400)
 expect(duplicates).toBe(1)
})
