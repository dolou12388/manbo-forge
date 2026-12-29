// Serial native worker requests with synthetic identities, isolated storage and no network.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {requestSessionTitle} from './session-title.mjs'
const dir=path.dirname(fileURLToPath(import.meta.url)),root=mkdtempSync(path.join(os.tmpdir(),'forge-effort-sdk-'))
const profile=path.join(root,'profile'),workspace=path.join(root,'work'),evidence=path.join(root,'wire.jsonl')
mkdirSync(profile);mkdirSync(workspace);writeFileSync(evidence,'')
const env={MANBO_DESKTOP:'1',FORGE_EFFORT_EVIDENCE:evidence}
for(const key of ['SystemRoot','WINDIR','PATH','OS','PROCESSOR_ARCHITECTURE','COMSPEC','PATHEXT'])if(process.env[key])env[key]=process.env[key]
for(const key of ['TEMP','TMP','HOME','APPDATA','USERPROFILE','LOCALAPPDATA','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','OPENCODE_TEST_HOME','OPENCODE_CONFIG_DIR'])env[key]=profile
const capture=()=>readFileSync(evidence,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s))
async function worker(protocol,exercise){
 const localId=randomUUID(),child=spawn(process.execPath,['--preload',path.join(dir,'verify-reasoning-wire-mock.mjs'),path.join(dir,'worker.ts')],{cwd:workspace,env,stdio:['pipe','pipe','pipe'],windowsHide:true})
 const done=new Promise(resolve=>child.once('close',resolve)),lines=createInterface({input:child.stdout}),errors=[]
 child.stderr.on('data',c=>{if(errors.length<5)errors.push(String(c).slice(0,400))})
 const send=x=>child.stdin.write(JSON.stringify(x)+'\n')
 async function turn(text,extra={},outcome='succeeded'){
  const runId=randomUUID(),before=capture().length
  const m=await new Promise((resolve,reject)=>{
   const cleanup=()=>{clearTimeout(timer);lines.off('line',onLine);child.off('exit',onExit);child.off('error',onErr)}
   const onErr=e=>{cleanup();reject(e)},onExit=c=>onErr(Error('Worker exited '+c+' '+errors.join('')))
   const timer=setTimeout(()=>onErr(Error('Worker timeout '+errors.join(''))),70000)
   const onLine=line=>{try{const m=JSON.parse(line);if(m.runId!==runId)return
     if(m.type==='tool'){assert.equal(m.name,'read_file');send({type:'toolResult',runId,id:m.id,result:'Synthetic approved read only.'})}
     if(m.type==='contextRejected')send({type:'contextRecoveryAck',runId,allow:true})
     if(m.type==='complete'){cleanup();resolve(m)}
   }catch(e){onErr(e)}}
   child.once('exit',onExit);child.once('error',onErr);lines.on('line',onLine)
   send({type:'run',localId,runId,key:'fixture-wire-only',chatProtocol:protocol,model:'fixture-effort-wire',text,workspace:true,directory:workspace,...extra})
  })
  assert.equal(m.outcome,outcome,text+' '+m.error+' '+errors.join(''));const sent=capture().slice(before)
  for(const row of sent)assert.equal(row.protocol,protocol)
  return {m,sent}
 }
 try{await exercise(turn)}finally{lines.close();if(!child.stdin.destroyed)child.stdin.end('{"type":"shutdown"}\n');const t=setTimeout(()=>child.kill(),2500);await done;clearTimeout(t)}
}
for(const protocol of ['chat','responses']){
 let checkpoint
 await worker(protocol,async turn=>{
  const first=await turn('EFFORT_USE_APPROVED_TOOL',{reasoningEffort:'xhigh'})
  assert.deepEqual(first.sent.map(r=>r.effort),['xhigh','xhigh'])
  const next=await turn('Second turn',{reasoningEffort:'low'})
  assert.deepEqual(next.sent.map(r=>r.effort),['low'])
  assert.equal(next.m.snapshot.info.id,first.m.snapshot.info.id)
  const unset=await turn('Third turn')
  assert.deepEqual(unset.sent.map(r=>r.effort),[null])
  checkpoint=unset.m.snapshot
  for(const invalid of [{reasoningEffort:'ultra'},{reasoningEffort:[]},{reasoningEffort:'low',assistant:true},{reasoningEffort:'high',scheduled:true},{reasoningEffort:'medium',backgroundEvent:{}},{reasoningEffort:'medium',type:'compact'}]){
   const v=await turn('Invalid',invalid,'failed');assert.equal(v.sent.length,0);assert.equal(v.m.admitted,false)
  }
  const refused=await turn('EFFORT_REJECT_PARAMETER',{reasoningEffort:'xhigh'},'failed')
  assert.deepEqual(refused.sent.map(r=>r.effort),['xhigh'])
 })
 await worker(protocol,async turn=>{
  const helper=await turn('Read-only analysis',{assistant:true})
  assert.deepEqual(helper.sent.map(r=>r.effort),[null])
 })
 await worker(protocol,async turn=>{
  const summary=await turn(undefined,{snapshot:checkpoint,localId:checkpoint.info.metadata.manboSession,backgroundEvent:{kind:'terminal',eventId:randomUUID(),taskId:randomUUID(),originTurnId:randomUUID(),status:'completed',exitCode:0,truncated:false}})
  assert.deepEqual(summary.sent.map(r=>r.effort),[null])
 })
 await worker(protocol,async turn=>{
  const scope={contextRecoveryAllowed:true,contextPolicy:{limit:260096,input:256000,output:4096,source:'local',autoCompact:true,capacityProtocol:protocol}}
  await turn('Seed recoverable history',scope)
  const r=await turn('EFFORT_FORCE_OVERFLOW',{...scope,reasoningEffort:'high'})
  assert.deepEqual(r.sent.map(row=>[row.summary,row.effort]),[[false,'high'],[true,null],[false,'high']])
  assert.equal(r.m.compaction?.outcome,'succeeded')
 })
 // The title generator uses its own bounded request outside the native worker.
 let titles=0
 const title=await requestSessionTitle({key:'fixture-wire-only',model:'fixture-effort-wire',protocol,text:'Summarize this task',reasoningEffort:'xhigh',transport:async(url,init)=>{
  const req=new Request(url,init),p=await req.json()
  assert(!Object.hasOwn(p,'reasoning_effort')&&!Object.hasOwn(p,'reasoning'));assert.equal(p.stream,false)
  assert.equal(req.url,'https://api.manbo.cloud/v1/'+(protocol==='responses'?'responses':'chat/completions'));titles++
  return Response.json(protocol==='responses'?{id:'resp_title',model:p.model,status:'completed',created_at:1770000000,output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'{"title":"Test title"}'}]}]}:{choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"title":"Test title"}'}}]})
 }})
 assert.equal(title,'Test title');assert.equal(titles,1)
}
console.log(JSON.stringify({ok:true,workerRequests:capture().length,titleRequests:2,protocols:['chat','responses'],perTurnIsolation:true,toolContinuation:true,compactionOmitted:true,recoveryKeptSelection:true,noFallbackOnRejection:true,auxiliaryDefaults:true,evidence}))
