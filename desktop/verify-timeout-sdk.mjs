// Real OpenCode runtime and admitted broker. Synthetic raw transport only.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const dir=path.dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(path.join(os.tmpdir(),'forge-timeout-sdk-'))
const report=[]
for(const mode of ['tool','responses','exhaust','cancel','auxiliary']){
 const home=path.join(root,mode),evidence=path.join(home,'requests.jsonl'),workspace=path.join(home,'project')
 mkdirSync(home);mkdirSync(workspace)
 const env={MANBO_DESKTOP:'1',FORGE_TIMEOUT_MODE:mode,FORGE_TIMEOUT_EVIDENCE:evidence}
 for(const k of ['SystemRoot','WINDIR','PATH','OS','PROCESSOR_ARCHITECTURE','COMSPEC','PATHEXT'])if(process.env[k])env[k]=process.env[k]
 for(const k of ['TEMP','TMP','HOME','APPDATA','USERPROFILE','LOCALAPPDATA','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','OPENCODE_TEST_HOME','OPENCODE_CONFIG_DIR'])env[k]=home
 const child=spawn(process.execPath,['--preload',path.join(dir,'verify-timeout-mock.mjs'),path.join(dir,'worker.ts')],{cwd:workspace,env,stdio:['pipe','pipe','pipe'],windowsHide:true})
 const lines=createInterface({input:child.stdout}),errors=[],tools=[],attempts=[],runId=randomUUID()
 const send=o=>child.stdin.write(JSON.stringify(o)+'\n')
 child.stderr.on('data',c=>errors.push(String(c).slice(0,1000)))
 let result
 try{
 result=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('worker fixture timeout '+errors.join('').slice(0,700))),75000)
  child.once('error',e=>{clearTimeout(timer);reject(e)})
  child.once('exit',code=>{clearTimeout(timer);reject(Error('worker exited '+code+' '+errors.join('').slice(0,700)))})
  lines.on('line',line=>{try{
   const m=JSON.parse(line);if(m.runId!==runId)return
   if(m.type==='meter'&&Number.isInteger(m.primaryAttempt))attempts.push(m.primaryAttempt)
   if(m.type==='tool'){assert.equal(mode,'tool');assert.equal(m.name,'read_file');tools.push(m.name);send({type:'toolResult',runId,id:m.id,result:'SYNTHETIC_READ_ONCE'})}
   if(mode==='cancel'&&m.type==='meter'&&m.modelUsage.requests===1)send({type:'cancel',runId})
   if(m.type==='complete'){clearTimeout(timer);resolve(m)}
  }catch(e){clearTimeout(timer);reject(e)}})
  send({type:'run',localId:randomUUID(),runId,allowModelTimeoutRetry:mode!=='auxiliary',model:'fixture-timeout',key:'synthetic-timeout-only',chatProtocol:mode==='responses'?'responses':'chat',text:'SYNTHETIC_TIMEOUT_'+mode,workspace:true,directory:workspace,contextPolicy:{limit:64000,input:55808,output:8192,source:'gateway',autoCompact:false}})
 })
 }finally{lines.close();if(!child.stdin.destroyed)child.stdin.end('{"type":"shutdown"}\n');const t=setTimeout(()=>child.kill(),3000);t.unref();child.once('exit',()=>clearTimeout(t))}
 let rows=[];try{rows=readFileSync(evidence,'utf8').trim().split('\n').map(JSON.parse)}catch{}
 const expected=mode==='tool'?7:mode==='responses'?3:mode==='exhaust'?6:1
 if(mode==='tool')assert.deepEqual(attempts,[0,0,1,2,3,4,5]);if(mode==='exhaust')assert.deepEqual(attempts,[0,1,2,3,4,5]);if(mode==='responses')assert.deepEqual(attempts,[0,1,2]);
 assert.equal(rows.length,expected,mode+' physical requests '+result.error)
 if(mode==='tool'){
  assert.equal(result.outcome,'succeeded');assert.equal(result.text,'TIMEOUT_OK');assert.equal(result.modelRequests,2)
  assert.deepEqual(tools,['read_file']);assert.equal(new Set(rows.slice(1).map(r=>r.hash)).size,1)
  assert.equal(result.modelUsage.requests,7);assert.equal(result.modelUsage.reports,2)
 }else if(mode==='responses'){
  assert.equal(result.outcome,'succeeded');assert.equal(result.text,'TIMEOUT_OK');assert.equal(result.modelRequests,1)
  assert.equal(new Set(rows.map(r=>r.hash)).size,1);assert.equal(result.modelUsage.requests,3);assert.equal(result.modelUsage.reports,1)
 }else if(mode==='exhaust'){
  assert.equal(result.outcome,'failed');assert.match(result.error,/已自动重试 5 次/)
  assert.equal(new Set(rows.map(r=>r.hash)).size,1);assert.equal(result.modelUsage.requests,6);assert.equal(result.modelUsage.reports,0)
 }else if(mode==='auxiliary'){assert.equal(result.outcome,'failed');assert.match(result.error,/未自动重试/);assert.equal(result.modelUsage.requests,1)}else{assert.equal(result.outcome,'interrupted');assert.equal(tools.length,0)}
 report.push({mode,physical:rows.length,logical:result.modelRequests,tools:tools.length,outcome:result.outcome,usageReports:result.modelUsage?.reports})
}
writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({ok:true,report,root}))
