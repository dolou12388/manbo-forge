import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
import {artifactCatalog,artifactLimits,captureAppliedArtifact,createPickedArtifact,readArtifactVersion,isArtifactVersionCurrent,stageStudioResult,studioMessageArtifacts,studioCapacity} from './artifact-registry.mjs'
import {applyFileChanges,undoFileChange} from './file-changes.mjs'
import {storeChange} from './change-state.mjs'
import {keyProfile,viewSession} from './runtime-state.mjs'

const roots=[],tempBase=()=>fs.realpathSync.native(os.tmpdir())
const mk=()=>{const root=fs.realpathSync.native(fs.mkdtempSync(path.join(tempBase(),'manbo-p72-index-')));roots.push(root);return root}
afterEach(()=>{for(const root of roots.splice(0)){if(path.dirname(root)!==tempBase()||!path.basename(root).startsWith('manbo-p72-index-'))throw Error('fixture path');fs.rmSync(root,{recursive:true,force:true})}})
const put=(s,name,text)=>fs.writeFileSync(path.join(s.root,name),text)
const options={secrets:['synthetic-known-secret-value']}
function fixture(){
  const s={id:randomUUID(),projectId:randomUUID(),root:mk(),messages:[],changes:[],recovery:[],model:'fixture'}
  const key='offline-fixture-owner-key-72',profile=keyProfile(key)
  return {s,db:{key,profile,profiles:{},active:s.id,sessions:[s],projects:[{id:s.projectId,root:s.root,name:'Example',archived:false}]}}
}
async function change(db,s,name,args,{capture=true,allow=true,turn=randomUUID()}={}){
  const t={name,phase:'requested'}
  s.messages.push({role:'user',turnId:turn},{role:'assistant',turnId:turn,tools:[t],text:'',runState:'succeeded'})
  const {receipt}=await applyFileChanges(s.root,name,args,async()=>allow,new AbortController().signal,{checkpoint(r){
    storeChange(db,s,r);t.changeId=r.id;t.changeState=r.state
    if(capture&&r.state==='applied')captureAppliedArtifact(db,s,r,options)
    return true
  }})
  t.phase=allow?'completed':'not_executed'
  return receipt
}
const write=(d,s,name,content,opts)=>change(d,s,'write_file',{path:name,content},opts)
const list=(db,s,opts=options)=>artifactCatalog(db,s,opts).items
const read=(db,s,item,version=item.versions[0],opts=options)=>readArtifactVersion(db,s,{id:item.id,versionId:version.id},opts).bytes
const pick=(db,s,n)=>createPickedArtifact(db,s,path.join(s.root,n),options)

