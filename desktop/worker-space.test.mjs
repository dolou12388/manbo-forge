import {applyFileChanges,prepareIntegration} from './file-changes.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {planSpace,materialize,spaceCurrent,recoverWorkers,inspectWorktree,removeCleanWorktree} from './worker-space.mjs'
import {graphRootSnapshot} from './advanced-team.mjs'

test('ambiguous dispatch is never replayed',()=>{
  const db={sessions:[{worker:{processStatus:'running'}}]}
  assert.equal(recoverWorkers(db),true)
  assert.equal(recoverWorkers(db),false)
  assert.equal(db.sessions[0].worker.processStatus,'unknown')
})
test('two managed worktrees leave dirty checkout intact', {skip:!/^D:\\/i.test(os.tmpdir()),timeout:30000},async()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'worker-'))
  const source=path.join(parent,'source')
  fs.mkdirSync(source)
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@localhost','-c','core.hooksPath=NUL',...args],{cwd:source,windowsHide:true})
  git('init','-q')
  const file=path.join(source,'contract.txt')
  fs.writeFileSync(file,'base','utf8')
  git('add','contract.txt')
  git('commit','-qm','base')
  fs.writeFileSync(file,'dirty','utf8')
  const plan=async()=>({source,sourceIdentity:graphRootSnapshot(source),...await planSpace(source,path.join(parent,'trees'),randomUUID())})
  const a=await plan()
  assert.equal(fs.existsSync(path.dirname(a.root)),false)
  await materialize(a)
  const b=await plan()
  await materialize(b)
  assert.equal(a.base,b.base)
  for(const w of [a,b]){
    assert.ok(spaceCurrent(w))
    assert.equal(fs.readFileSync(path.join(w.root,'contract.txt'),'utf8'),'base')
    assert.ok(!spaceCurrent({...w,root:source}))
  }
  assert.notEqual(a.branch,b.branch)
  assert.equal(fs.readFileSync(file,'utf8'),'dirty')
  fs.writeFileSync(path.join(source,'.env'),'fixture','utf8')
  git('add','-f','.env')
  git('commit','-qm','protected')
  await assert.rejects(plan,/受保护/)
})

test('integration freezes a chain of edits and waits for every approval', {skip:!/^D:\\/i.test(os.tmpdir())},async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'integration-'))
  const target=path.join(root,'target'),worker=path.join(root,'worker')
  for(const dir of [target,worker]){
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir,'old.txt'),'original','utf8')
  }
  const signal=new AbortController().signal,changes=[]
  for(const [name,content] of [['old.txt','first'],['new.txt','new'],['old.txt','final']]){
    const result=await applyFileChanges(worker,'write_file',{path:name,content},()=>true,signal,{})
    assert.equal(result.receipt.state,'applied')
    changes.push(result.receipt)
  }
  const plan=()=>prepareIntegration(target,worker,changes)
  const hooks={beforeEffects:()=>true}
  const untouched=()=>{
    assert.equal(fs.readFileSync(path.join(target,'old.txt'),'utf8'),'original')
    assert.ok(!fs.existsSync(path.join(target,'new.txt')))
  }
  const rejected=await plan().apply(a=>{untouched();return a.transaction.index===1},signal,hooks)
  assert.equal(rejected.receipt.state,'rejected')
  untouched()
  assert.throws(()=>prepareIntegration(target,worker,changes.slice(1)),/其他修改/)
  const applied=await plan().apply(a=>{untouched();assert.equal(a.transaction.total,2);return true},signal,hooks)
  assert.equal(applied.receipt.state,'applied')
  assert.equal(fs.readFileSync(path.join(target,'old.txt'),'utf8'),'final')
  assert.equal(fs.readFileSync(path.join(target,'new.txt'),'utf8'),'new')
})

test('cleanup blocks revoked confirmation, edits and ignored files', {skip:!/^D:\\/i.test(os.tmpdir()),timeout:30000},async()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'worker-'))
  const source=path.join(parent,'source')
  fs.mkdirSync(source)
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@localhost','-c','core.hooksPath=NUL',...args],{cwd:source,windowsHide:true})
  git('init','-q')
  const file=path.join(source,'contract.txt')
  fs.writeFileSync(file,'base','utf8')
  fs.writeFileSync(path.join(source,'.gitignore'),'ignored.tmp','utf8')
  git('add','contract.txt','.gitignore')
  git('commit','-qm','base')
  fs.writeFileSync(file,'dirty','utf8')
  const plan=async()=>({source,sourceIdentity:graphRootSnapshot(source),...await planSpace(source,path.join(parent,'trees'),randomUUID())})
  const a=await plan()
  assert.equal(fs.existsSync(path.dirname(a.root)),false)
  await materialize(a)
  const dir=path.dirname(a.root)
  Object.assign(a,{mode:'git',dispatch:path.basename(a.root)})
  const clean=await inspectWorktree(a,dir)
  assert.deepEqual(clean.issues,[])
  assert.equal(clean.bytes,15)
  await assert.rejects(inspectWorktree({...a,branch:'main'},dir))
  await assert.rejects(inspectWorktree(a,parent))
  const calls=[]
  const record=(...args)=>calls.push(args)
  await assert.rejects(removeCleanWorktree(a,dir,clean,()=>false,record))
  await removeCleanWorktree(a,dir,clean,()=>true,record)
  assert.deepEqual(calls,[[source,'worktree','remove','--',a.root]])
  fs.writeFileSync(path.join(a.root,'contract.txt'),'edit','utf8')
  assert.match((await inspectWorktree(a,dir)).issues.join(),/内容/)
  fs.writeFileSync(path.join(a.root,'contract.txt'),'base','utf8')
  fs.writeFileSync(path.join(a.root,'ignored.tmp'),'private','utf8')
  assert.match((await inspectWorktree(a,dir)).issues.join(),/忽略/)
  await assert.rejects(removeCleanWorktree(a,dir,clean,()=>true,record))
  assert.equal(calls.length,1)
  assert.ok(spaceCurrent(a))
})
