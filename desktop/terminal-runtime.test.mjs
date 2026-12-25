import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {runTerminal,terminalOutputLimit} from './terminal-runtime.mjs'

const dirs=[]
function fixture(){
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-p4-terminal-')))
  dirs.push(root);return root
}
afterEach(()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  for(const root of dirs.splice(0)){
    if(path.dirname(root).toLowerCase()!==base.toLowerCase()||!path.basename(root).startsWith('manbo-p4-terminal-'))throw Error('test cleanup outside fixture')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,ms=3000){
  const deadline=Date.now()+ms
  while(Date.now()<deadline){if(fn())return;await wait(40)}
  throw Error('fixture wait timed out')
}
const signal=()=>new AbortController().signal

test('terminal confirms exact command, cwd and timeout; real output arrives before completion',async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  const cmd="Write-Output 'FIRST'; Start-Sleep -Milliseconds 800; Write-Output (Get-Location).Path; Write-Error 'EXPECTED-ERROR'"
  let approval,finished=false
  const outputs=[]
  const running=runTerminal(root,{command:cmd,cwd:'sub',timeoutSeconds:8},async a=>{approval=a;return true},signal(),{onOutput:o=>outputs.push(o)}).finally(()=>finished=true)
  await until(()=>outputs.some(o=>o.includes('FIRST')))
  expect(finished).toBe(false)
  const result=await running
  expect(approval.detail).toBe(cmd)
  expect(approval.cwd).toBe(sub)
  expect(approval.timeoutSeconds).toBe(8)
  expect(approval.risk).toContain('不是操作系统沙箱')
  expect(result.startsWith('退出码 1\n')).toBe(true)
  expect(result).toContain('EXPECTED-ERROR')
  expect(result.toLowerCase()).toContain(sub.toLowerCase())
},12000)
test('denial prevents execution and path traversal rejected before asking',async()=>{
  const root=fixture()
  let calls=0
  const result=await runTerminal(root,{command:"Set-Content 'denied.txt' 'MUST-NOT-WRITE'"},async()=>{calls++;return false},signal())
  expect(result).toContain('用户拒绝');expect(calls).toBe(1)
  expect(fs.existsSync(path.join(root,'denied.txt'))).toBe(false)
  await expect(runTerminal(root,{command:'Write-Output "BAD"',cwd:'..'},async()=>{calls++;return true},signal())).rejects.toThrow()
  expect(calls).toBe(1)
})
test('approval rechecks directory identity and stops if replaced',async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  await expect(runTerminal(root,{command:"Set-Content 'bad.txt' 'BAD'",cwd:'sub'},async()=>{
    fs.renameSync(sub,path.join(root,'original'));fs.mkdirSync(sub);return true
  },signal())).rejects.toThrow('审批期间工作目录已变更')
  expect(fs.existsSync(path.join(sub,'bad.txt'))).toBe(false)
})
test('terminal keeps known credential env out and caps output',async()=>{
  const root=fixture()
  const key='MANBO_P4_FAKE_KEY',prior=process.env[key];process.env[key]='FAKE-SENTINEL'
  try{
    const result=await runTerminal(root,{command:"if ($env:MANBO_P4_FAKE_KEY) { Write-Output $env:MANBO_P4_FAKE_KEY }; Write-Output ('x' * 22000)"},async()=>true,signal())
    expect(result).not.toContain('FAKE-SENTINEL')
    expect(result).toContain('较早输出已截断')
    expect(result.length).toBeLessThan(terminalOutputLimit+100)
  }finally{if(prior===undefined)delete process.env[key];else process.env[key]=prior}
},10000)
test('actual timeout records unknown outcome and prevents remaining script',async()=>{
  const root=fixture()
  const out=await runTerminal(root,{command:"Write-Output 'STARTED'; Start-Sleep -Seconds 5; Set-Content 'late.txt' 'BAD'",timeoutSeconds:1},async()=>true,signal())
  expect(out.startsWith('已超时')).toBe(true)
  expect(out).toContain('结果未知')
  expect(fs.existsSync(path.join(root,'late.txt'))).toBe(false)
},10000)
test('abort after approval before launch does not execute',async()=>{
  const root=fixture(),controller=new AbortController()
  const out=await runTerminal(root,{command:"Set-Content 'never.txt' 'BAD'"},async()=>{controller.abort();return true},controller.signal)
  expect(out).toContain('命令未启动')
  expect(fs.existsSync(path.join(root,'never.txt'))).toBe(false)
})
test('real abort kills the running PowerShell process tree',async()=>{
  const root=fixture(),controller=new AbortController()
  // Synthetic descendant: signal that it is running, then attempt delayed write.
  const child=Buffer.from("Set-Content 'child-ready.txt' 'READY'; Start-Sleep -Seconds 4; Set-Content 'child-late.txt' 'BAD'",'utf16le').toString('base64')
  const command="Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','"+child+"') -WorkingDirectory (Get-Location).Path -WindowStyle Hidden; Start-Sleep -Seconds 20"
  const running=runTerminal(root,{command,timeoutSeconds:25},async()=>true,controller.signal)
  await until(()=>fs.existsSync(path.join(root,'child-ready.txt')),7000)
  controller.abort()
  const result=await running
  expect(result.startsWith('已终止')).toBe(true)
  expect(result).toContain('结果未知')
  await wait(4400)
  expect(fs.existsSync(path.join(root,'child-late.txt'))).toBe(false)
},18000)
