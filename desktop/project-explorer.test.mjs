import {test,expect} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {openProjectDirectory} from './project-explorer.mjs'

const scope='scope-A',req={id:'b',scope}
const run=(projects,request=req,key='user')=>openProjectDirectory({key,projects},scope,request,()=>{throw Error('unexpected OS call')})
test('renderer passes account scope and an unambiguous visible project ID only',async()=>{
  const p={id:'b',root:'bad'}
  for(const [rows,r,key] of [
    [[p],req,''],[[p],{...req,scope:'old'}],[[p],{...req,path:'ignored'}],
    [[p],{...req,id:'other'}],[[p,p],req],[[{...p,archived:true}],req],
    [[{...p,automatic:true}],req],[[p],{id:'b'}],[[p],'b'],[[],req]
  ])await expect(run(rows,r,key)).rejects.toThrow('项目已变化')
})
test.skipIf(process.platform!=='win32')('only canonical existing local folders open; no session or filesystem changes',async()=>{
  const temp=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'forge-sidebar-'))
  const rootA=path.join(temp,'Alpha'),rootB=path.join(temp,'中文 项目 & Review'),file=path.join(temp,'file.txt'),link=path.join(temp,'alias')
  try{
    fs.mkdirSync(rootA);fs.mkdirSync(rootB);fs.writeFileSync(file,'fixture');fs.symlinkSync(rootB,link,'junction')
    const projects=[{id:'a',root:rootA},{id:'b',root:rootB}],db={key:'fixture',projects,active:'session-A'}
    const calls=[];await openProjectDirectory(db,scope,req,d=>{calls.push(d);return ''})
    expect(calls).toEqual([rootB]);expect(db.active).toBe('session-A')
    await expect(openProjectDirectory(db,scope,req,()=>Promise.resolve('native error'))).rejects.toThrow('无法在资源管理器')
    await expect(openProjectDirectory(db,scope,req,async()=>{throw Error('OS error')})).rejects.toThrow('无法在资源管理器')
    const ns=path.join(temp,'folder.{00000000-0000-0000-0000-000000000001}');fs.mkdirSync(ns)
    for(const bad of [file,link,path.join(temp,'removed'),ns,'https://example.invalid','shell:Downloads','\\\\host\\share',path.join(temp,'x')+'\\..\\Alpha'])
      await expect(run([{id:'b',root:bad}])).rejects.toThrow('项目目录不存在或无法安全访问')
  }finally{fs.rmSync(temp,{recursive:true,force:true})}
})
