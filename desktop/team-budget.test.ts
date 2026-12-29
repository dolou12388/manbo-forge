import {test,expect} from 'bun:test'
import {advancedWireBudget} from './team-budget'
const request=(text:string,extra:object={})=>new Request('https://api.manbo.cloud/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer synthetic-only'},body:JSON.stringify({model:'fixture',messages:[{role:'user',content:text}],stream:true,...extra})})
const sse=(usage?:object)=>new Response('data: '+JSON.stringify({choices:[],...(usage?{usage}:{})})+'\n\ndata: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}})
test('per request conservative reservation and output cap enforced before actual wire',async()=>{
 const ledger=advancedWireBudget(6000,2048,2)
 const first=await ledger.admit(request('hello',{max_tokens:5000}));expect(first).not.toBeNull()
 const body=await first!.request.json();expect(body.max_tokens).toBe(2048);expect(first!.request.headers.get('authorization')).toBe('Bearer synthetic-only')
 expect(ledger.view().reserved).toBeGreaterThan(2048);expect(ledger.view().unknownRequests).toBe(1)
 const res=ledger.observe(sse({prompt_tokens:100,completion_tokens:50}),first!);await res.text()
 expect(ledger.view().providerTokens).toBe(150);expect(ledger.view().unknownRequests).toBe(0)
 const second=await ledger.admit(request('world',{max_completion_tokens:500}));expect(second).not.toBeNull();const next=await second!.request.json();expect(next.max_completion_tokens).toBe(500);expect(next.max_tokens).toBeUndefined()
 expect(await ledger.admit(request('third'))).toBeNull();expect(ledger.view().requests).toBe(2);expect(ledger.view().exhausted).toBe(true)
})
test('oversized estimate blocked zero paid requests, unknown usage not fabricated',async()=>{
 const ledger=advancedWireBudget(3000,1024)
 expect(await ledger.admit(request('甲'.repeat(2000)))).toBeNull();expect(ledger.view().requests).toBe(0)
 const next=advancedWireBudget(5000,1024);const ticket=await next.admit(request('test'));expect(ticket).not.toBeNull();await next.observe(sse(),ticket!).text();expect(next.view().providerTokens).toBe(0);expect(next.view().unknownRequests).toBe(1)
})
test('explicit provider reported over reservation stops followups; no unused reservation credit or retries',async()=>{
 const ledger=advancedWireBudget(8000,1024)
 const ticket=await ledger.admit(request('hi'));await ledger.observe(sse({prompt_tokens:5000,completion_tokens:300}),ticket!).text()
 expect(ledger.view().providerTokens).toBe(5300);expect(ledger.view().exhausted).toBe(true);expect(await ledger.admit(request('again'))).toBeNull();expect(ledger.view().requests).toBe(1)
})
const tools=[{type:'function',function:{name:'read_file'}}]
test('background member spends last request on a report with no tools',async()=>{
 const ledger=advancedWireBudget(64000,4096,4,true)
 for(let i=0;i<4;i++){
  const t=await ledger.admit(request('assignment',{tools,tool_choice:'auto'}))
  const body=await t!.request.json()
  if(i<3)expect(body.tools).toEqual(tools)
  else{
   expect(body.tools).toBeUndefined()
   expect(body.tool_choice).toBeUndefined()
   expect(body.messages.at(-1).content).toContain('直接提交')
  }
 }
 expect(await ledger.admit(request('more'))).toBeNull()
 expect(ledger.view().requests).toBe(4)
})
test('a growing tool transcript can finish early without losing the assignment or exceeding budget',async()=>{
 const ledger=advancedWireBudget(64000,4096,4,true)
 const original='项目任务'
 await ledger.admit(request(original,{tools}))
 const t=await ledger.admit(request('',{tools,messages:[{role:'user',content:original},{role:'tool',tool_call_id:'a',content:'证据'.repeat(13000)}]}))
 const body=await t!.request.json()
 expect(body.tools).toBeUndefined()
 expect(body.messages[0].content).toBe(original)
 expect(body.messages[1].tool_call_id).toBe('a')
 expect(body.messages[1].content).toContain('已截断')
 expect(ledger.view().reserved).toBeLessThanOrEqual(64000)
 expect(ledger.view().requests).toBe(2)
 expect(await advancedWireBudget(64000,4096,4,true).admit(request('甲'.repeat(30000)))).toBeNull()
})

test('concurrent admissions cannot consume the same last slot',async()=>{
 const ledger=advancedWireBudget(64000,2048,1)
 const tickets=await Promise.all([ledger.admit(request('a')),ledger.admit(request('b'))])
 expect(tickets.filter(Boolean)).toHaveLength(1)
 expect(ledger.view().requests).toBe(1)
})
test('actual serialized body including the generated output cap fits the reservation',async()=>{
 const ledger=advancedWireBudget(6000,2048)
 const ticket=await ledger.admit(request('中文'))
 const text=await ticket!.request.text()
 expect(ticket!.reservation).toBeGreaterThanOrEqual(Buffer.byteLength(text)+512+JSON.parse(text).max_tokens)
})
test('last usage record without trailing newline stays visible',async()=>{
 const ledger=advancedWireBudget(6000,2048)
 const ticket=await ledger.admit(request('hello'))
 const raw='data: '+JSON.stringify({usage:{prompt_tokens:13,completion_tokens:2}})
 const response=new Response(raw,{headers:{'content-type':'text/event-stream'}})
 expect(await ledger.observe(response,ticket!).text()).toBe(raw)
 expect(ledger.view()).toMatchObject({unknownRequests:0,providerTokens:15})
})

test('a large event does not suppress a later receipt or double count duplicates',async()=>{
 const ledger=advancedWireBudget(6000,2048)
 const ticket=await ledger.admit(request('hello'))
 const line='data: '+JSON.stringify({usage:{prompt_tokens:42,completion_tokens:8}})
 const chunks=['data: '+ 'x'.repeat(1024*1024),'tail\r\n'+line.slice(0,12),line.slice(12)+'\r\n'+line+'\n']
 const stream=new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(new TextEncoder().encode(chunk));c.close()}})
 const response=new Response(stream,{headers:{'content-type':'text/event-stream'}})
 expect(await ledger.observe(response,ticket!).text()).toBe(chunks.join(''))
 expect(ledger.view()).toMatchObject({unknownRequests:0,providerTokens:50})
})