test('real scoped receipts: per-write order, UTF-8/BOM/CRLF snapshot bytes, restart and no raw payload on renderer view',async()=>{
  const {db,s}=fixture(),first='\uFEFFhello\r\n'
  put(s,'unrelated.txt','not generated');put(s,'report.md','baseline')
  await write(db,s,'report.md',first)
  const r=await change(db,s,'apply_patch',{edits:[{path:'report.md',operation:'replace',oldText:'hello',newText:'updated'},{path:'sample.txt',operation:'create',newText:'test file'}]})
  expect(r.files.every(f=>typeof f.artifactCapture?.data==='string')).toBe(true)
  const items=list(db,s),a=items.find(x=>x.name==='report.md')
  expect(items.map(x=>x.path).sort()).toEqual(['report.md','sample.txt'])
  expect(a.versions.map(v=>v.number)).toEqual([2,1]);expect(a.versions[0].state).toBe('snapshot')
  expect(read(db,s,a)).toEqual(Buffer.from(first.replace('hello','updated')))
  expect(read(db,s,a,a.versions[1])).toEqual(Buffer.from(first))
  expect(a.latestVersionId).toBe(a.versions[0].id)
  const reopened=JSON.parse(JSON.stringify(db)),session=reopened.sessions[0]
  expect(list(reopened,session)).toEqual(items);expect(read(reopened,session,a,a.versions[1])).toEqual(Buffer.from(first))
  expect(JSON.stringify(viewSession(session))).not.toContain('artifactCapture')
  for(const hidden of ['artifactCapture','identity','sha256','fixture-owner-key',s.root])expect(JSON.stringify(items)).not.toContain(hidden)
})
test('recovery admits only completed immutable studio image, never ordinary project files or new generation',async()=>{
  const {db,s}=fixture()
  await write(db,s,'stable.txt','data')
  const physical=list(db,s)[0]
  const id=randomUUID(),item={name:'manbo_image',callId:1,decision:'allowed',phase:'executing'},a={role:'assistant',turnId:id,tools:[item]}
  s.messages.push({role:'user',turnId:id},a)
  const [bytes]=syntheticPair()
  stageStudioResult(db,s,item,a,{bytes,sha256:createHash('sha256').update(bytes).digest('hex')});item.phase='completed'
  s.recovery=[id];const images=studioMessageArtifacts(db,s);expect(images).toHaveLength(1)
  expect(list(db,s).map(v=>v.source)).toEqual(['studio'])
  const i=images[0];expect(readArtifactVersion(db,s,{id:i.id,versionId:i.versionId}).bytes).toEqual(bytes)
  expect(isArtifactVersionCurrent(db,s,{id:i.id,versionId:i.versionId})).toBe(true)
  expect(()=>read(db,s,physical)).toThrow();expect(()=>createPickedArtifact(db,s,path.join(s.root,'stable.txt'))).toThrow()
  expect(()=>studioCapacity(db,s)).toThrow()
})
test('rejected/no-op and read-only tools, fabricated prose, arguments, receipts from another session never become artifacts',async()=>{
  const {db,s}=fixture()
  put(s,'manual.txt','manual');await write(db,s,'blocked.txt','blocked',{allow:false})
  await write(db,s,'manual.txt','manual')
  s.messages.at(-1).text='[Manual](manual.txt)';s.messages.at(-1).tools.push({phase:'completed',name:'read_file',output:'generated manual.txt',args:{path:'manual.txt'}})
  expect(list(db,s)).toHaveLength(0)
  const r=await write(db,s,'real.txt','stable')
  const info=list(db,s)[0],t=s.messages.at(-1).tools[0]
  expect(read(db,s,info).toString()).toBe('stable')
  t.phase='unknown';expect(list(db,s)).toHaveLength(0)
  t.phase='completed';r.scope.session=randomUUID();expect(list(db,s)).toHaveLength(0)
  r.scope.session=s.id;s.messages.at(-1).tools.push({...t});expect(list(db,s)).toHaveLength(0)
  s.messages.at(-1).tools.pop();s.changes.push(structuredClone(r));expect(list(db,s)).toHaveLength(0)
  expect(()=>read(db,s,info)).toThrow()
})
test('legacy writes: verified disk identity or exact successor pre-image, no reconstruction from model output',async()=>{
  const {db,s}=fixture()
  await write(db,s,'version.txt','v1',{capture:false});await write(db,s,'version.txt','v2',{capture:false})
  const a=list(db,s)[0];expect(a.versions.map(v=>v.state)).toEqual(['receipt','snapshot'])
  expect(read(db,s,a,a.versions[1]).toString()).toBe('v1')
  expect(read(db,s,a).toString()).toBe('v2')
  s.changes[1].files[0].before.data=Buffer.from('vX').toString('base64')
  expect(()=>read(db,s,a,a.versions[1])).toThrow()
  put(s,'version.txt','external')
  expect(()=>read(db,s,a)).toThrow()
  expect(()=>read(db,s,a,a.versions[1])).toThrow()
})
test('stored after-image remains historical, not an external edit; corrupted stored bytes and extraneous IPC fields rejected',async()=>{
  const {db,s}=fixture(),r=await write(db,s,'notes.md','from the agent')
  const a=list(db,s)[0],v=a.versions[0];put(s,'notes.md','later workspace text')
  expect(list(db,s)[0].versions).toHaveLength(1)
  expect(read(db,s,a).toString()).toBe('from the agent')
  expect(()=>readArtifactVersion(db,s,{id:a.id,versionId:v.id,path:'notes.md'})).toThrow()
  expect(()=>readArtifactVersion(db,s,{id:'notes.md',versionId:v.id})).toThrow()
  r.files[0].artifactCapture.data='%%%';expect(()=>read(db,s,a)).toThrow()
})
test('undo and retraction/recovery invalidate removed versions; stale scoped IDs rejected',async()=>{
  const {db,s}=fixture()
  const r1=await write(db,s,'notes.txt','first'),r2=await write(db,s,'notes.txt','second')
  const a=list(db,s)[0],old=a.versions[0]
  await undoFileChange(s.root,r2,async()=>true,new AbortController().signal,{checkpoint(r){storeChange(db,s,r);return true}})
  expect(r2.state).toBe('undone');const restored=list(db,s)[0]
  expect(restored.versions.map(v=>v.id)).toEqual([a.versions[1].id]);expect(read(db,s,restored).toString()).toBe('first')
  expect(()=>read(db,s,a,old)).toThrow()
  s.retractJournal={state:'pending'};expect(list(db,s)).toEqual([]);delete s.retractJournal
  s.messages.length=0;s.changes=[r1];expect(list(db,s)).toEqual([]);expect(()=>read(db,s,restored)).toThrow()
})
test('picked files require unforgeable in-memory handles, exact selected session/project/account, never appended to history',()=>{
  const {db,s}=fixture()
  put(s,'chosen.txt','manually selected');put(s,'other.txt','not selected')
  const p=pick(db,s,'chosen.txt'),o={...options,picked:[p]},a=list(db,s,o)[0]
  expect(a.source).toBe('picked');expect(a.versions[0].state).toBe('workspace')
  expect(read(db,s,a,a.versions[0],o).toString()).toBe('manually selected')
  expect(list(db,s)).toHaveLength(0);expect(list(db,s,{picked:[{...p}]})).toHaveLength(0)
  expect(()=>read(db,s,a)).toThrow()
  expect(JSON.stringify(s)).not.toContain('chosen.txt')
  const other={...s,id:randomUUID()};db.sessions.push(other);db.active=other.id
  expect(list(db,s,o)).toHaveLength(0);expect(list(db,other,o)).toHaveLength(0)
  db.active=s.id;db.projects[0].archived=true;expect(list(db,s,o)).toHaveLength(0)
  db.projects[0].archived=false;db.key='another-owner';expect(list(db,s,o)).toHaveLength(0)
})
test('picked current revision changes only for same regular file; stale selection cannot read replacement, link, or ignored bytes',()=>{
  const {db,s}=fixture()
  put(s,'picked.md','a');const p=pick(db,s,'picked.md'),opts={...options,picked:[p]}
  const a=list(db,s,opts)[0],old=a.versions[0]
  put(s,'picked.md','current data from user')
  const b=list(db,s,opts)[0]
  expect(b.id).toBe(a.id);expect(b.latestVersionId).not.toBe(old.id);expect(()=>read(db,s,a,old,opts)).toThrow()
  expect(read(db,s,b,b.versions[0],opts).toString()).toBe('current data from user')
  put(s,'.gitignore','picked.md\n');expect(list(db,s,opts)).toHaveLength(0);expect(()=>read(db,s,b,b.versions[0],opts)).toThrow()
  put(s,'.gitignore','');fs.renameSync(path.join(s.root,'picked.md'),path.join(s.root,'renamed.md'));put(s,'picked.md','replacement')
  expect(list(db,s,opts)).toHaveLength(0)
})
test('rejects protected filenames/content, ignored paths, hardlink and junction, cross-root picks, and oversize bytes',async()=>{
  const {db,s}=fixture(),outside=mk()
  fs.mkdirSync(path.join(s.root,'sub'));fs.writeFileSync(path.join(outside,'ref.txt'),'from outside')
  put(s,'inside.txt','ordinary');put(s,'.gitignore','sub/*.txt\n');put(s,'sub/excluded.txt','private')
  put(s,'secret-notes.md','sample');put(s,'bad.svg','not a supported image')
  fs.linkSync(path.join(s.root,'inside.txt'),path.join(s.root,'linked.txt'))
  fs.symlinkSync(outside,path.join(s.root,'connected'),'junction')
  for(const n of ['sub/excluded.txt','secret-notes.md','bad.svg','inside.txt','linked.txt','connected/ref.txt'])expect(()=>pick(db,s,n)).toThrow()
  expect(()=>createPickedArtifact(db,s,path.join(outside,'ref.txt'))).toThrow()
  put(s,'too-big.txt','');fs.truncateSync(path.join(s.root,'too-big.txt'),artifactLimits.text+1)
  expect(()=>pick(db,s,'too-big.txt')).toThrow()
  const r=await write(db,s,'notes.txt','synthetic-known-secret-value'),text='urlencoded: '+encodeURIComponent(db.key).replace('offline','%6fffline')
  const second=await write(db,s,'more.md',text)
  expect(r.files[0].artifactCapture).toEqual({v:1,blocked:true});expect(second.files[0].artifactCapture).toEqual({v:1,blocked:true})
  expect(list(db,s)).toHaveLength(0);expect(()=>pick(db,s,'notes.txt')).toThrow()
})
test('scope binds root/parent inode even when same-named workspace directory and files are recreated',async()=>{
  const {db,s}=fixture();fs.mkdirSync(path.join(s.root,'docs'))
  await write(db,s,'docs/report.txt','real');const a=list(db,s)[0],handle=pick(db,s,'docs/report.txt'),opts={picked:[handle]}
  fs.renameSync(path.join(s.root,'docs'),path.join(s.root,'moved'));fs.mkdirSync(path.join(s.root,'docs'));put(s,'docs/report.txt','different')
  expect(list(db,s,opts)).toHaveLength(0);expect(()=>read(db,s,a)).toThrow()
})
test('size/version budgets and oversize histories fail closed without arbitrary scans',async()=>{
  const {db,s}=fixture()
  for(let i=0;i<artifactLimits.versions+2;i++)await write(db,s,'bounded.txt','v'+i)
  const out=artifactCatalog(db,s,options),a=out.items[0];expect(out.truncated).toBe(true);expect(a.versions.length).toBe(artifactLimits.versions)
  expect(a.versions[0].number).toBe(artifactLimits.versions+2)
  s.messages.length=artifactLimits.messages+1;expect(artifactCatalog(db,s,options)).toEqual({items:[],truncated:true});expect(()=>read(db,s,a)).toThrow()
})
test('background approved writes enrich only their own journal, never grant cross-chat list or read',async()=>{
  const {db,s}=fixture(),other={...s,id:randomUUID(),messages:[],changes:[]}
  db.sessions.push(other);db.active=other.id
  const r=await write(db,s,'background.txt','done in first chat')
  expect(r.files[0].artifactCapture.data).toBe(Buffer.from('done in first chat').toString('base64'))
  expect(db.active).toBe(other.id);expect(list(db,other)).toEqual([]);expect(list(db,s)).toEqual([])
  db.active=s.id
  const a=list(db,s)[0],ref={id:a.id,versionId:a.latestVersionId}
  expect(isArtifactVersionCurrent(db,s,ref,options)).toBe(false)
  expect(read(db,s,a).toString()).toBe('done in first chat')
  expect(isArtifactVersionCurrent(db,s,ref,options)).toBe(true)
  expect(isArtifactVersionCurrent(db,s,ref,{secrets:['new-known-value']})).toBe(false)
  db.active=other.id
  expect(isArtifactVersionCurrent(db,s,ref,options)).toBe(false)
  expect(()=>read(db,s,a)).toThrow();expect(()=>read(db,other,a)).toThrow()
  db.active=s.id;s.messages=[];expect(isArtifactVersionCurrent(db,s,ref,options)).toBe(false)
})
test('metadata check never substitutes for the initial byte read; picked edits expire open view',()=>{
  const {db,s}=fixture();put(s,'local.txt','one')
  const handle=pick(db,s,'local.txt'),opts={...options,picked:[handle]},a=list(db,s,opts)[0],r={id:a.id,versionId:a.latestVersionId}
  expect(isArtifactVersionCurrent(db,s,r,opts)).toBe(false)
  read(db,s,a,a.versions[0],opts);expect(isArtifactVersionCurrent(db,s,r,opts)).toBe(true)
  put(s,'local.txt','different');expect(isArtifactVersionCurrent(db,s,r,opts)).toBe(false)
})
