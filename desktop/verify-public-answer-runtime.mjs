// Manual native SDK check with a deterministic *offline* provider and isolated data roots.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {randomUUID} from 'node:crypto'
const base=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-public-answer-')),localId=randomUUID(),model='fixture-polish-public'
const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,MANBO_RUNTIME_TEST:'1',MANBO_DESKTOP:'1',OPENAI_API_KEY:'',MANBO_API_KEY:'',OPENCODE_DISABLE_AUTOUPDATE:'1'}
for(const [key,name] of Object.entries({HOME:'home',USERPROFILE:'home',APPDATA:'app',LOCALAPPDATA:'local',TEMP:'tmp',TMP:'tmp',XDG_DATA_HOME:'data',XDG_STATE_HOME:'state',XDG_CACHE_HOME:'cache',XDG_CONFIG_HOME:'config',OPENCODE_TEST_HOME:'home',OPENCODE_CONFIG_DIR:'conf-dir'})){
  env[key]=path.join(base,name);fs.mkdirSync(env[key],{recursive:true})
}
async function round(snapshot=null){
  const proc=spawn(process.execPath,[path.join(import.meta.dirname,'worker.ts')],{cwd:base,env,stdio:['pipe','pipe','pipe'],windowsHide:true})
  const runId=randomUUID(),lines=createInterface({input:proc.stdout}),result=await new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>{proc.kill();reject(Error('owned isolated SDK worker timeout'))},30000)
    let text='',notes='',events=[],thinkingEvents=0
    proc.on('error',e=>{clearTimeout(deadline);reject(e)})
    proc.on('exit',code=>{clearTimeout(deadline);reject(Error('unexpected native worker exit '+code))})
    lines.on('line',l=>{let m;try{m=JSON.parse(l)}catch{return}if(m.runId!==runId)return
      if(m.type==='tool'){clearTimeout(deadline);proc.kill();reject(Error('unexpected tool'));return}
      if(m.type==='delta'){text+=m.text;notes+=m.thinking||''}
      if(m.type==='modelThinking'){assert.deepEqual(Object.keys(m).sort(),['runId','type']);thinkingEvents++}
      if(m.type==='meter')events.push(m.modelUsage)
      if(m.type==='complete'){clearTimeout(deadline);proc.stdin.end(JSON.stringify({type:'shutdown'})+'\n');resolve({m,text,notes,events,thinkingEvents})}
    })
    proc.stdin.write(JSON.stringify({type:'run',runId,localId,model,key:'offline-fixture-key',text:'fixture message',workspace:false,directory:base,snapshot,contextPolicy:{autoCompact:false,source:'gateway',limit:32768,input:28672,output:4096}})+'\n')
  })
  assert.equal(result.m.outcome,'succeeded',result.m.error);assert.equal(result.text,'FINAL_ANSWER');assert.equal(result.thinkingEvents,1);assert.equal(result.notes,'')
  assert.equal(result.m.text,'FINAL_ANSWER');assert.equal(result.m.thinking,'')
  assert.equal(result.events.length,2);assert.equal(result.events[0].requests,1);assert.equal(result.events[0].reports,0)
  assert.deepEqual(Object.fromEntries(Object.entries(result.m.modelUsage).filter(([k])=>k!=='latest')),{v:1,requests:1,reports:1,tokens:105,cacheReports:1,cacheInput:100,cacheRead:25})
  assert.ok(result.m.modelUsage.latest);assert.ok(result.m.snapshot.info.id);assert.ok(result.m.contextUsage.breakdown)
  return result.m.snapshot
}
const first=await round();const second=await round(first);assert.equal(second.info.id,first.info.id)
console.log('PUBLIC RECEIPTS SDK OK: original & cold-restored session; split-tag deltas, final text, unproven visible tag excluded, ignored private field, measured tokens/cache/time, native context buckets; one model request per round, offline.')
