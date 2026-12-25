// Invoke with an isolated HOME/XDG/APPDATA and a fresh temp directory; never reads credentials.
import {OpenCode} from '@opencode/sdk'
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,statSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {syntheticPair} from './p681-fixture-image.mjs'
import {base,manboChat} from '../src/manbo.ts'
import {userImageFiles,stripUserImageFiles,guardUserImageTransport} from '../desktop/image-turn.ts'
const fixtureRoot=process.env.MANBO_P681_PROBE_ROOT
assert.ok(fixtureRoot,'An isolated probe root is mandatory')
for(const name of ['TEMP','TMP','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME']){
 const relative=path.relative(fixtureRoot,process.env[name]||'')
 assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'All local paths must stay in isolated probe root')
}
const directory=mkdtempSync(path.join(tmpdir(),'manbo-sdk-p68-'))
const model='fixture-vision', pair=syntheticPair(), uris=pair.map(x=>'data:image/png;base64,'+x.toString('base64'))
let turn=0,round=0,seen=[],toolCount=0
const wire=async req=>{
  assert.equal(req.url,base+'/chat/completions');assert.equal(req.method,'POST')
  const b=await req.json(), counts=[]
  for(const m of b.messages)for(const p of Array.isArray(m.content)?m.content:[]){
    if(p.type==='image_url'){assert.equal(m.role,'user'); const i=uris.indexOf(p.image_url.url);assert.ok(i!==-1,'pixel hash/order match');counts.push(i)}
  }
  seen.push(counts)
  if(turn===4)return new Response(JSON.stringify({error:{message:'fixture throttled'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}})
  const first=turn===0&&round++===0
  const choices=first?[{delta:{role:'assistant',tool_calls:[{index:0,id:'fixture-call',type:'function',function:{name:'read_file',arguments:'{}'}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}]:[{delta:{role:'assistant',content:'Acknowledged.'},finish_reason:null},{delta:{},finish_reason:'stop'}]
  return new Response(choices.map(choice=>'data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model,choices:[{index:0,...choice}]})+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
}
let guardTurn=-1, guard, attempts=0
const chat=manboChat('offline-fixture-key',model,async req=>{
 if(guardTurn!==turn){guardTurn=turn;guard=guardUserImageTransport(wire)}
 if(turn===4)attempts++
 return guard(req)
},12)
const options={database:{path:':memory:'},models:{fetch:false},instructions:{claude:false},fs:{filewatcher:false,fff:false},config:{project:false,claude:false,directory,content:JSON.stringify({model:'manbo/'+model,agents:{build:{steps:5}},providers:{manbo:{name:'ManboAPI',package:'@ai-sdk/openai-compatible',settings:{baseURL:base,apiKey:'runtime-only'},models:{[model]:{name:model,limit:{context:64000,output:8192},capabilities:{tools:true,input:['text','image'],output:['text']}}}}}})},fetch:chat.fetch,plugins:[{id:'p681-probe',async setup(ctx){await ctx.tool.transform(editor=>{for(const t of editor.list())editor.remove(t.id);editor.add({name:'read_file',description:'Read synthetic text only',input:{type:'object',properties:{}},async execute(){toolCount++;return {content:'local fixture result'}}})})}}]}
let host=await OpenCode.create(options)
const assertNoBytes=(value,label)=>{
 const text=JSON.stringify(value)
 for(const p of pair)assert.ok(!text.includes(p.toString('base64')),label)
 assert.ok(!text.includes('data:image/'),label)
}
const makeFiles=order=>userImageFiles(order.map(i=>({mime:'image/png',base64:pair[i].toString('base64')})))
async function prompt(sid,order){
 await host.sessions.prompt({sessionID:sid,text:'Inspect the current request.',...(order.length?{files:makeFiles(order)}:{})})
 await host.sessions.wait({sessionID:sid},{signal:AbortSignal.timeout(45000)})
 return await host.experimental.session.export({sessionID:sid})
}
try{
 const s=await host.sessions.create({location:{directory},title:'Fixture',metadata:{manboSession:'fixture-local'},model:{id:model,providerID:'manbo'}})
 let raw=await prompt(s.id,[1,0])
 assert.deepEqual(seen,[[1,0],[1,0]])
 assert.equal(toolCount,1)
 assert.ok(raw.messages.some(m=>m.type==='user'&&m.files?.length===2),'SDK actually stored native files')
 const clean=stripUserImageFiles(raw)
 assertNoBytes(clean,'sanitized snapshot must not contain image bytes')
 assert.equal(clean.info.id,s.id)
 assert.equal(clean.messages.length,raw.messages.length)
 assert.deepEqual(clean.messages.filter(m=>m.type!=='user'),raw.messages.filter(m=>m.type!=='user'),'retain non-user messages')
 raw=undefined
 // Mirror the application's dedicated image worker retirement and native
 // transfer import in a new process/host. No raw SDK database persists.
 await host.close()
 host=await OpenCode.create(options)
 const restored=await host.experimental.session.import({...clean,location:{directory}})
 assert.equal(restored.id,s.id)
 turn=1
 const next=await prompt(s.id,[])
 assert.deepEqual(seen,[[1,0],[1,0],[]])
 assertNoBytes(next,'normal text follow-up must remain image-free')
 await host.close()
 host=await OpenCode.create(options)
 const reopened=await host.experimental.session.import({...next,location:{directory}})
 assert.equal(reopened.id,s.id)
 turn=2
 const reopen=await prompt(s.id,[])
 assert.deepEqual(seen,[[1,0],[1,0],[],[]])
 assertNoBytes(reopen,'reopened text follow-up must remain image-free')
 turn=3
 const explicit=await prompt(s.id,[0,1])
 assert.deepEqual(seen,[[1,0],[1,0],[],[],[0,1]],'only explicitly selected images follow new order')
 assertNoBytes(stripUserImageFiles(explicit),'explicit resend still sanitizes snapshot')
 assert.throws(()=>userImageFiles([{mime:'image/png',base64:pair[0].toString('base64')}],true))
 assert.throws(()=>userImageFiles([{mime:'image/png',base64:'file:///fixture.png'}]))
 assert.throws(()=>userImageFiles(Array(9).fill({mime:'image/png',base64:pair[0].toString('base64')})))
 // Real SDK retry behavior tested through the guard, not through a mock guard caller.
 await host.close()
 host=await OpenCode.create(options)
 await host.experimental.session.import({...stripUserImageFiles(explicit),location:{directory}})
 turn=4
 const failed=await prompt(s.id,[1])
 assert.deepEqual(seen,[[1,0],[1,0],[],[],[0,1],[1]],'failure must not repeat on the simulated billable wire')
 assert.ok(attempts>=1)
 assert.ok(failed.messages.findLast(m=>m.type==='idle')?.outcome!=='succeeded','image request failure must not appear successful')
 console.log('Fixture HTTP 429: SDK attempts',attempts,'underlying model requests 1')
 // Scan only explicitly isolated workspace/profile directories, never actual profiles or credentials.
 const stack=[fixtureRoot]
 let fileCount=0
 while(stack.length){
   for(const e of readdirSync(stack.pop(),{withFileTypes:true})){
     const f=path.join(e.parentPath??e.path,e.name)
     if(e.isDirectory())stack.push(f)
     else if(e.isFile()){
       fileCount++
       const bytes=readFileSync(f)
       for(const p of pair){
         assert.equal(bytes.includes(p),false,'unexpected raw image on disk')
         assert.equal(bytes.includes(Buffer.from(p.toString('base64'))),false,'unexpected encoded image on disk')
       }
     }
   }
 }
 console.log('PASS: request image indices',JSON.stringify(seen),'tool calls',toolCount,'isolated workspace/profile files scanned',fileCount)
 console.log('PASS: exact inline bytes + role, tool continuation, snapshot stripping, reopen, explicit reattachment, boundaries; live model not called')
}finally{await host.close()}