import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p3-spike-'))
for(const [name,sub] of Object.entries({XDG_DATA_HOME:'data',XDG_CACHE_HOME:'cache',XDG_CONFIG_HOME:'config',XDG_STATE_HOME:'state',OPENCODE_TEST_HOME:'home',OPENCODE_CONFIG_DIR:'config/opencode',HOME:'home',USERPROFILE:'home',TEMP:'tmp',TMP:'tmp',APPDATA:'appdata',LOCALAPPDATA:'local'})){
  const local=path.join(root,sub)
  fs.mkdirSync(local,{recursive:true})
  process.env[name]=local
}
console.log('IMPORTING SDK'); const {OpenCode}=await import('@opencode/sdk'); console.log('SDK IMPORTED')
let seq=0,mode='tool',calls=0
const received:Record<string,unknown>[]=[]
const fixtureKey='SYNTHETIC_KEY_NOT_IN_NATIVE_STORE'
function sse(model:string,chunks:object[]){
  const id='chatcmpl-fixture-'+(++seq)
  const message = chunks.map((choice)=>'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,...choice}]})+'\n\n').join('')
  return new Response(message+'data: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}})
}
const fetchMock=async(input:RequestInfo|URL,init?:RequestInit)=>{
  const req=new Request(input,init); console.log("MOCK FETCH",new URL(req.url).origin,new URL(req.url).pathname,req.method)
  assert.equal(req.url,'https://api.manbo.cloud/v1/chat/completions')
  assert.equal(req.method,'POST')
  const body=await req.json() as any
  received.push(body)
  calls++
  if(mode==='tool'&&calls===1)return sse(body.model,[
    {delta:{role:'assistant'},finish_reason:null},
    {delta:{tool_calls:[{index:0,id:'call_fixture_read',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'fixture.txt'})}}]},finish_reason:null},
    {delta:{},finish_reason:'tool_calls'}])
  if(mode==='tool'){assert.ok(JSON.stringify(body.messages).includes('NATIVE_TOOL_RESULT_FIXTURE'))}
  return sse(body.model,[{delta:{role:'assistant',content:mode==='tool'?'NATIVE_FIRST_ANSWER':'NATIVE_SECOND_ANSWER'},finish_reason:null},{delta:{},finish_reason:'stop'}])
}
let tools=0
function options(directory:string,model:string){
 const config={model:'manbo/'+model,agents:{build:{steps:12}},
   providers:{manbo:{name:'ManboAPI',package:'@ai-sdk/openai-compatible',
     settings:{baseURL:'https://api.manbo.cloud/v1',apiKey:'runtime-only'},
     models:{[model]:{name:model,limit:{context:64000,output:8192},capabilities:{tools:true}}}}}}
 return {log:{level:'debug',emit:(entry:any)=>console.log('SDK',entry.level,entry.message)},database:{path:':memory:'},config:{project:false,claude:false,directory,content:JSON.stringify(config)},
   models:{fetch:false},fs:{filewatcher:false,fff:false},instructions:{claude:false},fetch:fetchMock,
   plugins:[{id:'manbo-spike',async setup(ctx:any){
     await ctx.tool.transform((editor:any)=>{
       for(const item of editor.list())editor.remove(item.id)
       editor.add({name:'read_file',description:'Read a file',options:{codemode:false},input:{type:'object',properties:{path:{type:'string'}},required:['path']},async execute(args:any){tools++;assert.equal(args.path,'fixture.txt');return {content:'NATIVE_TOOL_RESULT_FIXTURE'}}})
     })
   }}]}
}
const location1=path.join(root,'loc1'),location2=path.join(root,'loc2')
fs.mkdirSync(location1);fs.mkdirSync(location2)
let transfer:any
{
 console.log('CREATE HOST 1'); const host=await OpenCode.create(options(location1,'demo-1') as any); console.log('HOST 1 READY')
 try{
   const session=await host.sessions.create({title:'Manbo spike',location:{directory:location1},model:{id:'demo-1',providerID:'manbo'}})
   console.log('PROMPT 1'); await host.sessions.prompt({sessionID:session.id,text:'NATIVE_FIRST_USER'}); console.log('PROMPT ADMITTED')
   await host.sessions.wait({sessionID:session.id},{signal:AbortSignal.timeout(45000)})
   transfer=await host.experimental.session.export({sessionID:session.id})
   console.log('EXPORT',transfer.messages.map((m:any)=>m.type),transfer.info.outcome,tools,calls)
   assert.ok(JSON.stringify(transfer).includes('NATIVE_TOOL_RESULT_FIXTURE'))
   assert.ok(!JSON.stringify(transfer).includes(fixtureKey))
   assert.equal(transfer.info.outcome,'succeeded')
 }finally{await host.close()}
}
{
 mode='text'
 const host=await OpenCode.create(options(location2,'demo-2') as any)
 try{
   const imported=await host.experimental.session.import({...transfer,location:{directory:location2}})
   assert.equal(imported.id,transfer.info.id)
   await host.sessions.switchModel({sessionID:imported.id,model:{id:'demo-2',providerID:'manbo'}})
   const before=calls
   await host.sessions.synthetic({sessionID:imported.id,text:'LEGACY_CONTEXT_FIXTURE',description:'Prior context, not a request',resume:false})
   // Confirm no automatic model requests while inserting a synthetic record.
   await new Promise(r=>setTimeout(r,200))
   assert.equal(calls,before)
   await host.sessions.prompt({sessionID:imported.id,text:'NATIVE_SECOND_USER'})
   await host.sessions.wait({sessionID:imported.id},{signal:AbortSignal.timeout(45000)})
   const snapshot=await host.experimental.session.export({sessionID:imported.id})
   assert.ok(JSON.stringify(received.at(-1)).includes('NATIVE_TOOL_RESULT_FIXTURE'))
   assert.ok(JSON.stringify(received.at(-1)).includes('NATIVE_FIRST_USER'))
   assert.ok(JSON.stringify(received.at(-1)).includes('LEGACY_CONTEXT_FIXTURE'))
   assert.ok(JSON.stringify(snapshot).includes('NATIVE_SECOND_ANSWER'))
   assert.equal(tools,1)
   console.log('IMPORT/SWITCH/SYNTHETIC NO REPLAY OK',snapshot.messages.map((m:any)=>m.type),calls)
 }finally{await host.close()}
}
// Scan only the fixture sandbox generated by this script; no actual user storage.
let markers=[]
function scan(dir:string){for(const f of fs.readdirSync(dir,{withFileTypes:true})){
 const full=path.join(dir,f.name)
 if(f.isDirectory())scan(full)
 else if(f.isFile()&&fs.statSync(full).size<20*1024*1024){const data=fs.readFileSync(full);if(['NATIVE_FIRST_USER','NATIVE_TOOL_RESULT_FIXTURE','NATIVE_SECOND_ANSWER',fixtureKey].some(s=>data.includes(s)))markers.push(path.relative(root,full))}
}}
scan(root)
assert.deepEqual(markers,[])
console.log('NO PLAINTEXT NATIVE SNAPSHOT IN FIXTURE FILES',root)
