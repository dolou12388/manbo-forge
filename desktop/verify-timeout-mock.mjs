// Offline real SDK worker fixture. Accelerate the new wire clock and trip any obsolete 60-second clock.
import assert from 'node:assert/strict'
import {appendFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const nativeTimeout=AbortSignal.timeout.bind(AbortSignal)
AbortSignal.timeout=ms=>nativeTimeout(ms===120000?90:ms===60000?10:ms)
const mode=process.env.FORGE_TIMEOUT_MODE,model='fixture-timeout',token='Bearer synthetic-timeout-only'
let physical=0
globalThis.fetch=async(input,init)=>{
 const req=input instanceof Request&&!init?input:new Request(input,init)
 assert.equal(req.redirect,'error');assert.equal(req.headers.get('authorization'),token)
 const responses=mode==='responses'
 assert.equal(req.url,'https://api.manbo.cloud/v1/'+(responses?'responses':'chat/completions'))
 const body=await req.text(),p=JSON.parse(body);assert.equal(p.model,model);assert.equal(p.stream,true)
 const n=++physical,hash=createHash('sha256').update(body).digest('hex')
 appendFileSync(process.env.FORGE_TIMEOUT_EVIDENCE,JSON.stringify({n,hash})+'\n')
 const prior=!responses&&p.messages.some(m=>m.role==='tool')
 const wait=mode==='exhaust'||mode==='auxiliary'||mode==='cancel'||mode==='responses'&&n<=2||mode==='tool'&&prior&&n<=6
 if(wait)await new Promise((_,reject)=>{
  if(req.signal.aborted)reject(req.signal.reason)
  else req.signal.addEventListener('abort',()=>reject(req.signal.reason),{once:true})
 })
 if(responses){
  const res={id:'resp_fixture',model,created_at:1770000000,status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'TIMEOUT_OK'}]}],usage:{input_tokens:30,output_tokens:5,total_tokens:35}}
  return new Response('event: response.created\ndata: '+JSON.stringify({type:'response.created',response:{id:res.id}})+'\n\nevent: response.completed\ndata: '+JSON.stringify({type:'response.completed',response:res})+'\n\n',{headers:{'content-type':'text/event-stream'}})
 }
 const tool=mode==='tool'&&!prior
 const id='chatcmpl_timeout_'+n,choice=(delta,finish_reason)=>({id,model,object:'chat.completion.chunk',created:1770000000,choices:[{index:0,delta,finish_reason}]})
 const line=o=>'data: '+JSON.stringify(o)+'\n\n'
 const chunks=tool?[choice({role:'assistant',tool_calls:[{index:0,id:'call_fixture',type:'function',function:{name:'read_file',arguments:'{"path":"fixture.txt"}'}}]},null),choice({},'tool_calls')]:[choice({role:'assistant',content:'TIMEOUT_OK'},null),choice({},'stop')]
 const data=chunks.map(line).join('')+line({id,model,object:'chat.completion.chunk',created:1770000000,choices:[],usage:{prompt_tokens:30,completion_tokens:5,total_tokens:35}})+'data: [DONE]\n\n'
 return new Response(data,{headers:{'content-type':'text/event-stream'}})
}
