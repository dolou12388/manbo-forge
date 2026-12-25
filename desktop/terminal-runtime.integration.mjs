// Real Windows PowerShell process/pipe tests use Electron's bundled Node,
// not Bun's child_process implementation. Same execution engine as desktop.
import {test,afterEach} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {runTerminal,terminalOutputLimit} from './terminal-runtime.mjs'

const dirs=[],pending=new Set()
const wait=ms=>new Promise(r=>setTimeout(r,ms))
function fixture(){
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-p4-terminal-')))
  dirs.push(root);return root
}
function start(root,args,approve=async()=>true,options={},controller=new AbortController()){
  const promise=runTerminal(root,args,approve,controller.signal,options)
  const entry={controller,promise}
  pending.add(entry)
  promise.then(()=>pending.delete(entry),()=>pending.delete(entry))
  return {controller,promise}
}
afterEach(async()=>{
  // Abort and await commands even after a failed assertion. Never recursively
  // remove a directory still used by an in-flight test process.
  const active=[...pending]
  for(const x of active)x.controller.abort()
  await Promise.allSettled(active.map(x=>x.promise))
  const base=fs.realpathSync.native(os.tmpdir())
  for(const root of dirs.splice(0)){
    if(path.dirname(root).toLowerCase()!==base.toLowerCase()||!path.basename(root).startsWith('manbo-p4-terminal-'))throw Error('test cleanup outside fixture')
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:15,retryDelay:100})
  }
})
async function until(fn,ms,label){
  const deadline=Date.now()+ms
  while(Date.now()<deadline){const value=fn();if(value)return value;await wait(40)}
  throw Error('fixture wait timed out: '+label)
}
const signal=()=>new AbortController().signal
function processExists(pid){
  try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}
}

