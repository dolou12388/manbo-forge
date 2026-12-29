import {test,expect,beforeEach,afterEach} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {execute} from './tools.mjs'
import {openFileAccess,fileTargets,receiptAccess,matchesExternalFileApproval} from './external-files.mjs'
import {externalGuide} from './external-guidance.mjs'
import {GuidanceTurn} from './guidance-runtime.mjs'
import {applyFileChanges,undoFileChange,prepareTurnRollback,applyTurnRollback,verifyTurnRollback} from './file-changes.mjs'
import {storeChange,matchingChange} from './change-state.mjs'
import {permissionDecision} from './permission-policy.mjs'
import {TaskRegistry} from './task-registry.mjs'

let base,root,other,f,live,session,scope,db,guidance,signal,log
const yes=async()=>true
function lease(args,name){return openFileAccess(root,fileTargets(name,args),()=>live,undefined,scope)}
function run(name,args,extra={}){
  const access=lease(args,name)
  return execute(root,name,args,yes,signal,{fileAccess:access,checkpoint:r=>{storeChange(db,session,r);log.push(r.state);return true},...extra})
}
function guard(){return live}
beforeEach(()=>{
  base=fs.mkdtempSync(path.join(os.tmpdir(),'forge-external-'));root=path.join(base,'project');other=path.join(base,'other')
  for(const p of [root,other])fs.mkdirSync(p)
  f=path.join(other,'验收 文件.md');fs.writeFileSync(f,'before');live=true
  session={id:'session',root,projectId:'project'};scope={root,profile:'device:test',sessionId:session.id,projectId:session.projectId,policyVersion:2}
  db={profile:scope.profile,sessions:[session],projects:[{id:session.projectId,root}],active:session.id};guidance=new GuidanceTurn({session,catalog:{skills:[]}})
  signal=new AbortController().signal;log=[]
})
afterEach(()=>{if(path.basename(base).startsWith('forge-external-')&&path.dirname(base)===os.tmpdir())fs.rmSync(base,{recursive:true,force:true})})
test('default rejects native absolute paths, active lease reads/lists/searches real Unicode file and only exact targets',async()=>{
  await expect(execute(root,'read_file',{path:f},yes,signal,{grant:scope})).rejects.toThrow()
  expect(await run('read_file',{path:f})).toBe('before')
  expect(await run('list_files',{path:other})).toContain('验收 文件.md')
  expect(await run('search_files',{mode:'text',query:'before',path:other})).toContain('验收 文件.md')
  const access=lease({path:f},'read_file')
  await expect(execute(root,'read_file',{path:path.join(other,'x.md')},yes,signal,{fileAccess:access})).rejects.toThrow()
  live=false;await expect(execute(root,'read_file',{path:f},yes,signal,{fileAccess:access})).rejects.toThrow()
})
test('no traversal, ADS, protected names, hardlinks, links, drive aliases or root grants',()=>{
  const alias=path.join(base,'alias');fs.symlinkSync(other,alias,'junction')
  for(const n of [path.join(alias,'foo.md'),other+'\\..\\other\\a.md',f+':stream',path.join(other,'.env'),path.parse(other).root,other+'\\CON.txt']){
    expect(()=>openFileAccess(root,[n],guard)).toThrow()
  }
  const hard=path.join(other,'hard.md');fs.linkSync(f,hard);expect(()=>openFileAccess(root,[hard],guard)).toThrow()
})
test('external changes stay in original account/session; native path sealed, read/edit undo and conflict preserved',async()=>{
  await run('edit_file',{path:f,oldText:'before',newText:'after'})
  const r=session.changes[0];expect(fs.readFileSync(f,'utf8')).toBe('after')
  expect(r.files[0].path).toBe(f);expect(r.files[0].externalParent.length).toBeGreaterThan(4);expect(r.files[0].externalGuidance.length).toBe(64)
  expect(matchingChange(db,session,r)).toBe(true);expect(matchingChange({...db,profile:'foreign'},session,r)).toBe(false)
  expect(r.root).toBe(root);expect(log).toContain('applied')
  await expect(undoFileChange(root,r,yes,signal)).rejects.toThrow();expect(fs.readFileSync(f,'utf8')).toBe('after')
  const restored=await undoFileChange(root,r,yes,signal,{externalAlive:guard,checkpoint:u=>{storeChange(db,session,u);return true}})
  expect(restored.receipt.state).toBe('applied');expect(r.state).toBe('undone');expect(fs.readFileSync(f,'utf8')).toBe('before')
  await run('write_file',{path:f,content:'second'});fs.writeFileSync(f,'third');await expect(undoFileChange(root,session.changes.at(-1),yes,signal,{externalAlive:guard})).rejects.toThrow()
  expect(fs.readFileSync(f,'utf8')).toBe('third')
})
test('mixed patch checks all targets, rejects stale parent for missing leaf on undo; exact revert of unchanged disk',async()=>{
  const extra=path.join(other,'新 文件.md'),edits=[{path:'inside.md',operation:'create',newText:'local'},{path:extra,operation:'create',newText:'outside'}]
  await run('apply_patch',{edits});const original=session.changes[0]
  const prep=prepareTurnRollback(root,[original],guard),r=await applyTurnRollback(prep,yes,signal)
  expect(r.receipt.state).toBe('applied');expect(r.receipt.root).toBe(root);expect(fs.existsSync(extra)).toBe(false);expect(fs.existsSync(path.join(root,'inside.md'))).toBe(false)
  expect(verifyTurnRollback(root,r.receipt,[],guard)).toBe(true)
  const replacement=path.join(base,'old');fs.renameSync(other,replacement);fs.mkdirSync(other)
  expect(()=>verifyTurnRollback(root,r.receipt,[],guard)).toThrow()
})
test('revocation after preparing the actual IO but before physical write; forged consent has no power',async()=>{
  let owner
  const access=lease({path:f},'write_file'),ask=async i=>{
    expect(matchesExternalFileApproval(i,scope)).toBe(true);expect(matchesExternalFileApproval({...i},scope)).toBe(false)
    expect(matchesExternalFileApproval(i,{...scope,profile:'other'})).toBe(false)
    expect(permissionDecision({grant:scope,scope,info:i}).auto).toBe(true)
    expect(permissionDecision({grant:{...scope,policyVersion:1},scope,info:i}).auto).toBe(false)
    return true
  }
  const checkpoint=r=>{owner=r;if(r.files.some(f=>f.state==='writing'))live=false;return true}
  await expect(applyFileChanges(root,'write_file',{path:f,content:'blocked'},ask,signal,{fileAccess:access,checkpoint})).rejects.toThrow()
  expect(owner.state).toBe('conflict');expect(fs.readFileSync(f,'utf8')).toBe('before')
})
test('external AGENTS follows directory chain, reserves real grant, changing instruction invalidates write and historical undo',async()=>{
  fs.writeFileSync(path.join(other,'AGENTS.md'),'External docs rules.')
  const args={path:f,content:'after'},access=lease(args,'write_file'),g=externalGuide(guidance,'write_file',args,access)
  expect(g.review(true).blocked).toBe(true);expect(g.review(true).blocked).toBe(false);expect(g.stillReviewed()).toBe(true)
  fs.writeFileSync(path.join(other,'AGENTS.md'),'Changed.');expect(g.stillReviewed()).toBe(false)
  await run('write_file',args);fs.writeFileSync(path.join(other,'AGENTS.md'),'Changed again.')
  await expect(undoFileChange(root,session.changes[0],yes,signal,{externalAlive:guard})).rejects.toThrow()
})
test('old receipts remain relative; fake historical absolute receipts rejected and identical content replaced is conflict',async()=>{
  await run('write_file',{path:'local.md',content:'x'});const old=session.changes[0]
  expect(old.files[0].externalParent).toBeUndefined();expect((await undoFileChange(root,old,yes,signal)).receipt.state).toBe('applied')
  expect(()=>receiptAccess(root,[{files:[{path:f}]}],guard)).toThrow()
  await run('write_file',{path:f,content:'new'});const r=session.changes[1]
  fs.renameSync(f,f+'.old');fs.writeFileSync(f,'new');await expect(undoFileChange(root,r,yes,signal,{externalAlive:guard})).rejects.toThrow()
})
test('an external write takes the global write lease against parallel projects',()=>{
  const pool=new TaskRegistry(),a=pool.add({id:'a',session:{root}}),b=pool.add({id:'b',session:{root:other}})
  expect(pool.acquire(a,{kind:'file',external:true})).toBe(true);expect(pool.acquire(b,{kind:'file'})).toBe(false)
  pool.finish(a);expect(pool.acquire(b,{kind:'file'})).toBe(true)
})
