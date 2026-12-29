import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {planSpace,materialize,spaceCurrent,recoverWorkers} from './worker-space.mjs'
import {graphRootSnapshot} from './advanced-team.mjs'

test('ambiguous dispatch is never replayed',()=>{
  const db={sessions:[{worker:{processStatus:'running'}}]}
  assert.equal(recoverWorkers(db),true)
  assert.equal(recoverWorkers(db),false)
  assert.equal(db.sessions[0].worker.processStatus,'unknown')
})
test('two managed worktrees leave dirty checkout intact', {skip:!/^D:\\/i.test(os.tmpdir())},async()=>{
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
