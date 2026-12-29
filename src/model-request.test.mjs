import {test,expect} from 'bun:test'
import {MODEL_REQUEST_TIMEOUT_MS,MODEL_TIMEOUT_RETRIES,INTERACTIVE_TURN_MS,STANDARD_TURN_MS,requestModel} from './model-request.mjs'
const url='https://api.manbo.cloud/v1/chat/completions'
const make=(signal)=>new Request(url,{method:'POST',body:'{"model":"fixture","stream":true}',headers:{authorization:'Bearer synthetic-only'},redirect:'error',signal})
const timeout=()=>new DOMException('timed out','TimeoutError')
function fakeTimers(){
  const clocks=[]
  return {clocks,timeoutSignal(ms){expect(ms).toBe(120000);const c=new AbortController();clocks.push(c);return c.signal}}
}
test('120 second attempts, five retries, extended interactive watchdog',()=>{
 expect(MODEL_REQUEST_TIMEOUT_MS).toBe(120000)
 expect(MODEL_TIMEOUT_RETRIES).toBe(5)
 expect(INTERACTIVE_TURN_MS).toBeGreaterThan((MODEL_TIMEOUT_RETRIES+1)*MODEL_REQUEST_TIMEOUT_MS)
 expect(STANDARD_TURN_MS).toBe(600000)
})
test('five timeout retries use fresh signals and identical validated payload; sixth send succeeds',async()=>{
 const clock=fakeTimers(),attempts=[],retries=[]
 const res=await requestModel(make(),async req=>{
   expect(req.url).toBe(url);expect(req.redirect).toBe('error')
   expect(req.headers.get('authorization')).toBe('Bearer synthetic-only')
   expect(await req.text()).toBe('{"model":"fixture","stream":true}')
   expect(req.signal.aborted).toBe(false)
   if(clock.clocks.length<6){clock.clocks.at(-1).abort(timeout());throw req.signal.reason}
   return new Response('completed')
 },{retry:true,timeoutSignal:clock.timeoutSignal,onAttempt:n=>attempts.push(n),onRetry:n=>retries.push(n)})
 expect(await res.text()).toBe('completed')
 expect(attempts).toEqual([0,1,2,3,4,5]);expect(retries).toEqual([1,2,3,4,5])
})
test('exhaustion stops at six sends; auxiliary path sends once',async()=>{
 for(const retry of [true,false]){
   const clock=fakeTimers();let sends=0
   await expect(requestModel(make(),async req=>{sends++;clock.clocks.at(-1).abort(timeout());throw req.signal.reason},{retry,timeoutSignal:clock.timeoutSignal})).rejects.toThrow('timed out')
   expect(sends).toBe(retry?6:1)
 }
})
test('parent cancellation, HTTP errors and non-timeout network failures never retry',async()=>{
 for(const mode of ['cancel','http','network','external-timeout']){
   const clock=fakeTimers(),stop=new AbortController();let sends=0
   const result=requestModel(make(),async req=>{
     sends++;if(mode==='http')return new Response('bad',{status:504})
     if(mode==='cancel'){clock.clocks.at(-1).abort(timeout());stop.abort(new Error('stopped'));throw req.signal.reason}
     if(mode==='external-timeout')throw timeout()
     throw new Error('offline')
   },{retry:true,stopSignal:stop.signal,timeoutSignal:clock.timeoutSignal})
   if(mode==='http')expect((await result).status).toBe(504)
   else await expect(result).rejects.toThrow()
   expect(sends).toBe(1)
 }
})
test('response headers received: partial stream failure is never replayed',async()=>{
 const clock=fakeTimers();let sends=0
 const response=await requestModel(make(),async req=>{
   sends++
   return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('partial'));req.signal.addEventListener('abort',()=>c.error(req.signal.reason),{once:true})}}))
 },{retry:true,timeoutSignal:clock.timeoutSignal})
 const reader=response.body.getReader()
 expect(new TextDecoder().decode((await reader.read()).value)).toBe('partial')
 clock.clocks[0].abort(timeout())
 await expect(reader.read()).rejects.toThrow('timed out')
 expect(sends).toBe(1)
})
