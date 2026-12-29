// Test-only Bun preload. Replace fetch entirely; no permitted fallback to the network.
import assert from 'node:assert/strict'
import {appendFileSync} from 'node:fs'
const fixture='fixture-protocol-native',token='Bearer synthetic-protocol-only'
globalThis.fetch=async(input,init)=>{
 const req=input instanceof Request&&!init?input:new Request(input,init)
 assert.equal(req.url,'https://api.manbo.cloud/v1/responses');assert.equal(req.redirect,'error');assert.equal(req.headers.get('authorization'),token)
 const p=await req.json();assert.equal(p.store,false);assert.equal(p.model,fixture);assert.equal(p.stream,true);assert(Array.isArray(p.input))
 const prior=p.input.some(i=>i.type==='function_call_output'&&i.call_id==='call_read_01'&&JSON.stringify(i.output).includes('PROTOCOL_NATIVE_APPROVED_FILE'))
 const again=p.input.some(i=>i.role==='user'&&JSON.stringify(i.content).includes('PROTOCOL_NATIVE_FOLLOWUP'))
 const missing=JSON.stringify(p.input.at(-1)).includes('PROTOCOL_NATIVE_MISSING'),mixed=JSON.stringify(p.input.at(-1)).includes('PROTOCOL_NATIVE_ATTACHMENTS')
 if(!again&&prior&&!mixed&&!missing){const i=p.input.findIndex(s=>s.type==='function_call');assert(i>0);assert.equal(p.input[i-1]?.type,'reasoning');assert.equal(p.input[i-1]?.encrypted_content,'SYNTHETIC_OPAQUE_HERE')}
 if(again)assert(!JSON.stringify(p.input).includes('SYNTHETIC_OPAQUE_HERE'))
 if(mixed){assert(JSON.stringify(p.input).includes('data:image/png;base64,'));assert(JSON.stringify(p.input).includes('SYNTHETIC_DOC_EXTRACT'))}
 const text=missing?'':mixed?'PROTOCOL_NATIVE_ATTACHMENT_OK':again?'PROTOCOL_NATIVE_SECOND':prior?'PROTOCOL_NATIVE_FIRST':''
 const tools=(p.tools||[]).map(t=>t.name)
 if(!text){assert(tools.includes('read_file'));assert.deepEqual(p.include,['reasoning.encrypted_content'])}
 if(again)assert(p.input.some(i=>i.role==='assistant'&&JSON.stringify(i.content).includes('PROTOCOL_NATIVE_FIRST')))
 appendFileSync(process.env.FORGE_PROTO_EVIDENCE,JSON.stringify({route:req.url,tools:tools.length,hasFileResult:prior,followup:again,attachment:mixed,missing})+'\n')
 const item=text?{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text}]}:{type:'function_call',call_id:'call_read_01',name:'read_file',arguments:'{"path":"fixture.txt"}',status:'completed'}
 const res={id:'resp_synthetic',created_at:1770000000,model:fixture,status:'completed',output:text?[item]:[{id:'rs_fixture',type:'reasoning',summary:[{type:'summary_text',text:'synthetic public summary'}],...(!missing?{encrypted_content:'SYNTHETIC_OPAQUE_HERE'}:{})},item],usage:{input_tokens:270,output_tokens:12,total_tokens:282,input_tokens_details:{cached_tokens:80},output_tokens_details:{reasoning_tokens:0}}}
 const events=[{type:'response.created',response:{id:res.id,created_at:res.created_at}},...(text?[{type:'response.output_text.delta',output_index:0,content_index:0,delta:text}]:[]),{type:'response.completed',response:res}]
 return new Response(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}})
}
