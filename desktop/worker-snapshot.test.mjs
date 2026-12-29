import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {graphRootSnapshot} from './advanced-team.mjs'
import {independentMode,planSnapshot,materializeSnapshot,freezeSnapshot,snapshotCurrent} from './worker-snapshot.mjs'

const options={skip:!/^D:\\/i.test(os.tmpdir())}
function fixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'snapshot-'))
  const source=path.join(dir,'project'),parent=path.join(dir,'spaces')
  fs.mkdirSync(path.join(source,'lib'),{recursive:true})
  const put=(relative,content)=>{
    const file=path.join(source,relative)
    fs.writeFileSync(file,content,'utf8')
    return file
  }
  const selected=put('lib/中文.txt','未提交修改')
  const plan=(files=[selected])=>({source,sourceIdentity:graphRootSnapshot(source),...planSnapshot(source,parent,randomUUID(),files)})
  return {dir,source,selected,put,plan}
}
test('plain snapshot copies selected UTF-8 and applicable guidance only',options,()=>{
  const {source,put,plan}=fixture()
  assert.equal(independentMode(source),'snapshot')
  put('AGENTS.md','parent');put('lib/AGENTS.md','local');put('ignored.txt','other');put('.env','fixture')
  const w=plan()
  assert.ok(!JSON.stringify(w).includes('未提交修改'))
  assert.ok(!fs.existsSync(w.root))
  materializeSnapshot(w,new AbortController().signal)
  assert.ok(snapshotCurrent(w))
  assert.deepEqual(fs.readdirSync(w.root).sort(),['AGENTS.md','lib'])
  assert.equal(fs.readFileSync(path.join(w.root,'lib/AGENTS.md'),'utf8'),'local')
  assert.equal(fs.readFileSync(path.join(w.root,'lib/中文.txt'),'utf8'),'未提交修改')
  const entries=[{path:'lib/中文.txt',bytes:Buffer.from('未提交修改')}]
  const check=freezeSnapshot(JSON.parse(JSON.stringify(w)),entries)
  assert.ok(check())
  assert.throws(()=>freezeSnapshot(w,[{path:'ignored.txt',bytes:Buffer.from('other')}]))
  put('AGENTS.md','changed')
  assert.throws(check)
  assert.ok(!fs.existsSync(path.join(source,'.git')))
})
test('reject redirection, protected paths, unsupported inputs and source changes',options,()=>{
  const {dir,source,put,plan,selected}=fixture()
  fs.mkdirSync(path.join(source,'node_modules'))
  const outside=path.join(dir,'outside.txt')
  fs.writeFileSync(outside,'outside','utf8')
  for(const bad of [outside,put('credentials.json','{}'),put('.env','fixture'),put('node_modules/file.js','a'),put('big.txt','x'.repeat(96*1024+1)),put('binary','\0')]){
    assert.throws(()=>plan([bad]))
  }
  assert.throws(()=>plan([]))
  const w=plan()
  put('lib/中文.txt','changed')
  assert.throws(()=>materializeSnapshot(w,new AbortController().signal))
  assert.ok(!fs.existsSync(w.root))
  const alias=path.join(source,'alias.txt')
  fs.linkSync(selected,alias)
  assert.throws(()=>plan([alias]))
})