test('terminal confirms exact command, cwd and timeout; real output arrives before completion',{timeout:105000},async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  // Explicit handshake instead of relying on the runner scheduling a UI
  // callback in an arbitrary 800 ms sleep window.
  const cmd="Write-Output 'FIRST'; $d=[DateTime]::UtcNow.AddSeconds(20); while (!(Test-Path 'release-fixture.txt')) { if ([DateTime]::UtcNow -gt $d) {throw 'fixture handshake timeout'}; Start-Sleep -Milliseconds 40 }; Write-Output (Get-Location).Path; Write-Error 'EXPECTED-ERROR'"
  let approval,finished=false
  const outputs=[]
  const {promise}=start(root,{command:cmd,cwd:'sub',timeoutSeconds:85},async a=>{approval=a;return true},{onOutput:o=>outputs.push(o)})
  promise.then(()=>finished=true,()=>finished=true)
  await until(()=>outputs.some(o=>o.includes('FIRST'))||finished,60000,'PowerShell first output')
  assert.equal(finished,false,'command exited before live output handshake')
  assert(outputs.some(o=>o.includes('FIRST')))
  fs.writeFileSync(path.join(sub,'release-fixture.txt'),'READY')
  const result=await promise
  assert.equal(approval.detail,cmd)
  assert.equal(approval.cwd,sub)
  assert.equal(approval.timeoutSeconds,85)
  assert(approval.risk.includes('不是操作系统沙箱'))
  assert(result.startsWith('退出码 1\n'),result.slice(0,180))
  assert(result.includes('EXPECTED-ERROR'))
  assert(result.toLowerCase().includes(sub.toLowerCase()))
})
test('denial prevents execution and path traversal rejected before asking',async()=>{
  const root=fixture()
  let calls=0
  const result=await runTerminal(root,{command:"Set-Content 'denied.txt' 'MUST-NOT-WRITE'"},async()=>{calls++;return false},signal())
  assert(result.includes('用户拒绝'));assert.equal(calls,1)
  assert(!fs.existsSync(path.join(root,'denied.txt')))
  await assert.rejects(runTerminal(root,{command:'Write-Output "BAD"',cwd:'..'},async()=>{calls++;return true},signal()))
  assert.equal(calls,1)
})
test('approval rechecks directory identity and stops if replaced',async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  await assert.rejects(runTerminal(root,{command:"Set-Content 'bad.txt' 'BAD'",cwd:'sub'},async()=>{
    fs.renameSync(sub,path.join(root,'original'));fs.mkdirSync(sub);return true
  },signal()),/审批期间工作目录已变更/)
  assert(!fs.existsSync(path.join(sub,'bad.txt')))
})
test('terminal keeps known credential env out and caps output',{timeout:90000},async()=>{
  const root=fixture()
  const key='MANBO_P4_FAKE_KEY',prior=process.env[key];process.env[key]='FAKE-SENTINEL'
  try{
    // A leaked sentinel would be at the END of the rolling output, so
    // truncation cannot accidentally make the isolation assertion pass.
    const cmd="Write-Output ('x' * 22000); if ($env:MANBO_P4_FAKE_KEY) { Write-Output $env:MANBO_P4_FAKE_KEY }"
    const result=await start(root,{command:cmd,timeoutSeconds:65}).promise
    assert(result.startsWith('退出码 0\n'),result.slice(0,180))
    assert(!result.includes('FAKE-SENTINEL'))
    assert(result.includes('较早输出已截断'))
    assert(result.length<terminalOutputLimit+100)
  }finally{if(prior===undefined)delete process.env[key];else process.env[key]=prior}
})
test('actual timeout records unknown outcome and prevents remaining script',{timeout:85000},async()=>{
  const root=fixture()
  // Allow cold PowerShell startup, then ensure our real command was running
  // before its runtime deadline. A start failure must not masquerade as a pass.
  const out=await start(root,{command:"Write-Output 'STARTED'; Start-Sleep -Seconds 120; Set-Content 'late.txt' 'BAD'",timeoutSeconds:55}).promise
  assert(out.startsWith('已超时'),out.slice(0,180))
  assert(out.includes('STARTED'))
  assert(out.includes('结果未知'))
  assert(!fs.existsSync(path.join(root,'late.txt')))
})
test('abort after approval before launch does not execute',async()=>{
  const root=fixture(),controller=new AbortController()
  const out=await runTerminal(root,{command:"Set-Content 'never.txt' 'BAD'"},async()=>{controller.abort();return true},controller.signal)
  assert(out.includes('命令未启动'))
  assert(!fs.existsSync(path.join(root,'never.txt')))
})
test('real abort kills the running PowerShell process tree',{timeout:160000},async()=>{
  const root=fixture(),controller=new AbortController()
  // Windows hosted cold starts have taken 22–28s for ONE PowerShell.
  // This fixture starts TWO. Allow their real startup within the approved
  // command's existing 120s upper limit, then verify both live PIDs.
  // None of the waits below substitutes a successful assertion.
  const childScript="Set-Content -LiteralPath 'child-ready.txt' -Value $PID -Encoding Ascii; Start-Sleep -Seconds 150; Set-Content -LiteralPath 'child-late.txt' -Value 'BAD'"
  const child=Buffer.from(childScript,'utf16le').toString('base64')
  const command=[
    "Set-Content -LiteralPath 'parent-ready.txt' -Value $PID -Encoding Ascii",
    "$child=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','"+child+"') -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru",
    "Set-Content -LiteralPath 'child-spawned.txt' -Value $child.Id -Encoding Ascii",
    "Start-Sleep -Seconds 160"
  ].join('; ')
  const began=performance.now(),readyBy=Date.now()+100000
  const {promise}=start(root,{command,timeoutSeconds:120},async()=>true,{},controller)
  let exited=false
  promise.then(()=>exited=true,()=>exited=true)
  const marker=async(name,label)=>{
    const pid=await until(()=>{
      assert(!exited,'PowerShell exited before '+label)
      try{
        const value=fs.readFileSync(path.join(root,name),'utf8').trim()
        const pid=Number(value)
        return /^\d+$/.test(value)&&Number.isSafeInteger(pid)&&pid>0&&processExists(pid)?pid:0
      }catch(e){if(e.code==='ENOENT'||e.code==='EBUSY')return 0;throw e}
    },Math.max(0,readyBy-Date.now()),label)
    console.log('PowerShell '+label+' at '+Math.round(performance.now()-began)+'ms')
    return pid
  }
  const parentPid=await marker('parent-ready.txt','parent readiness')
  const spawnedPid=await marker('child-spawned.txt','child launch')
  const childPid=await marker('child-ready.txt','descendant readiness')
  assert.equal(childPid,spawnedPid,'ready PID must match the exact Start-Process child')
  assert.notEqual(parentPid,childPid)
  assert(processExists(parentPid)&&processExists(childPid),'both processes must be live at cancellation')
  controller.abort()
  const result=await promise
  assert(result.startsWith('已终止'));assert(result.includes('结果未知'))
  await until(()=>!processExists(parentPid)&&!processExists(childPid),25000,'parent and descendant process exit')
  assert(!fs.existsSync(path.join(root,'child-late.txt')))
})
