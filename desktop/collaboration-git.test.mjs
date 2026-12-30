import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {collaborationSetup,enabled,requireEnabled,installPortable} from './collaboration-git.mjs'
import {git} from './worker-space.mjs'

const options={skip:process.platform!=='win32'||!/^D:\\/i.test(os.tmpdir())}
function fixture(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'config-')),root=path.join(temp,'project')
  fs.mkdirSync(root)
  const p={id:'project',root},db={key:'fixture',profile:'test',projects:[p]}
  let approved=false,durable=true
  const setup=collaborationSetup({database:()=>db,scope:()=>1,idle:()=>true,confirm:async()=>({response:approved?1:0}),temp:()=>temp,save:async()=>durable,update(){}})
  const act=(type,id)=>setup.control(type,{scope:1,projectId:p.id,id})
  const put=(name,data)=>fs.writeFileSync(path.join(root,name),data,'utf8')
  return {root,temp,db,p,put,setup,act,allow:()=>{approved=true},fail:()=>{durable=false}}
}
test('decline never creates a repository, approval is local and bound to the project',options,async()=>{
  const {root,db,p,put,setup,act,allow}=fixture()
  put('说明.txt','hello');put('.env','fixture');put('.gitignore','private.txt\n');put('private.txt','ignored')
  put('password.txt','fixture');put('config.json','{"api_key":"fixture-only"}')
  fs.mkdirSync(path.join(root,'dist'));put('dist/app.js','output')
  await act('collaborationEnable')
  assert.throws(()=>requireEnabled(db,p.id))
  allow()
  await act('collaborationEnable')
  const plan=setup.view().gitSetup
  assert.deepEqual(plan.files.sort(),['.gitignore','说明.txt'])
  assert.ok(!fs.existsSync(path.join(root,'.git')))
  await act('collaborationConfirm',plan.id)
  assert.ok(enabled(db,p))
  assert.equal(await git(root,'remote'),'')
  assert.equal(await git(root,'show','HEAD:说明.txt'),'hello')
  assert.equal(await git(root,'ls-tree','-r','--name-only','-z','HEAD'),'.gitignore\0说明.txt\0')
  await assert.rejects(act('collaborationConfirm',plan.id))
  db.profile='other'
  assert.ok(!enabled(db,p))
  put('说明.txt','dirty')
  const head=await git(root,'rev-parse','HEAD')
  await act('collaborationEnable')
  assert.ok(enabled(db,p))
  assert.equal(await git(root,'rev-parse','HEAD'),head)
  assert.equal(fs.readFileSync(path.join(root,'说明.txt'),'utf8'),'dirty')
})
test('stale file list, cancellation and failed persistence leave collaboration off',options,async()=>{
  const {db,p,root,put,act,setup,allow,fail}=fixture()
  allow()
  await act('collaborationEnable')
  const old=setup.view().gitSetup.id
  put('changed.txt','new')
  await assert.rejects(act('collaborationConfirm',old),/已变化/)
  assert.ok(!fs.existsSync(path.join(root,'.git')))
  await act('collaborationEnable')
  const cancelled=setup.view().gitSetup.id
  await act('collaborationCancel',cancelled)
  await assert.rejects(act('collaborationConfirm',cancelled))
  await act('collaborationEnable')
  fail()
  await assert.rejects(act('collaborationConfirm',setup.view().gitSetup.id),/未保存/)
  assert.ok(!enabled(db,p))
})
test('invalid download never starts an executable',options,async()=>{
  const {temp}=fixture()
  const dir=path.join(temp,'private-git')
  await assert.rejects(installPortable(dir,async()=>new Response('invalid')),/校验失败/)
  assert.ok(!fs.existsSync(dir))
})
