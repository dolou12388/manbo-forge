// Test-only Bun preload. All HTTP traffic is replaced; there is no network fallback.
import assert from 'node:assert/strict'
import {appendFileSync} from 'node:fs'
const marker='EFFORT_FORCE_OVERFLOW', rejected=new Set()
globalThis.fetch=async(input,init)=>{
 const req=new Request(input,init),p=await req.json(),response=req.url.endsWith('/responses')
 assert(['https://api.manbo.cloud/v1/chat/completions','https://api.manbo.cloud/v1/responses'].includes(req.url))
 assert.equal(req.headers.get('authorization'),'Bearer fixture-wire-only')
 assert.equal(req.headers.get('x-manbo-local-request-kind'),null)
 assert.equal(req.redirect,'error'); assert.equal(p.model,'fixture-effort-wire')
 if(response){assert(!Object.hasOwn(p,'reasoning_effort'));if(p.reasoning)assert.deepEqual(Object.keys(p.reasoning),['effort'])}
 else assert(!Object.hasOwn(p,'reasoning'))
 const rows=response?p.input:p.messages, all=JSON.stringify(rows)
 const summary=all.includes('You MUST use this format for your response')&&all.includes('## Objective')
 const effort=response?p.reasoning?.effort:p.reasoning_effort
 const toolResult=rows.some(x=>x.role==='tool'||x.type==='function_call_output')
 const roleTool=!summary&&!toolResult&&all.includes('EFFORT_USE_APPROVED_TOOL')
 const overflow=!summary&&all.includes(marker)&&!rejected.has(marker)
 appendFileSync(process.env.FORGE_EFFORT_EVIDENCE,JSON.stringify({protocol:response?'responses':'chat',effort:effort??null,summary,overflow,roleTool})+'\n')
 if(overflow){rejected.add(marker);return Response.json({error:{type:'invalid_request_error',code:'context_length_exceeded',message:"This model's maximum context length is 64000 tokens. However, you requested 70000 tokens. Please reduce the length of the messages.",max_input_tokens:60000}},{status:400})}
 if(all.includes('EFFORT_REJECT_PARAMETER'))return Response.json({error:{type:'invalid_request_error',code:'unsupported_parameter',param:response?'reasoning.effort':'reasoning_effort'}},{status:400})
 const answer=summary?'## Objective\n- Fixture only.\n\n## Important Context\n- Do not replay old actions.':'EFFORT_OK', arg='{"path":"fixture.txt"}',call='call_effort'
 const key='fixture-effort-wire',usage={input_tokens:29,output_tokens:4,total_tokens:33}
 if(response){
  const item=roleTool?{type:'function_call',call_id:call,name:'read_file',arguments:arg,status:'completed'}:{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:answer}]}
  const res={id:'resp_fixture_effort',created_at:1770000000,model:key,status:'completed',output:[item],usage}
  const events=[{type:'response.created',response:{id:res.id,created_at:res.created_at}},...(!roleTool?[{type:'response.output_text.delta',output_index:0,content_index:0,delta:answer}]:[]),{type:'response.completed',response:res}]
  return new Response(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}})
 }
 const chunks=roleTool?[{delta:{role:'assistant'}},{delta:{tool_calls:[{index:0,id:call,type:'function',function:{name:'read_file',arguments:arg}}]}},{delta:{},finish_reason:'tool_calls'}]:[{delta:{role:'assistant',content:answer}},{delta:{},finish_reason:'stop'}]
 return new Response(chunks.map(c=>'data: '+JSON.stringify({id:'chatcmpl-effort',object:'chat.completion.chunk',created:1770000000,model:key,choices:[{index:0,...c}]})+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
}
