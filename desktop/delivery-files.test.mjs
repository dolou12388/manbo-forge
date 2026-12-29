import {test,expect,beforeEach,afterEach} from 'bun:test'
import {randomUUID,createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {EventEmitter} from 'node:events'
import {execute} from './tools.mjs'
import {storeChange} from './change-state.mjs'
import {keyProfile} from './runtime-state.mjs'
import {openFileAccess,excludesApplicationRoots} from './external-files.mjs'
import {deliveryList,deliveryTarget,planCommandOutputs,recordExport,exportTurns,confirmedWritePaths} from './delivery-files.mjs'
import {performDelivery,windowsOpenWith} from './delivery-open.mjs'
let db,s,id,m,p,base,root,external,allowed
const hash=b=>createHash('sha256').update(b).digest('hex'),alive=()=>allowed
const live=()=>({db,s,alive}),get=()=>deliveryList(db,s,id,alive)
async function write(name,content){
  await execute(root,'write_file',{path:name,content},async()=>true,new AbortController().signal,{fileAccess:openFileAccess(root,[name],alive),checkpoint:r=>{r.originTurnId=id;storeChange(db,s,r);return true}})
  const r=s.changes.at(-1);m.tools.push({name:'write_file',callId:m.tools.length+1,phase:'completed',decision:'allowed',changeId:r.id});return r
}
beforeEach(()=>{
  base=fs.mkdtempSync(path.join(os.tmpdir(),'forge-delivery-'));root=path.join(base,'workspace');external=path.join(base,'other')
  fs.mkdirSync(root);fs.mkdirSync(external);allowed=true
  id=randomUUID();m={role:'assistant',turnId:id,runState:'succeeded',tools:[]}
  s={id:randomUUID(),root,projectId:randomUUID(),messages:[{role:'user',turnId:id},m]}
  db={key:'offline-fixture-key',profile:keyProfile('offline-fixture-key'),projects:[{id:s.projectId,root}],sessions:[s],active:s.id};p=n=>path.join(root,n)
})
afterEach(()=>{if(path.dirname(base)===os.tmpdir()&&path.basename(base).startsWith('forge-delivery-'))fs.rmSync(base,{recursive:true,force:true})})
test('original Unicode and spaces, multiple created or updated; incomplete/changed/foreign/forged not actionable',async()=>{
  expect(get()).toEqual([]);const r=await write('交付 文件.md','one');fs.writeFileSync(p('已存在.txt'),'before');await write('已存在.txt','after')
  expect(get().map(x=>x.path).sort()).toEqual([p('已存在.txt'),p('交付 文件.md')].sort());m.runState='running';expect(get()).toEqual([])
  expect(confirmedWritePaths(db,s,id,r.id,alive)).toEqual([p('交付 文件.md')]);m.runState='succeeded'
  const row=get().find(x=>x.name.endsWith('md')),q={id:row.id,turnId:id};expect(deliveryTarget(db,s,q,alive).path).toBe(row.path)
  expect(()=>deliveryTarget(db,s,{...q,id:'file:///'+p('交付 文件.md')},alive)).toThrow()
  m.tools[0].decision='denied';expect(()=>deliveryTarget(db,s,q,alive)).toThrow();m.tools[0].decision='allowed'
  const orig=db.active;db.active=randomUUID();expect(()=>deliveryTarget(db,s,q,alive)).toThrow();db.active=orig
  const prof=db.profile;db.profile='user-other';expect(get()).toEqual([]);db.profile=prof
  fs.renameSync(row.path,row.path+'.old');fs.writeFileSync(row.path,'one');expect(()=>deliveryTarget(db,s,q,alive)).toThrow()
})
test('left opens one inert exact target, right actions independently verified, no auto-launch for scripts; changed bytes fail',async()=>{
  await write('结果 复核.txt','ok');await write('run.cmd','echo demo')
  const calls=[],services={open:f=>{calls.push(['open',f]);return ''},copy:f=>calls.push(['copy',f]),reveal:f=>calls.push(['reveal',f]),openWith:f=>{calls.push(['choose',f]);return {cancelled:true}}}
  const q={id:get().find(x=>x.canOpen).id,turnId:id},unsafe={id:get().find(x=>!x.canOpen).id,turnId:id}
  expect(calls).toEqual([]);await performDelivery('open',q,live,services);expect(calls[0]).toEqual(['open',p('结果 复核.txt')])
  expect(await performDelivery('openWith',q,live,services)).toEqual({cancelled:true});await performDelivery('copy',q,live,services);await performDelivery('reveal',q,live,services)
  expect(calls.map(a=>a[0])).toEqual(['open','choose','copy','reveal'])
  await expect(performDelivery('open',unsafe,live,services)).rejects.toThrow();await expect(performDelivery('openWith',unsafe,live,services)).rejects.toThrow()
  await performDelivery('reveal',unsafe,live,services);fs.writeFileSync(p('结果 复核.txt'),'different');await expect(performDelivery('open',q,live,services)).rejects.toThrow();expect(calls.length).toBe(5)
})
test('terminal needs explicit bounded newly-created actual files, no old documents/printed targets/failed or other call',()=>{
  fs.writeFileSync(p('old.csv'),'prior');const prove=planCommandOutputs(db,s,['old.csv','导出 项目.csv','missing.txt'],alive)
  fs.writeFileSync(p('导出 项目.csv'),'1,2');const receipt=prove(id,3);expect(receipt.map(x=>x.path)).toEqual([p('导出 项目.csv')]);expect(get()).toEqual([])
  const t={name:'run_terminal',callId:3,phase:'completed',decision:'allowed',status:'已完成',deliveryOutputs:receipt};m.tools=[t]
  expect(get().map(r=>r.path)).toEqual([p('导出 项目.csv')]);t.callId=4;expect(get()).toEqual([]);t.callId=3;t.phase='unknown';expect(get()).toEqual([]);t.phase='completed';t.status='未成功';expect(get()).toEqual([])
  expect(()=>planCommandOutputs(db,s,['../outside','foo'],alive)).toThrow()
})
test('external receipt needs the same active grant; host app/storage/skills and their parents cannot be opened even under full access',async()=>{
  const f=path.join(external,'外部 文件.md');await write(f,'hi');expect(get().map(x=>x.path)).toEqual([f]);allowed=false;expect(get()).toEqual([])
  const secure=path.join(external,'fresh-store');fs.mkdirSync(secure);const denied=q=>excludesApplicationRoots(q,[secure])
  expect(()=>openFileAccess(root,[path.join(secure,'data.txt')],denied)).toThrow();expect(()=>openFileAccess(root,[external],denied)).toThrow();expect(openFileAccess(root,[f],denied).resolve(f).path).toBe(f)
})
test('native save user-selected exact export; no rows for old/stale/different turn or unrelated account',()=>{
  const f=path.join(external,'手工 导出.pdf'),bytes=Buffer.from('mock PDF payload'),versionId=hash('version')
  fs.writeFileSync(f,bytes);const e={path:f,source:'generated',turnId:id,versionId,bytes:bytes.length,sha256:hash(bytes)}
  expect(recordExport(db,s,{...e,source:'user-supplied'})).toBe(false);expect(get()).toEqual([])
  expect(recordExport(db,s,e)).toBe(true);expect(exportTurns(s)).toEqual([id]);expect(get()[0].path).toBe(f)
  const req={turnId:id,id:get()[0].id};allowed=false;expect(deliveryTarget(db,s,req,alive).path).toBe(f)
  fs.writeFileSync(f,'changed');expect(()=>deliveryTarget(db,s,req,alive)).toThrow()
})
test('native Open With adapter passes pathname only as data; cancel never changes associations',async()=>{
  const f=p("一 '中文 文件.txt"),calls=[];const fake=(exe,args,opt)=>{calls.push({exe,args,opt});const ev=new EventEmitter();queueMicrotask(()=>ev.emit('exit',2));return ev}
  expect(await windowsOpenWith(f,'0',fake)).toEqual({cancelled:true});const {exe,args,opt}=calls[0]
  expect(path.isAbsolute(exe)).toBe(true);expect(opt.shell).toBe(false);expect(Buffer.from(opt.env.FORGE_PICK_FILE,'base64').toString('utf16le')).toBe(f)
  expect(Buffer.from(args.at(-1),'base64').toString('utf16le')).not.toContain(f)
})
