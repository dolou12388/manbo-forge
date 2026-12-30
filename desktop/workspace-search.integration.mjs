// Actual desktop regex broker regression. Execute in Electron's bundled
// Node/V8 (ELECTRON_RUN_AS_NODE=1), not JavaScriptCore's Bun test runner.
import {test,afterEach} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {searchWorkspace} from './workspace-search.mjs'

const dirs=[]
const base=fs.realpathSync.native(os.tmpdir())
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-regex-native-')))
  dirs.push(root)
  assert.equal(path.dirname(root).toLowerCase(),base.toLowerCase())
  return root
}
afterEach(async()=>{
  for(const root of dirs.splice(0)){
    assert.equal(path.dirname(root).toLowerCase(),base.toLowerCase())
    assert(path.basename(root).startsWith('manbo-regex-native-'))
    assert(!fs.lstatSync(root).isSymbolicLink())
    assert.equal(fs.realpathSync.native(root).toLowerCase(),root.toLowerCase())
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
  }
})

// The alternatives have exponentially many partitions of a long 'a' run;
// the final backreference makes them semantically distinct and rules out
// V8's non-backtracking regexp fallback. The final '!' makes every path fail.
// The line stays within production's input limit: this tests the actual
// Worker timeout, not rejection of an oversize line.
const query=String.raw`^(a|aa)+\1$`
const evil='a'.repeat(5000)+'!'
const options={mode:'regex',query,caseSensitive:false,path:'sample.txt'}
const watchdog='正则匹配时间过长，已安全中止'

test('Electron/V8 terminates a timed-out regex worker and preserves completed matches',{timeout:15000},async()=>{
  assert(process.versions.electron&&process.versions.v8,'Run the integration suite using Electron')
  const root=fixture()
  // Exactly one completed match in the first 128-line worker batch. The
  // next batch contains the expensive line, demonstrating the timeout was
  // not merely a slow worker startup or the global workspace time limit.
  const lines=['aaaa',...Array(127).fill('!'),evil]
  fs.writeFileSync(path.join(root,'sample.txt'),lines.join('\n'))
  let beats=0
  const pulse=setInterval(()=>{beats++},20)
  try{
    const result=await searchWorkspace(root,options)
    assert(result.includes('sample.txt:1:'),result)
    assert(result.includes('搜索结果 1 条'),result)
    assert(result.includes(watchdog+'（结果可能不完整）'),result)
    assert(!result.includes('正则跳过过长行'),result)
    assert(beats>0,'The main thread must remain responsive during search')
  }finally{clearInterval(pulse)}
  // Subsequent regex searches must work after the expensive worker is closed.
  fs.writeFileSync(path.join(root,'sample.txt'),'aaaa')
  const recovered=await searchWorkspace(root,options)
  assert(recovered.includes('sample.txt:1:'),recovered)
  assert(!recovered.includes(watchdog),recovered)
})

test('Electron/V8 cancels an in-flight regex search without waiting for its watchdog',{timeout:15000},async()=>{
  assert(process.versions.electron&&process.versions.v8,'Run the integration suite using Electron')
  const root=fixture()
  fs.writeFileSync(path.join(root,'sample.txt'),evil)
  const controller=new AbortController()
  const reason=Error('cancel native regex')
  const pending=searchWorkspace(root,options,controller.signal)
  const timer=setTimeout(()=>controller.abort(reason),60)
  try{
    await assert.rejects(pending,error=>error===reason)
  }finally{clearTimeout(timer)}
  fs.writeFileSync(path.join(root,'sample.txt'),'aaaa')
  const recovered=await searchWorkspace(root,options)
  assert(recovered.includes('sample.txt:1:'),recovered)
  assert(!recovered.includes(watchdog),recovered)
})

test('Electron/V8 accepts the observed leading (?i) regex through the bounded search worker',{timeout:15000},async()=>{
  assert(process.versions.electron&&process.versions.v8,'Run using Electron')
  const root=fixture()
  fs.writeFileSync(path.join(root,'compat.txt'),'Inspect\nPROJECT SKILL\nroutine\nother\n')
  const result=await searchWorkspace(root,{mode:'regex',query:'(?i)inspect|project skill|routine',caseSensitive:true})
  for(const n of [1,2,3])assert(result.includes('compat.txt:'+n+':'),result)
  assert(!result.includes('compat.txt:4:'),result)
  fs.writeFileSync(path.join(root,'compat.txt'),evil)
  const bounded=await searchWorkspace(root,{...options,path:'compat.txt',query:'(?i)'+options.query})
  assert(bounded.includes(watchdog+'（结果可能不完整）'),bounded)
})
