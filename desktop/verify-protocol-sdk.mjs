// Isolated real SDK/worker protocol, including a cold import for the second turn.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,mkdirSync,readFileSync} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const dir=path.dirname(fileURLToPath(import.meta.url)),envroot=mkdtempSync(path.join(os.tmpdir(),'manbo-protocol-sdk-'))
const profile=path.join(envroot,'home'),workspace=path.join(envroot,'workspace'),evidence=path.join(envroot,'requests.jsonl')
mkdirSync(profile);mkdirSync(workspace)
const env={MANBO_DESKTOP:'1',FORGE_PROTO_EVIDENCE:evidence}
for(const key of ['SystemRoot','WINDIR','PATH','OS','PROCESSOR_ARCHITECTURE','COMSPEC','PATHEXT'])if(process.env[key])env[key]=process.env[key]
for(const key of ['TEMP','TMP','HOME','APPDATA','USERPROFILE','LOCALAPPDATA','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','OPENCODE_TEST_HOME','OPENCODE_CONFIG_DIR'])env[key]=profile
const localId=randomUUID(),model='fixture-protocol-native'
async function turn(text,snapshot,extra={},expected='succeeded'){
 const runId=randomUUID(),child=spawn(process.execPath,['--preload',path.join(dir,'verify-protocol-mock.mjs'),path.join(dir,'worker.ts')],{cwd:workspace,env,stdio:['pipe','pipe','pipe'],windowsHide:true})
 const lines=createInterface({input:child.stdout}),logs=[],errors=[],events=[]
 const send=o=>child.stdin.write(JSON.stringify(o)+'\n')
 child.stderr.on('data',c=>errors.push(String(c).slice(0,1200)))
 try{return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Worker fixture timeout '+errors.join('').slice(0,480))),75000)
   child.once('error',e=>{clearTimeout(timer);reject(e)})
   child.once('exit',c=>{clearTimeout(timer);reject(Error('Worker exited '+c+' '+errors.join('').slice(0,480)))})
   lines.on('line',line=>{
    try{const m=JSON.parse(line);if(m.runId!==runId)return
      if(m.type==='delta'&&m.thinking){assert.equal(m.publicSummary,true);assert.ok(!m.thinking.includes('SYNTHETIC_OPAQUE_HERE'));events.push(['summary',m.thinking])}
      if(m.type==='tool'){events.push(['tool',m.name]);assert.equal(m.name,'read_file');assert.equal(m.args.path,'fixture.txt');logs.push(m.name);send({type:'toolResult',runId,id:m.id,result:'PROTOCOL_NATIVE_APPROVED_FILE'})}
      if(m.type==='complete'){clearTimeout(timer);assert.equal(m.outcome,expected,text+': '+m.error+' '+errors.join('').slice(0,480));resolve({m,logs,events})}
    }catch(e){clearTimeout(timer);reject(e)}
   })
   send({type:'run',localId,runId,key:'synthetic-protocol-only',chatProtocol:'responses',model,text,snapshot,workspace:true,directory:workspace,contextPolicy:{limit:64000,input:55808,output:8192,source:'gateway',autoCompact:false},...extra})
 })}finally{lines.close();if(!child.stdin.destroyed)child.stdin.end('{"type":"shutdown"}\n');const t=setTimeout(()=>child.kill(),2500);t.unref();child.once('exit',()=>clearTimeout(t))}
}
const a=await turn('PROTOCOL_NATIVE_FIRST_REQUEST')
assert.deepEqual(a.events,[['summary','synthetic public summary'],['tool','read_file']]);assert.deepEqual(a.logs,['read_file']);assert.equal(a.m.text,'PROTOCOL_NATIVE_FIRST');assert.equal(a.m.modelRequests,2)
const b=await turn('PROTOCOL_NATIVE_FOLLOWUP',a.m.snapshot)
assert.deepEqual(b.logs,[]);assert.equal(b.m.text,'PROTOCOL_NATIVE_SECOND');assert.equal(b.m.modelRequests,1);assert.equal(a.m.snapshot.info.id,b.m.snapshot.info.id)
assert(!JSON.stringify(a.m.snapshot).includes('SYNTHETIC_OPAQUE_HERE'))
assert(!JSON.stringify(b.m.snapshot).includes('SYNTHETIC_OPAQUE_HERE'))
const pixels=syntheticPair()[0].toString('base64')
const c=await turn('PROTOCOL_NATIVE_ATTACHMENTS',undefined,{userImages:[{mime:'image/png',base64:pixels}],userDocuments:[{name:'synthetic.txt',kind:'text',sections:[{label:'Synthetic',text:'SYNTHETIC_DOC_EXTRACT'}],warnings:[],truncated:false}]})
assert.equal(c.m.text,'PROTOCOL_NATIVE_ATTACHMENT_OK');assert(!JSON.stringify(c.m.snapshot).includes(pixels));assert(!JSON.stringify(c.m.snapshot).includes('SYNTHETIC_DOC_EXTRACT'))
const d=await turn('PROTOCOL_NATIVE_MISSING',undefined,{},'failed');assert.equal(d.logs.length,0);assert.match(d.m.error,/Responses/)
const requests=readFileSync(evidence,'utf8').trim().split('\n').map(s=>JSON.parse(s))
assert.equal(requests.length,5);assert.equal(requests.filter(r=>r.hasFileResult).length,2)
console.log(JSON.stringify({ok:true,requests:5,toolCalls:1,ephemeralOpaqueReplay:true,missingOpaqueBlocksTool:true,attachmentAndDoc:true,nativeSessionSurvivedRestart:true,providerInput:a.m.contextUsage?.providerInput,synthetic:true,evidence}))
