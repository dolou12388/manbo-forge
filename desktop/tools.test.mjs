import {test,expect} from 'bun:test'
import {execute} from './tools.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
function fixture(){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'manbo-tools-')))
  const controller=new AbortController()
  const file=path.join(dir,'demo.txt')
  const run=(name,args,approve)=>execute(dir,name,args,approve,controller.signal)
  const write=approve=>run('write_file',{path:'demo.txt',content:'新内容'},approve)
  const shell=(command,approve)=>run('run_terminal',{command},approve)
  return {dir,controller,file,run,write,shell}
}
test('reject file and command without side effects',async()=>{
  const {file,write,shell}=fixture()
  expect(await write(()=>false)).toContain('拒绝')
  expect(await shell('Set-Content demo.txt test',()=>false)).toContain('拒绝')
  expect(fs.existsSync(file)).toBe(false)
})
test('show diff before approved update and read back',async()=>{
  const {file,run,write}=fixture()
  fs.writeFileSync(file,'原内容','utf8')
  await write(a=>{
    expect(a.detail).toContain('-原内容')
    expect(a.detail).toContain('+新内容')
    return true
  })
  expect(await run('read_file',{path:'demo.txt'})).toBe('新内容')
})
test('stale approval cannot overwrite an intervening edit',async()=>{
  const {file,write}=fixture()
  fs.writeFileSync(file,'old')
  await expect(write(()=>{fs.writeFileSync(file,'manual');return true})).rejects.toThrow('变更')
  expect(fs.readFileSync(file,'utf8')).toBe('manual')
})
test('reject traversal, alternate streams, device and credential paths',async()=>{
  const {run}=fixture()
  for(const p of ['../other','C:\\abc','test:stream','nul.txt','.env','.git/config','..\\target'])
    await expect(run('write_file',{path:p,content:'x'},()=>true)).rejects.toThrow()
})
test('approved PowerShell uses selected folder and no API key env',async()=>{
  const {shell,dir}=fixture()
  const result=await shell('if ($env:MANBO_IMAGE_API_KEY -or $env:MANBO_API_KEY) {throw "credential"}; (Get-Location).Path; Write-Output "成功"',a=>a.kind==='shell')
  expect(result).toContain('退出码 0')
  expect(result).toContain(dir)
  expect(result).toContain('成功')
},12000)
test('abort invalidates outstanding approval',async()=>{
  const {controller,file,write}=fixture()
  await expect(write(()=>{controller.abort();return true})).rejects.toThrow()
  expect(fs.existsSync(file)).toBe(false)
})
