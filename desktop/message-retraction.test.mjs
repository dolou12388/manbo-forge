import {test,expect} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {captureRetraction,sealRetraction,retractionView,buildRetractionPreview,confirmRetraction,dismissRetraction,normalizeRetractions} from './message-retraction.mjs'
import {keyProfile,makeNative} from './runtime-state.mjs'
import {applyFileChanges,undoFileChange} from './file-changes.mjs'
import {storeChange} from './change-state.mjs'
const tmp=fs.realpathSync.native(os.tmpdir())
const sig=()=>new AbortController().signal
function fixture(rootless=false){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(tmp,'manbo-retract-test-')))
  const root=rootless?'':path.join(base,'project');if(root)fs.mkdirSync(root)
  const key='synthetic-retraction-test-key',profile=keyProfile(key),id=randomUUID(),pId=root?randomUUID():null,prior=randomUUID()
  const s={id,projectId:pId,root,model:'fixture-model',title:'existing',messages:[{role:'user',turnId:prior,text:'PRIOR USER'},{role:'assistant',turnId:prior,text:'PRIOR ASSISTANT',runState:'succeeded',tools:[]}],
    changes:[],localEvents:[],recovery:[],contextUsage:{model:'fixture-model',used:123},imageDraft:[],documentDraft:[]}
  const db={key,profile,active:id,sessions:[s],projects:root?[{id:pId,root,archived:false}]:[],profiles:{},schedules:{}}
  const priorNative=makeNative(db,s,{info:{id:'fixture-native',metadata:{manboSession:id}},messages:[{type:'user',text:'prior native'}]},[])
  s.native=priorNative
  return {base,root,s,db,priorNative}
}
function clean(x){if(path.dirname(x.base).toLowerCase()!==tmp.toLowerCase()||!path.basename(x.base).startsWith('manbo-retract-test-')||fs.lstatSync(x.base).isSymbolicLink()||fs.realpathSync.native(x.base).toLowerCase()!==x.base.toLowerCase())throw Error('unsafe fixture cleanup');fs.rmSync(x.base,{recursive:true,force:true})}
const write=(x,p,t)=>fs.writeFileSync(path.join(x.root,p),t)
const read=(x,p)=>fs.readFileSync(path.join(x.root,p),'utf8')
const exists=(x,p)=>fs.existsSync(path.join(x.root,p))
function start(x,tools=[]){
  const turnId=randomUUID()
  expect(captureRetraction(x.db,x.s,turnId)).toBe(true)
  const u={role:'user',turnId,text:'LATEST PRIVATE USER'},a={role:'assistant',turnId,text:'latest response',runState:'succeeded',tools}
  x.s.messages.push(u,a);x.s.native=makeNative(x.db,x.s,{info:{id:'fixture-native',metadata:{manboSession:x.s.id}},messages:[...x.priorNative.data.messages,{type:'user',text:'LATEST PRIVATE USER'}]},[])
  x.s.contextUsage={model:'fixture-model',used:234}
  return {turnId,u,a}
}
async function change(x,a,name,args){
  const out=await applyFileChanges(x.root,name,args,async()=>true,sig(),{checkpoint:r=>{storeChange(x.db,x.s,r);return true}})
  if(out.receipt)a.tools.push({name,phase:'completed',decision:'allowed',changeId:out.receipt.id,output:out.text})
  else a.tools.push({name,phase:'completed',output:out.text})
  return out.receipt
}
const seal=(x,t)=>expect(sealRetraction(x.db,x.s,t.turnId)).toBe(true)
const preview=(x,t)=>buildRetractionPreview(x.db,x.s,{turnId:t.turnId})
function intent(p){const {turnId,revision,token}=p.view;return {turnId,revision,token}}
const confirm=(x,p,save=async()=>true)=>confirmRetraction({db:x.db,s:x.s,value:intent(p),preview:p.internal,save})
function diskWriter(x,fault=()=>false){
  let disk=structuredClone(x.db),calls=0
  return {save:async(durable,src=x.db)=>{expect(durable).toBe(true);calls++;if(fault(src,calls))return false;disk=structuredClone(src);return true},disk:()=>structuredClone(disk),calls:()=>calls}
}

