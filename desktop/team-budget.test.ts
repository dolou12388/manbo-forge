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
