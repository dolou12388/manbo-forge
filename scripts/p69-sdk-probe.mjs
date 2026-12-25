// Isolated real SDK 2.6.7 fixture; no network, credential or user data.
import {OpenCode} from '@opencode/sdk'
import assert from 'node:assert/strict'
import path from 'node:path'
import {mkdirSync} from 'node:fs'
import {base,manboChat} from '../src/manbo.ts'
import {guardUserImageTransport} from '../desktop/image-turn.ts'
const root=process.env.MANBO_P69_PROBE_ROOT
assert.ok(root&&/^D:[\\/]/i.test(root))
for(const name of ['TEMP','TMP','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME']){
 const relative=path.relative(root,process.env[name]||'')
 assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),name)
}
const directory=path.join(root,'workspace');mkdirSync(directory,{recursive:true})
const model='fixture-context',auth='offline-p69-key',header='x-manbo-fixture-request-kind'
let wires=[],kinds=[],toolCount=0,host,chat,memory='',stage='',round=0,highUsage=false,failSummary=false,decode=''
const summary='## Objective\n- Summary retained earlier OLD_FACT only.\n\n## Important Context\n- Earlier synthetic history.'
const syntheticRecent='P69_RECENT_EXACT'
const fakeOutput=(id,choices,usage)=>new Response(choices.map(choice=>'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1,model,choices:[{index:0,...choice}]})+'\n\n').join('')+'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1,model,choices:[],usage})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
async function wire(req){
 assert.equal(req.url,base+'/chat/completions');assert.equal(req.method,'POST');assert.equal(req.headers.get('authorization'),'Bearer '+auth)
 const kind=req.headers.get(header);assert.ok(['primary','compaction'].includes(kind),'trusted SDK http kind')
 const b=await req.json(),body=JSON.stringify(b),current=b.messages.filter(m=>m.role==='user').at(-1)
 assert.equal(b.model,model);assert.ok(b.stream)
 wires.push({stage,kind,bytes:Buffer.byteLength(body),tools:b.tools?.length||0,maxTokens:b.max_tokens||b.max_completion_tokens||null,old:body.includes('P69_OLD_EXACT'),recent:body.includes(syntheticRecent),summary:body.includes('Summary retained earlier'),memory:body.includes('P69_FRESH_MEMORY'),toolResult:body.includes('P69_SYNTHETIC_TOOL_RESULT'),retainedToolTrace:b.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('P69_SYNTHETIC_TOOL_RESULT')&&JSON.stringify(m.content).includes('read_file')&&JSON.stringify(m.content).includes('recent.txt')),priorToolPair:b.messages.some(m=>m.role==='assistant'&&m.tool_calls?.some(c=>c.id==='fixture-p69-seed-recent-call'))&&b.messages.some(m=>m.role==='tool'&&m.tool_call_id==='fixture-p69-seed-recent-call'&&JSON.stringify(m.content).includes('P69_SYNTHETIC_TOOL_RESULT')),userCount:b.messages.filter(m=>m.role==='user').length})
 if(kind==='compaction'){
   assert.ok(!b.tools?.length,'summary request has no tools');assert.ok(!body.includes('P69_FRESH_MEMORY'),'current transient memory is not summarized')
   if(failSummary)return new Response(JSON.stringify({error:{message:'synthetic throttled'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}})
 }
 const isTool=kind==='primary'&&['seed-recent','post-tool'].includes(stage)&&round++===0
 const output=kind==='compaction'?summary:'P69_REPLY_'+stage
 const usage={prompt_tokens:highUsage&&kind==='primary'?20500:Math.max(100,Math.floor(body.length/4)),completion_tokens:35,total_tokens:(highUsage&&kind==='primary'?20500:Math.max(100,Math.floor(body.length/4)))+35}
 const choices=isTool?[{delta:{role:'assistant',tool_calls:[{index:0,id:stage==='seed-recent'?'fixture-p69-seed-recent-call':'fixture-p69-post-call',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:stage==='seed-recent'?'recent.txt':'view.txt'})}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}]:[{delta:{role:'assistant',content:output},finish_reason:null},{delta:{},finish_reason:'stop'}]
 return fakeOutput('fixture-p69-'+wires.length,choices,usage)
}
function newChat(){
 const guard=guardUserImageTransport(wire)
 chat=manboChat(auth,model,guard,30)
}
async function open(auto=false){
 return OpenCode.create({database:{path:':memory:'},models:{fetch:false},instructions:{claude:false},fs:{filewatcher:false,fff:false},config:{project:false,claude:false,directory,content:JSON.stringify({model:'manbo/'+model,agents:{build:{steps:12}},compaction:{auto,background:false,keep:{tokens:1000},buffer:5000},providers:{manbo:{name:'ManboAPI',package:'@ai-sdk/openai-compatible',settings:{baseURL:base,apiKey:'runtime-only'},models:{[model]:{name:model,limit:{context:24000,output:2048},capabilities:{tools:true}}}}}})},fetch:(req,init)=>chat.fetch(req,init),plugins:[{id:'p69-probe',async setup(ctx){
   await ctx.tool.transform(editor=>{for(const t of editor.list())editor.remove(t.id);editor.add({name:'read_file',description:'Read synthetic local text only.',input:{type:'object',properties:{path:{type:'string'}},required:['path']},async execute(){toolCount++;return {content:'P69_SYNTHETIC_TOOL_RESULT'}}})})
   await ctx.session.hook('http.request',evt=>{kinds.push(evt.kind);evt.request.headers.set(header,evt.kind)})
   await ctx.session.hook('retry',evt=>{evt.decision={retry:false}})
   await ctx.session.hook('compaction',evt=>{evt.tools={};assert.equal(evt.model.id,model)})
   await ctx.session.hook('context',evt=>{if(memory){evt.messages.splice(Math.max(0,evt.messages.findLastIndex(m=>m.role==='user')),0,{role:'user',content:[{type:'text',text:memory}]})}})
 }}]})
}
const wait=()=>host.sessions.wait({sessionID:id},{signal:AbortSignal.timeout(30000)})
const exp=()=>host.experimental.session.export({sessionID:id})
const usage=async()=>{const u=await host.experimental.session.contextUsage({sessionID:id,includeText:false});return {window:u.window,estimatedTotal:u.estimatedTotal,promptSource:u.prompt.source,compactionCount:u.compactionCount}}
let id
async function prompt(name,text){
 stage=name;round=0;newChat()
 await host.sessions.prompt({sessionID:id,text});await wait()
 const snap=await exp()
 assert.equal(snap.messages.findLast(m=>m.type==='idle')?.outcome,'succeeded',name)
 return snap
}
function facts(s){return {id:s.info.id,count:s.messages.length,types:s.messages.map(m=>m.type==='compaction'?m.type+':'+m.status+':'+m.reason:m.type)}}
try{
 newChat();host=await open()
 id=(await host.sessions.create({location:{directory},title:'Fixture',metadata:{manboSession:'p69-local'},model:{id:model,providerID:'manbo'}})).id
 await prompt('seed-old','P69_OLD_EXACT '+('word-one word-two word-three repeated synthetic data. '.repeat(150)))
 await prompt('seed-mid','P69_MIDDLE_EXACT '+('dummy alpha beta gamma test. '.repeat(100)))
 memory='P69_FRESH_MEMORY only transient reference'
 const before=await prompt('seed-recent',syntheticRecent+' retain this short exchange verbatim')
 assert.ok(!JSON.stringify(before).includes('P69_FRESH_MEMORY'),'hook-only memory must not persist in native transfer')
 const beforeUsage=await usage()
 memory='';stage='manual';newChat()
 const n=wires.length
 const inbox=await host.sessions.compact({sessionID:id});await wait()
 const compacted=await exp(),afterUsage=await usage()
 console.log('MANUAL',JSON.stringify({inbox:inbox.type,requests:wires.slice(n),before:facts(before),after:facts(compacted),beforeUsage,afterUsage,record:compacted.messages.findLast(m=>m.type==='compaction')?.status,context:(await host.sessions.context({sessionID:id})).map(m=>m.type)}))
 assert.equal(compacted.info.id,id);assert.equal(compacted.messages.findLast(m=>m.type==='compaction')?.status,'completed');assert.equal(wires.length,n+1)
 assert.equal(wires.at(-1).kind,'compaction')
 assert.ok(JSON.stringify(compacted).includes('P69_OLD_EXACT'),'full original transfer history remains')
 const retainedNativeTool=before.messages.filter(m=>m.type==='assistant'&&JSON.stringify(m).includes('fixture-p69-seed-recent-call'))
 assert.ok(retainedNativeTool.length>0,'recent native assistant tool exchange existed before compaction')
 for(const row of retainedNativeTool)assert.deepEqual(compacted.messages.find(m=>m.id===row.id),row,'exact native tool record retained unmodified by SDK')
 await host.close();host=await open()
 assert.equal((await host.experimental.session.import({...compacted,location:{directory}})).id,id)
 memory='P69_FRESH_MEMORY current user reference again'
 const post=await prompt('post-tool','P69_POST_COMPACT_TOOL')
 const postWires=wires.filter(w=>w.stage==='post-tool')
 console.log('POST',JSON.stringify({wires:postWires,toolCount,usage:await usage(),facts:facts(post)}))
 assert.equal(toolCount,2);assert.equal(postWires.length,2);assert.ok(postWires.every(w=>w.summary&&w.recent&&!w.old&&w.memory))
 assert.ok(!JSON.stringify(post).includes('P69_FRESH_MEMORY'))
 assert.ok(postWires.every(w=>w.toolResult&&w.retainedToolTrace&&!w.priorToolPair),'SDK retains tool evidence in recent transcript but flattens historical wire roles')
 // Start fresh on pre-compaction original unmodified checkpoint; a high
 // measured input triggers native auto compaction in the next ordinary turn.
 await host.close();host=await open(false)
 await host.experimental.session.import({...before,location:{directory}})
 memory='';highUsage=true
 const high=await prompt('high-usage','P69_HIGH_MEASURED_USAGE')
 highUsage=false
 await host.close();host=await open(true);await host.experimental.session.import({...high,location:{directory}})
 memory='P69_FRESH_MEMORY during auto compaction';const auto=await prompt('auto','P69_AUTO_FOLLOW_UP')
 const autoWires=wires.filter(w=>w.stage==='auto')
 console.log('AUTO',JSON.stringify({wires:autoWires,record:auto.messages.findLast(m=>m.type==='compaction')?.status,usage:await usage()}))
 assert.equal(autoWires.filter(w=>w.kind==='compaction').length,1);assert.ok(autoWires.some(w=>w.kind==='primary'&&w.memory));assert.ok(!autoWires.some(w=>w.kind==='compaction'&&w.memory));assert.ok(!JSON.stringify(auto).includes('P69_FRESH_MEMORY'));memory=''
 assert.equal(auto.messages.findLast(m=>m.type==='compaction')?.status,'completed')
 // 429 tested independently; SDK must not retransmit the paid summary.
 await host.close();host=await open(false);await host.experimental.session.import({...before,location:{directory}})
 stage='manual-fail';failSummary=true;newChat()
 await host.sessions.compact({sessionID:id});await wait()
 const bad=await exp(),badWires=wires.filter(w=>w.stage===stage)
 assert.equal(badWires.length,1)
 assert.equal(bad.messages.findLast(m=>m.type==='compaction')?.status,'failed')
 console.log('FAIL',JSON.stringify({wires:badWires,record:bad.messages.findLast(m=>m.type==='compaction')?.status}))
 console.log('P69 SDK PROBE OK',JSON.stringify({wireKinds:kinds,wires:wires.length,toolCount}))
}finally{await host?.close()}
