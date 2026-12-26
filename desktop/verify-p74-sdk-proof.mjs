// Standalone P74.1 protocol feasibility proof; no Forge implementation is substituted for by this test.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {OpenCode} from '@opencode/sdk'
const temp=path.resolve(process.env.TEMP||'')
assert.match(temp,/^D:[\\/]/i)
const directory=fs.mkdtempSync(path.join(temp,'p74-native-proof-')),model='isolated-p74',key='sdk-fixture-only',traces=[],since=Date.now()
const trace=(label,data={})=>traces.push({ms:Date.now()-since,label,...data})
let started=0,solved=0,summaryCalls=0,release,mode='user'
const noCostTask=new Promise(r=>release=r)
const text='P74_NATIVE_SECRET_LATEST',report='P74_NATIVE_SUMMARY_OK'
function stream(choice){const body=choice.map(x=>'data: '+JSON.stringify({id:'p74-proof',object:'chat.completion.chunk',created:0,model,choices:[{index:0,...x}]})+'\n\n').join('')+'data: [DONE]\n\n';return new Response(body,{headers:{'content-type':'text/event-stream'}})}
function say(content){return stream([{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}])}
const config={model:'manbo/'+model,agents:{build:{steps:4}},compaction:{auto:false},providers:{manbo:{name:'ManboAPI (isolated fixture)',package:'@ai-sdk/openai-compatible',settings:{baseURL:'https://p74.invalid/v1',apiKey:key},models:{[model]:{name:model,limit:{context:32000,input:24000,output:2000},capabilities:{tools:true}}}}}}
async function make(tools){return OpenCode.create({database:{path:':memory:'},config:{project:false,claude:false,directory,content:JSON.stringify(config)},models:{fetch:false},instructions:{claude:false},fs:{filewatcher:false,fff:false},
fetch:async(input,init)=>{const req=new Request(input,init);assert.equal(new URL(req.url).origin,'https://p74.invalid');const b=await req.json(),all=JSON.stringify(b.messages);assert.equal(b.model,model);const last=b.messages.at(-1);
 if(mode==='summary'){trace('summary-wire-tools',{names:(b.tools||[]).map(x=>x.function?.name)});assert.ok(all.includes('MANBO_BACKGROUND_EVENT_V1')&&all.includes(text)&&all.includes('P74_ORIGIN_ANSWER'));assert.ok(!b.tools?.some(x=>x.function.name==='delayed_probe'));summaryCalls++;return say(report)}
 if(JSON.stringify(last).includes('P74_BEGIN'))return stream([{delta:{role:'assistant',tool_calls:[{index:0,id:'call_test_1',type:'function',function:{name:'delayed_probe',arguments:'{}'}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}]);
 if(last.role==='tool'){assert.match(JSON.stringify(last),/running/);return say('P74_ORIGIN_ANSWER')}
 return say('P74_ORDINARY_RESPONSE')},
plugins:[{id:'p74-proof',async setup(ctx){await ctx.tool.transform(ed=>{for(const x of ed.list())ed.remove(x.id);if(tools)ed.add({name:'delayed_probe',description:'An independent in-memory, no-I/O, no-cost test timer.',options:{codemode:false},input:{type:'object',properties:{},additionalProperties:false},async execute(){started++;noCostTask.then(()=>{solved++});trace('task-start');return {content:JSON.stringify({taskId:'fixture-1',status:'running'})}}})})}}]})}
async function prompt(h,id,p){await h.sessions.prompt({sessionID:id,text:p});await h.sessions.wait({sessionID:id},{signal:AbortSignal.timeout(15000)});const s=await h.experimental.session.export({sessionID:id});assert.equal(s.messages.findLast(m=>m.type==='idle')?.outcome,'succeeded');return s}
let h
try{h=await make(true);const sid=(await h.sessions.create({title:'proof',location:{directory},model:{id:model,providerID:'manbo'}})).id;const a=await prompt(h,sid,'P74_BEGIN');assert.equal(started,1);assert.equal(solved,0);assert.match(JSON.stringify(a.messages),/P74_ORIGIN_ANSWER/);trace('origin-exported-native-writer-released');
await prompt(h,sid,'follow-up-one');const before=await prompt(h,sid,text);assert.equal(solved,0);trace('two-additional-turns-exported');const userCount=before.messages.filter(m=>m.type==='user').length;
await h.close();h=null;release();await noCostTask;assert.equal(solved,1);trace('delayed-result-committed');mode='summary';h=await make(false);const restored=await h.experimental.session.import({...before,location:{directory}});assert.equal(restored.id,sid);await h.sessions.synthetic({sessionID:sid,text:'MANBO_BACKGROUND_EVENT_V1\n'+JSON.stringify({eventId:'event1',taskId:'fixture-1',resultRef:'opaque'}),description:'isolated completed background task',resume:true});await h.sessions.wait({sessionID:sid},{signal:AbortSignal.timeout(15000)});const after=await h.experimental.session.export({sessionID:sid});assert.equal(after.messages.filter(m=>m.type==='user').length,userCount);assert.match(JSON.stringify(after.messages),new RegExp(report));assert.equal(summaryCalls,1);trace('synthetic-resume-with-latest-snapshot-one-summary-no-fake-user',{userCount});
fs.writeFileSync(path.join(directory,'proof.json'),JSON.stringify({started,solved,summaryCalls,traces},null,2));console.log('P74.1 NATIVE PROOF PASS '+directory+' '+JSON.stringify(traces))
}finally{await h?.close()}