test('one confirmed net transaction restores repeated edits, creation, deletion and known manually-undone file; prior native/draft/other session retained',async()=>{
  const x=fixture()
  try{
    write(x,'a.txt','A0');write(x,'c.txt','C0');write(x,'d.txt','D0')
    const other={id:randomUUID(),projectId:x.s.projectId,root:x.root,messages:[{role:'user',text:'other session'}]};x.db.sessions.push(other)
    // An earlier receipt and local context are not part of this turn.
    const earlier=await applyFileChanges(x.root,'write_file',{path:'prior.txt',content:'prior'},async()=>true,sig(),{checkpoint:r=>{storeChange(x.db,x.s,r);return true}})
    const priorChanges=structuredClone(x.s.changes),t=start(x)
    await change(x,t.a,'edit_file',{path:'a.txt',oldText:'A0',newText:'A1'})
    await change(x,t.a,'edit_file',{path:'a.txt',oldText:'A1',newText:'A2'})
    await change(x,t.a,'apply_patch',{edits:[{path:'new.txt',operation:'create',newText:'N'},{path:'c.txt',operation:'delete',oldText:'C0'}]})
    const d=await change(x,t.a,'edit_file',{path:'d.txt',oldText:'D0',newText:'D1'})
    seal(x,t)
    await undoFileChange(x.root,d,async()=>true,sig(),{checkpoint:r=>{storeChange(x.db,x.s,r);return true}})
    const p=preview(x,t)
    expect(p.view.files.map(f=>[f.path,f.operation])).toEqual([['a.txt','restore'],['new.txt','remove'],['c.txt','recreate']])
    expect(p.view.alreadyUndone).toBeGreaterThan(0);expect(p.view.files[0].diff).toContain('-A2');expect(p.view.files[0].diff).toContain('+A0')
    expect(read(x,'a.txt')).toBe('A2');expect(exists(x,'new.txt')).toBe(true);expect(exists(x,'c.txt')).toBe(false)
    const draft={id:'draft-retained'};x.s.imageDraft=[draft]
    const dsk=diskWriter(x),result=await confirm(x,p,dsk.save)
    expect(result.files).toBe(3);expect(read(x,'a.txt')).toBe('A0');expect(exists(x,'new.txt')).toBe(false);expect(read(x,'c.txt')).toBe('C0');expect(read(x,'d.txt')).toBe('D0');expect(read(x,'prior.txt')).toBe('prior')
    const s=x.db.sessions[0]
    expect(s.messages.map(m=>m.text)).toEqual(['PRIOR USER','PRIOR ASSISTANT'])
    expect(s.native).toEqual(x.priorNative);expect(s.contextUsage.used).toBe(123)
    expect(s.changes).toEqual(priorChanges);expect(s.retractJournal).toBeUndefined();expect(s.retractCheckpoint).toBeUndefined()
    expect(s.imageDraft).toEqual([draft]);expect(x.db.sessions[1]).toBe(other)
    expect(dsk.disk().sessions[0].messages.length).toBe(2);expect(earlier.receipt.state).toBe('applied')
  }finally{clean(x)}
})
test('exact preview token and external editor conflict abort whole operation, even same byte replacement',async()=>{
  const x=fixture()
  try{
    write(x,'a','A0');write(x,'b','B0')
    const t=start(x);await change(x,t.a,'apply_patch',{edits:[{path:'a',oldText:'A0',newText:'A1'},{path:'b',oldText:'B0',newText:'B1'}]});seal(x,t)
    const p=preview(x,t)
    await expect(confirmRetraction({db:x.db,s:x.s,value:{...intent(p),token:randomUUID()},preview:p.internal,save:async()=>true})).rejects.toThrow()
    const renamed=path.join(x.root,'b-old');fs.renameSync(path.join(x.root,'b'),renamed);write(x,'b','B1')
    await expect(confirm(x,p)).rejects.toThrow('冲突')
    expect(read(x,'a')).toBe('A1');expect(read(x,'b')).toBe('B1');expect(x.s.messages.length).toBe(4);expect(x.s.retractJournal).toBeUndefined()
    await expect(Promise.resolve().then(()=>preview(x,t))).rejects.toThrow()
  }finally{clean(x)}
})
test('rootless plain turn rollback retains exact native and user draft, no model request or workspace access',async()=>{
  const x=fixture(true)
  try{
    const t=start(x,[{name:'web_search',phase:'completed',status:'已完成'}]);seal(x,t)
    expect(retractionView(x.db,x.s).available).toBe(true)
    const p=preview(x,t);expect(p.view.files).toEqual([]);expect(p.view.warning).toContain('已')
    const dsk=diskWriter(x);await confirm(x,p,dsk.save)
    expect(dsk.calls()).toBe(1);expect(x.db.sessions[0].native).toEqual(x.priorNative);expect(x.db.sessions[0].messages.length).toBe(2)
  }finally{clean(x)}
})
test('scope, pending/old/unknown/scheduled/unsafe external actions and post-compaction are blocked, known denied external tool safe',()=>{
  const x=fixture()
  try{
    const t=start(x,[{name:'run_terminal',phase:'completed',decision:'allowed'}]);seal(x,t)
    expect(retractionView(x.db,x.s).reason).toContain('外部操作')
    expect(()=>preview(x,t)).toThrow()
    t.a.tools=[{name:'call_mcp_tool',phase:'not_executed',decision:'denied'}];seal(x,t)
    expect(retractionView(x.db,x.s).available).toBe(true)
    const owner=x.db.profile;x.db.profile=keyProfile('other');expect(retractionView(x.db,x.s).available).toBe(false);x.db.profile=owner
    x.db.schedules[owner]=[{id:'time',sessionId:x.s.id}];expect(retractionView(x.db,x.s).reason).toContain('定时');expect(()=>preview(x,t)).toThrow();delete x.db.schedules[owner]
    x.s.contextHistory=[{runId:randomUUID(),reason:'manual'}];expect(()=>preview(x,t)).toThrow('上下文');delete x.s.contextHistory
    x.s.messages.push({role:'user',turnId:randomUUID(),text:'newer'});expect(()=>preview(x,t)).toThrow();x.s.messages.pop()
    expect(retractionView(x.db,x.s,{busy:true}).available).toBe(false)
    x.s.archived=true;expect(retractionView(x.db,x.s).available).toBe(false);x.s.archived=false
    delete x.s.retractCheckpoint;expect(retractionView(x.db,x.s).reason).toContain('检查点')
  }finally{clean(x)}
})
test('first durable journal save failure is before any filesystem write and leaves old transcript',async()=>{
  const x=fixture()
  try{
    write(x,'a','A0');const t=start(x);await change(x,t.a,'edit_file',{path:'a',oldText:'A0',newText:'A1'});seal(x,t)
    const p=preview(x,t),disk=diskWriter(x,(_src,calls)=>calls===1)
    await expect(confirm(x,p,disk.save)).rejects.toThrow()
    expect(read(x,'a')).toBe('A1');expect(x.s.messages.length).toBe(4);expect(x.s.retractJournal).toBeUndefined()
    expect(disk.disk().sessions[0].messages.length).toBe(4)
  }finally{clean(x)}
})
test('final encrypted commit failure after exact restoration retains messages and complete journal; cold explicit finalize only removes messages',async()=>{
  const x=fixture()
  try{
    write(x,'a','A0');const t=start(x);await change(x,t.a,'edit_file',{path:'a',oldText:'A0',newText:'A1'});seal(x,t)
    const p=preview(x,t),disk=diskWriter(x,src=>src!==x.db)
    await expect(confirm(x,p,disk.save)).rejects.toThrow('消息保存失败')
    expect(read(x,'a')).toBe('A0');expect(x.s.messages.length).toBe(4);expect(x.s.retractJournal.receipt.state).toBe('applied')
    const cold=disk.disk();expect(normalizeRetractions(cold)).toBe(true)
    const s=cold.sessions[0],y={...x,db:cold,s}
    const identity=fs.lstatSync(path.join(x.root,'a')).ino
    expect(retractionView(cold,s).recovery).toBe('finalize')
    const plan=preview(y,t);expect(plan.view.recovery).toBe('finalize');expect(plan.view.files[0].diff).toBe('')
    const newDisk=diskWriter(y);await confirm(y,plan,newDisk.save)
    expect(newDisk.calls()).toBe(1);expect(fs.lstatSync(path.join(x.root,'a')).ino).toBe(identity)
    expect(cold.sessions[0].messages.length).toBe(2);expect(cold.sessions[0].native).toEqual(x.priorNative)
  }finally{clean(x)}
})
test('failed journal checkpoint midway never replays; cold unknown recovery explicitly keeps messages and existing files',async()=>{
  const x=fixture()
  try{
    write(x,'a','A0');write(x,'b','B0');const t=start(x)
    await change(x,t.a,'apply_patch',{edits:[{path:'a',oldText:'A0',newText:'A1'},{path:'b',oldText:'B0',newText:'B1'}]});seal(x,t)
    let fault=false
    const disk=diskWriter(x,src=>{const r=src.sessions[0].retractJournal?.receipt;if(!fault&&r?.state==='applying'&&r.files[0].state==='applied'){fault=true;return true}return false})
    await expect(confirm(x,preview(x,t),disk.save)).rejects.toThrow()
    expect(fault).toBe(true);expect(read(x,'a')).toBe('A0');expect(read(x,'b')).toBe('B1');expect(x.s.messages.length).toBe(4)
    const cold=disk.disk(),s=cold.sessions[0];normalizeRetractions(cold)
    const v=retractionView(cold,s);expect(v.recovery).toBe('unknown');expect(()=>buildRetractionPreview(cold,s,{turnId:t.turnId})).toThrow('未知')
    const y={...x,db:cold,s},newDisk=diskWriter(y)
    await dismissRetraction({db:cold,s,value:{turnId:t.turnId,revision:v.revision},save:newDisk.save})
    expect(cold.sessions[0].messages.length).toBe(4);expect(cold.sessions[0].retractCheckpoint).toBeUndefined();expect(cold.sessions[0].retractJournal).toBeUndefined()
    expect(cold.sessions[0].changes[0].state).toBe('undo_unknown')
    expect(read(x,'a')).toBe('A0');expect(read(x,'b')).toBe('B1')
  }finally{clean(x)}
})
test('missing canonical project permits exact owner metadata-only keep-history dismissal, never another restore or foreign access',async()=>{
  const x=fixture()
  try{
    write(x,'a','A0');const t=start(x);await change(x,t.a,'edit_file',{path:'a',oldText:'A0',newText:'A1'});seal(x,t)
    const disk=diskWriter(x,src=>src!==x.db)
    await expect(confirm(x,preview(x,t),disk.save)).rejects.toThrow('消息保存失败')
    const moved=path.join(x.base,'moved');fs.renameSync(x.root,moved)
    const v=retractionView(x.db,x.s,{workspaceAllowed:false})
    expect(v.recovery).toBe('unknown');expect(v.available).toBe(true);expect(v.reason).toContain('原工作区')
    expect(()=>buildRetractionPreview(x.db,x.s,{turnId:t.turnId},{workspaceAllowed:false})).toThrow()
    const owner=x.db.profile;x.db.profile=keyProfile('foreign')
    await expect(dismissRetraction({db:x.db,s:x.s,value:{turnId:t.turnId,revision:v.revision},save:async()=>true})).rejects.toThrow()
    x.db.profile=owner;const kept=diskWriter(x)
    await dismissRetraction({db:x.db,s:x.s,value:{turnId:t.turnId,revision:v.revision},save:kept.save})
    expect(x.db.sessions[0].messages.length).toBe(4);expect(x.db.sessions[0].native.data.messages.at(-1).text).toBe('LATEST PRIVATE USER')
    expect(x.db.sessions[0].retractJournal).toBeUndefined();expect(fs.existsSync(x.root)).toBe(false);expect(fs.readFileSync(path.join(moved,'a'),'utf8')).toBe('A0')
  }finally{clean(x)}
})

test('replacement text commits with rolled back history and unrelated file draft, or neither commits',async()=>{
 const x=fixture(true)
 try{
   const t=start(x);seal(x,t);const p=preview(x,t),replacement={id:randomUUID(),text:'edited text'}
   const prior=structuredClone(x.s.messages)
   x.s.documentDraft=[{id:'fixture-draft'}]
   await expect(confirmRetraction({db:x.db,s:x.s,value:intent(p),preview:p.internal,save:async()=>false,replacement})).rejects.toThrow()
   expect(x.s.messages).toEqual(prior);expect(x.s.pendingMessageEdit).toBeUndefined()
   const disk=diskWriter(x),fresh=preview(x,t)
   const r=await confirmRetraction({db:x.db,s:x.s,value:intent(fresh),preview:fresh.internal,save:disk.save,replacement})
   expect(r.session.messages).toEqual(prior.slice(0,2))
   expect(r.session.pendingMessageEdit.text).toBe('edited text')
   expect(r.session.documentDraft).toEqual([{id:'fixture-draft'}])
   expect(disk.disk().sessions[0].pendingMessageEdit).toEqual(r.session.pendingMessageEdit)
 }finally{clean(x)}
})
