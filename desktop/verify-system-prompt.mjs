// Run the real, uncompiled worker against the development-only SDK transport.
// No gateway credential, network model request or real shell command is used.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-prompt-fixture-'))
const project=path.join(root,'project')
fs.mkdirSync(project)
const env={...process.env,MANBO_RUNTIME_TEST:'1'}
for(const [name,where] of Object.entries({XDG_DATA_HOME:'data',XDG_CACHE_HOME:'cache',XDG_CONFIG_HOME:'config',XDG_STATE_HOME:'state',OPENCODE_TEST_HOME:'home',OPENCODE_CONFIG_DIR:'config/opencode',HOME:'home',USERPROFILE:'home',TEMP:'tmp',TMP:'tmp',APPDATA:'appdata',LOCALAPPDATA:'local'})){
 const local=path.join(root,where);fs.mkdirSync(local,{recursive:true});env[name]=local
}
delete env.MANBO_API_KEY
delete env.MANBO_IMAGE_API_KEY
const localId=randomUUID(),model='fixture-manbo-prompt-policy'
async function task(input,expected,handler,snapshot){
 const runId=randomUUID()
 const proc=spawn('bun.exe',[path.resolve('desktop/worker.ts')],{cwd:process.cwd(),env,stdio:['pipe','pipe','pipe'],windowsHide:true})
 let tools=0,errors='',finished=false
 proc.stderr.on('data',x=>errors+=(x+'').slice(-4096))
 const send=msg=>proc.stdin.write(JSON.stringify(msg)+'\n')
 try{
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{proc.kill();reject(Error('prompt fixture timed out '+errors))},65000)
   const failure=e=>{clearTimeout(timer);reject(e)}
   proc.on('error',failure)
   proc.on('exit',code=>{if(!finished)failure(Error('worker exited '+code+' '+errors.slice(-800)))})
   const lines=createInterface({input:proc.stdout})
   lines.on('line',line=>{
    if(!line.startsWith('{')){errors+=(line+'\n').slice(-1000);return}
    try{
     const message=JSON.parse(line)
     if(message.runId!==runId)return
     if(message.type==='tool'){
      ++tools;assert.ok(handler,'unexpected tool '+message.name);send({type:'toolResult',id:message.id,runId,result:handler(message),workspaceFact:message.name==='run_terminal'?'commandOk':undefined})
     }
     if(message.type==='complete'){
      assert.equal(message.outcome,'succeeded',message.error+' '+errors.slice(-800));assert.equal(message.text,expected)
      assert.equal(tools,handler?1:0);assert.equal(message.modelRequests,handler?2:1)
      finished=true;clearTimeout(timer);console.log('PASS '+expected);send({type:'shutdown'});resolve(message.snapshot)
     }
    }catch(e){failure(e);proc.kill()}
   })
   send({type:'run',localId,runId,model,key:'offline-fixture-key',workspace:false,directory:project,...(snapshot?{snapshot}:{}),...input})
  })
 }finally{
  if(!finished&&!proc.killed)proc.kill()
  proc.stdin.end();await new Promise(r=>{if(proc.exitCode!==null||proc.signalCode!==null)r();else proc.once('exit',r)})
 }
}
await task({workspace:true,text:'PROMPT_FIXTURE_PROJECT',guidanceContexts:[{text:'PROMPT_FIXTURE_UNTRUSTED_CONTEXT'}],skillCount:6},'PROMPT_PROJECT_OK',m=>{
 assert.equal(m.name,'run_terminal');assert.deepEqual(m.args.outputFiles,['out/report.md']);return String.raw`Host-confirmed output: D:\Prompt test\out\report.md`
})
const attached=await task({text:'PROMPT_FIXTURE_ATTACHED',userDocuments:[{name:'PROMPT_ATTACHMENT_UNREAD.txt',kind:'text',sections:[],warnings:[],truncated:true,localPath:String.raw`D:\Prompt test\PROMPT_ATTACHMENT_UNREAD.txt`}],attachmentReadIds:['a'.repeat(64)]},'PROMPT_ATTACHED_OK',m=>{
 assert.equal(m.name,'read_attached_document');assert.equal(m.args.path,String.raw`D:\Prompt test\PROMPT_ATTACHMENT_UNREAD.txt`);return 'PROMPT_FIXTURE_ATTACHED_RESULT'
})
assert.ok(attached&&!JSON.stringify(attached).includes('PROMPT_ATTACHMENT_UNREAD')&&!JSON.stringify(attached).includes('PROMPT_FIXTURE_ATTACHED_RESULT'))
await task({text:'PROMPT_FIXTURE_NEXT'},'PROMPT_ROOTLESS_OK',undefined,attached)
await task({workspace:true,text:'PROMPT_FIXTURE_MEMBER',assistant:true,researchPack:{turnId:randomUUID(),requested:true,status:'unavailable',ids:[],materials:[]}},'PROMPT_MEMBER_OK')
await task({workspace:true,text:'PROMPT_FIXTURE_SCHEDULED',scheduled:true,scheduleClaimAt:Date.now(),scheduleDeadline:Date.now()+30000},'PROMPT_SCHEDULED_OK')
const ids={eventId:randomUUID(),taskId:randomUUID(),originTurnId:randomUUID(),status:'completed',kind:'terminal',exitCode:0,truncated:false}
await task({backgroundEvent:ids},'PROMPT_BACKGROUND_OK',undefined,attached)
console.log('FORGE SYSTEM PROMPT REAL WORKER + SDK OK (foreground, local path, cold reopen, member, scheduled, background); '+root)
