// Direct production-worker protocol through real SDK using dev-only intercepted provider.
// Run only under an isolated D: environment.
import assert from 'node:assert/strict'
import path from 'node:path'
import {mkdirSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {syntheticPair} from './p681-fixture-image.mjs'
const root=process.env.MANBO_P69_PROBE_ROOT
assert.ok(root&&/^D:[\\/]/i.test(root))
for(const name of ['TEMP','TMP','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME']){
 const relative=path.relative(root,process.env[name]||'')
 assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),name)
}
const directory=path.join(root,'workspace');mkdirSync(directory,{recursive:true})
const model='fixture-context-p69',localId='fixture-native-context-owner',key='offline-fixture-key'
const base={type:'run',localId,key,model,workspace:true,directory,contextPolicy:{limit:24000,input:21000,output:3000,source:'gateway',autoCompact:false}}
const records=[]
async function run(extra){
 const msg={...base,runId:randomUUID(),...extra}
 const child=spawn(process.execPath,['desktop/worker.ts'],{cwd:process.cwd(),env:{...process.env,MANBO_RUNTIME_TEST:'1',MANBO_DESKTOP:'1'},windowsHide:true,stdio:['pipe','pipe','pipe']})
 let log='',timeout
 const events=[],tools=[]
 child.stderr.on('data',b=>log+=b.toString())
 const rl=createInterface({input:child.stdout})
 const complete=await new Promise((resolve,reject)=>{
   timeout=setTimeout(()=>{child.kill();reject(Error('P69 worker timeout: '+extra.text))},60000)
   child.on('error',reject);child.on('exit',code=>{if(!events.some(e=>e.type==='complete'))reject(Error('Worker exited without complete '+code+' '+log))})
   rl.on('line',line=>{
     let e;try{e=JSON.parse(line)}catch{return}
     events.push(e)
     if(e.type==='tool'){tools.push(e.name);child.stdin.write(JSON.stringify({type:'toolResult',runId:msg.runId,id:e.id,result:'P69_CONTEXT_TOOL_RESULT'})+'\n')}
     if(e.type==='complete'){clearTimeout(timeout);resolve(e)}
   })
   child.stdin.write(JSON.stringify(msg)+'\n')
 })
 child.stdin.end(JSON.stringify({type:'shutdown'})+'\n')
 await new Promise((resolve,reject)=>{if(child.exitCode!==null)return resolve();child.once('exit',resolve);setTimeout(()=>{if(child.exitCode===null)child.kill()},10000).unref()})
 if(log.includes('OFFLINE FIXTURE ERROR'))console.log('Fixture diagnostics',JSON.stringify({type:msg.type,text:msg.text?.slice(0,50),events:events.filter(e=>e.type==='context'||e.type==='complete').map(e=>({type:e.type,contextUsage:e.contextUsage,modelRequests:e.modelRequests,outcome:e.outcome,error:e.error}))}));assert.ok(!log.includes('OFFLINE FIXTURE ERROR'),log)
 assert.ok(!events.some(e=>e.type==='delta'&&e.text.includes('P69_NATIVE_SUMMARY')),'no summary shown as assistant delta')
 records.push({type:msg.type,text:msg.text?.slice(0,55),outcome:complete.outcome,requests:complete.modelRequests,compaction:complete.compaction,usage:complete.contextUsage,events:events.map(e=>e.type),tools})
 return {complete,events,tools}
}
let old=await run({text:'P69_OLD_EXACT '+('old synthetic history alpha beta gamma delta. '.repeat(400))})
assert.equal(old.complete.outcome,'succeeded')
let recent=await run({snapshot:old.complete.snapshot,text:'P69_RECENT_EXACT recent small turn'})
assert.equal(recent.complete.outcome,'succeeded')
const snap=recent.complete.snapshot,id=snap.info.id
const compact=await run({type:'compact',snapshot:snap})
assert.equal(compact.complete.outcome,'succeeded',compact.complete.error)
assert.equal(compact.complete.modelRequests,1);assert.equal(compact.complete.compaction.outcome,'succeeded')
assert.equal(compact.complete.snapshot.info.id,id);assert.ok(JSON.stringify(compact.complete.snapshot).includes('P69_OLD_EXACT'))
assert.equal(compact.tools.length,0);assert.equal(compact.complete.contextUsage.compactionCount,1)
const withMemory=await run({snapshot:compact.complete.snapshot,text:'P69_POST_COMPACT P69_MEMORY_EXPECT P69_TOOL_ROUND',memoryContext:'P69_MEMORY_PRIVATE_ALPHA current project synthetic fact'})
assert.equal(withMemory.complete.outcome,'succeeded',withMemory.complete.error);assert.equal(withMemory.complete.modelRequests,2)
assert.equal(withMemory.complete.text,'P69_CONTEXT_TOOL_OK');assert.deepEqual(withMemory.tools,['read_file'])
assert.ok(!JSON.stringify(withMemory.complete.snapshot).includes('P69_MEMORY_PRIVATE_ALPHA'))
const without=await run({snapshot:withMemory.complete.snapshot,text:'P69_POST_COMPACT P69_MEMORY_ABSENT'})
assert.equal(without.complete.outcome,'succeeded',without.complete.error)
const high=await run({snapshot:snap,text:'P69_HIGH_USAGE'})
assert.equal(high.complete.outcome,'succeeded',high.complete.error)
assert.equal(high.complete.contextUsage.providerInput,20000)
const auto=await run({snapshot:high.complete.snapshot,text:'P69_POST_COMPACT P69_MEMORY_EXPECT',contextPolicy:{...base.contextPolicy,autoCompact:true},memoryContext:'P69_MEMORY_PRIVATE_ALPHA current project synthetic fact'})
assert.equal(auto.complete.outcome,'succeeded',auto.complete.error);assert.equal(auto.complete.compaction.outcome,'succeeded')
assert.equal(auto.complete.modelRequests,2);assert.equal(auto.complete.snapshot.info.id,id)
assert.ok(!JSON.stringify(auto.complete.snapshot).includes('P69_MEMORY_PRIVATE_ALPHA'))
const image=await run({snapshot:high.complete.snapshot,text:'P69_MUST_NOT_RUN',contextPolicy:{...base.contextPolicy,autoCompact:true},userImages:[{mime:'image/png',base64:syntheticPair()[0].toString('base64')}]})
assert.equal(image.complete.outcome,'failed');assert.equal(image.complete.admitted,false);assert.equal(image.complete.modelRequests,0)
assert.ok(!image.complete.snapshot)
for(const failure of ['P69_FAIL_COMPACT','P69_MALFORMED_COMPACT']){
 const seed=await run({snapshot:snap,text:failure})
 assert.equal(seed.complete.outcome,'succeeded')
 const bad=await run({type:'compact',snapshot:seed.complete.snapshot})
 assert.equal(bad.complete.outcome,'failed');assert.equal(bad.complete.compaction.outcome,'failed');assert.equal(bad.complete.modelRequests,1);assert.ok(!bad.complete.snapshot)
}
console.log('P69 WORKER PROBE PASS',JSON.stringify(records))
