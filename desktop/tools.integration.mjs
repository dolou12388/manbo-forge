import {test,afterEach} from 'node:test'
import assert from 'node:assert/strict'
import {execute} from './tools.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const fixtures=[]
afterEach(async()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  for(const {dir,controller,pending} of fixtures.splice(0)){
    controller.abort()
    await Promise.allSettled([...pending])
    if(path.dirname(dir).toLowerCase()!==base.toLowerCase()||!path.basename(dir).startsWith('manbo-tools-'))throw Error('test cleanup outside fixture')
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:15,retryDelay:100})
  }
})
function fixture(){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'manbo-tools-')))
  const controller=new AbortController()
  const pending=new Set(); fixtures.push({dir,controller,pending})
  const file=path.join(dir,'demo.txt')
  const run=(name,args,approve)=>{
    const result=execute(dir,name,args,approve,controller.signal)
    pending.add(result);result.then(()=>pending.delete(result),()=>pending.delete(result));return result
  }
  const write=approve=>run('write_file',{path:'demo.txt',content:'新内容'},approve)
  const shell=(command,approve)=>run('run_terminal',{command,timeoutSeconds:65},approve)
  return {dir,controller,file,run,write,shell}
}
test('reject file and command without side effects',async()=>{
  const {file,write,shell}=fixture()
  assert((await write(()=>false)).includes('拒绝'))
  assert((await shell('Set-Content demo.txt test',()=>false)).includes('拒绝'))
  assert(!fs.existsSync(file))
})
test('show diff before approved update and read back',async()=>{
  const {file,run,write}=fixture()
  fs.writeFileSync(file,'原内容','utf8')
  await write(a=>{
    assert(a.detail.includes('-原内容'))
    assert(a.detail.includes('+新内容'))
    return true
  })
  assert.equal(await run('read_file',{path:'demo.txt'}),'新内容')
})
test('stale approval cannot overwrite an intervening edit',async()=>{
  const {file,write}=fixture()
  fs.writeFileSync(file,'old')
  await assert.rejects(write(()=>{fs.writeFileSync(file,'manual');return true}),/变更/)
  assert.equal(fs.readFileSync(file,'utf8'),'manual')
})
test('reject traversal, alternate streams, device and credential paths',async()=>{
  const {run}=fixture()
  for(const p of ['../other','C:\\abc','test:stream','nul.txt','.env','.git/config','..\\target'])
    await assert.rejects(run('write_file',{path:p,content:'x'},()=>true))
})
test('approved PowerShell uses selected folder and no API key env',{timeout:90000},async()=>{
  const {shell,dir}=fixture()
  const names=['MANBO_API_KEY','MANBO_IMAGE_API_KEY']
  const prior=names.map(n=>[n,process.env[n]])
  for(const n of names)process.env[n]='SYNTHETIC-FIXTURE'
  try{
    const result=await shell('if ($env:MANBO_IMAGE_API_KEY -or $env:MANBO_API_KEY) {throw "credential"}; (Get-Location).Path; Write-Output "成功"',a=>a.kind==='shell')
    assert(result.includes('退出码 0'),result.slice(0,180))
    assert(result.toLowerCase().includes(dir.toLowerCase()))
    assert(result.includes('成功'))
  }finally{
    for(const [n,value] of prior){if(value===undefined)delete process.env[n];else process.env[n]=value}
  }
})
test('abort invalidates outstanding approval',async()=>{
  const {controller,file,write}=fixture()
  await assert.rejects(write(()=>{controller.abort();return true}))
  assert(!fs.existsSync(file))
})
