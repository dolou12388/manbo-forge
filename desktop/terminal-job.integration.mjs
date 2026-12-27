import {test,afterEach} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {terminalControlFilter} from './terminal-job.mjs'
import {prepareTerminal,terminalOutputLimit} from './terminal-runtime.mjs'
const fixtures=[],active=new Set()
const wait=ms=>new Promise(r=>setTimeout(r,ms))
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'manbo-p743-job-')))
  fixtures.push(root);return root
}
async function until(fn,ms=45000){const at=Date.now()+ms;while(Date.now()<at){if(fn())return;await wait(40)}throw Error('fixture timed out')}
function pidExists(pid){try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
function readPid(root,file){try{const n=Number(fs.readFileSync(path.join(root,file),'utf8').trim());return Number.isInteger(n)&&n>0?n:0}catch(e){if(e.code==='ENOENT'||e.code==='EBUSY')return 0;throw e}}
async function start(root,args,options={}){
  const ctrl=new AbortController(), prepared=await prepareTerminal(root,args,async()=>true,ctrl.signal)
  const entry={ctrl,promise:prepared.run(ctrl.signal,options)}
  active.add(entry);entry.promise.then(()=>active.delete(entry),()=>active.delete(entry));return entry
}
afterEach(async()=>{
  const pending=[...active];for(const p of pending)p.ctrl.abort();await Promise.allSettled(pending.map(p=>p.promise))
  for(const dir of fixtures.splice(0)){
    assert.equal(path.dirname(dir).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase())
    assert(path.basename(dir).startsWith('manbo-p743-job-'))
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100})
  }
})
test('one-shot approval, original PID, exact cwd, nonzero exit, bounded merged output and credential environment',{timeout:90000},async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  const secret='MANBO_P743_SECRET_SENTINEL';process.env[secret]='MUST-NOT-LEAK'
  const command="Add-Content 'once.txt' $PID; Write-Output ('x'*25000); Write-Output 'RESULT'; if ($env:MANBO_P743_SECRET_SENTINEL) { Write-Output $env:MANBO_P743_SECRET_SENTINEL }; exit 7"
  let approval,pid
  try{
    const p=await prepareTerminal(root,{command,cwd:'sub',timeoutSeconds:60},async a=>{approval=a;return true})
    assert.equal(approval.detail,command);assert.equal(approval.cwd,sub);assert.equal(approval.timeoutSeconds,60)
    const r=await p.run(undefined,{onLaunched:e=>{pid=e.pid}})
    assert.equal(r.phase,'failed');assert.equal(r.exitCode,7);assert.equal(r.treeSettled,true);assert.equal(r.launched,true)
    assert.equal(readPid(sub,'once.txt'),pid);assert(r.output.includes('RESULT'));assert(!r.output.includes('MUST-NOT-LEAK'))
    assert(r.truncated&&r.output.length<=terminalOutputLimit)
    await assert.rejects(p.run(),/不会重新提交/)
    assert.equal(fs.readFileSync(path.join(sub,'once.txt'),'utf8').trim().split(/\r?\n/).length,1)
  }finally{delete process.env[secret]}
})
test('approval denial and replaced directory never start a child',async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  const args={command:"Set-Content 'bad.txt' 'bad'",cwd:'sub'}
  assert.equal(await prepareTerminal(root,args,async()=>false),null)
  const p=await prepareTerminal(root,args,async()=>true)
  fs.renameSync(sub,path.join(root,'old'));fs.mkdirSync(sub)
  const result=await p.run();assert.equal(result.phase,'failed');assert.equal(result.treeSettled,true);assert.equal(result.launched,false);assert.match(result.detail,/审批期间工作目录已变更/)
  assert(!fs.existsSync(path.join(sub,'bad.txt')))
})
test('stop verified contained descendants even when command process exits first',{timeout:120000},async()=>{
  const root=fixture()
  const child=Buffer.from("Set-Content 'child.txt' $PID; Start-Sleep -Seconds 100; Set-Content 'bad.txt' 'bad'",'utf16le').toString('base64')
  const cmd="Set-Content 'parent.txt' $PID; Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','"+child+"') -WorkingDirectory (Get-Location).Path -WindowStyle Hidden; exit 0"
  let settled=false,pid
  const entry=await start(root,{command:cmd,timeoutSeconds:115},{onLaunched:e=>pid=e.pid})
  entry.promise.then(()=>settled=true)
  await until(()=>readPid(root,'child.txt')&&readPid(root,'parent.txt'),80000)
  const childPid=readPid(root,'child.txt')
  assert.equal(pid,readPid(root,'parent.txt'));assert(pidExists(childPid))
  await until(()=>!pidExists(pid))
  assert.equal(settled,false,'main command exit cannot settle global lease while descendant lives')
  entry.ctrl.abort()
  const r=await entry.promise
  assert.equal(r.treeSettled,true);assert.equal(r.phase,'cancelled');assert.equal(r.exitCode,null)
  await until(()=>!pidExists(childPid),10000)
  assert(!fs.existsSync(path.join(root,'bad.txt')))
})
test('actual approved deadline gives unknown outcome and verified tree termination',{timeout:90000},async()=>{
  const root=fixture()
  let pid
  const entry=await start(root,{command:"Write-Output started; Start-Sleep -Seconds 60; Set-Content 'bad.txt' 'bad'",timeoutSeconds:8},{onLaunched:e=>pid=e.pid})
  const r=await entry.promise
  assert.equal(r.phase,'unknown');assert.equal(r.reasonCode,'timeout');assert.equal(r.exitCode,null);assert.equal(r.treeSettled,true);assert(pid)
  assert(!pidExists(pid));assert(!fs.existsSync(path.join(root,'bad.txt')))
})
test('control and hyperlink data cannot survive split terminal output',()=>{
  const clean=terminalControlFilter()
  assert.equal(clean('a\x1b]8;;hidden'), 'a')
  assert.equal(clean('-target\x1b'),'')
  assert.equal(clean('\\b\x1b[31'), 'b')
  assert.equal(clean('mc\x1bPprivate'),'c')
  assert.equal(clean('d\x1b\\e\u202af'),'ef')
})
test('host crash closes control pipe and kills its job without stale PID signals',{timeout:100000},async()=>{
  const root=fixture(),source=path.join(root,'host.mjs')
  const moduleUrl=new URL('./terminal-runtime.mjs',import.meta.url).href
  const command="Set-Content 'ready.txt' $PID; Start-Sleep -Seconds 110; Set-Content 'bad.txt' 'bad'"
  fs.writeFileSync(source,
    'import {prepareTerminal} from '+JSON.stringify(moduleUrl)+';\n'+
    'const p=await prepareTerminal(process.cwd(),{command:'+JSON.stringify(command)+',timeoutSeconds:120},async()=>true);await p.run();')
  const host=spawn(process.execPath,[source],{cwd:root,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:'ignore'})
  let pid
  try{
    await until(()=>{pid=readPid(root,'ready.txt');return pid&&pidExists(pid)},80000)
    assert(host.kill())
    await until(()=>!pidExists(pid),15000)
    assert(!fs.existsSync(path.join(root,'bad.txt')))
  }finally{if(host.exitCode===null&&host.signalCode===null)host.kill();if(pid&&pidExists(pid))await until(()=>!pidExists(pid),15000)}
})