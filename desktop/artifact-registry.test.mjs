import {deliveryList} from './delivery-files.mjs'
import {createArtifactBroker} from './artifact-broker.mjs'
import {openExportVersion} from './artifact-presentation.mjs'
import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
import {restoreVersions,artifactCatalog,artifactLimits,captureAppliedArtifact,createPickedArtifact,readArtifactVersion,isArtifactVersionCurrent,stageStudioResult,studioMessageArtifacts,studioCapacity} from './artifact-registry.mjs'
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

test('export history opens the exact archived source and never substitutes latest, picked or foreign versions',async()=>{
  const {db,s}=fixture()
  await write(db,s,'report.md','first')
  const old=list(db,s)[0].versions[0]
  await write(db,s,'report.md','second')
  const opened=[]
  let items=list(db,s)
  const broker={list:async()=>({items}),open:async(sid,id,versionId)=>{
    expect(sid).toBe(s.id)
    opened.push(readArtifactVersion(db,s,{id,versionId},options).bytes.toString())
    return {ok:true}
  }}
  const open=(turn=old.turnId,active=true)=>openExportVersion(broker,s.id,turn,old.id,()=>active)
  expect(await open()).toEqual({ok:true})
  expect((await open('other')).error).toBeTruthy()
  expect((await open(old.turnId,false)).error).toBeTruthy()
  items=[{...items[0],source:'picked'}]
  expect((await open()).error).toBeTruthy()
  items=[]
  expect((await open()).error).toBeTruthy()
  expect(opened).toEqual(['first'])
})

test('restore requires two verified snapshots of the same scoped generated file',async()=>{
  const {db,s}=fixture()
  await write(db,s,'a.txt','first')
  await write(db,s,'a.txt','second')
  await write(db,s,'b.txt','other')
  const items=list(db,s),a=items.find(x=>x.name==='a.txt'),b=items.find(x=>x.name==='b.txt')
  const [latest,prior]=a.versions
  const current=readArtifactVersion(db,s,{id:a.id,versionId:latest.id},options)
  const inspect=(version=prior.id,digest=current.sha256)=>restoreVersions(db,s,a.id,version,digest,options)
  const back=inspect()
  expect(back.from).toBe(2)
  expect(back.to).toBe(1)
  expect(back.target.bytes.toString()).toBe('first')
  expect(()=>inspect(latest.id)).toThrow()
  expect(()=>inspect(b.latestVersionId)).toThrow()
  expect(()=>inspect(prior.id,'0'.repeat(64))).toThrow()
  const last=s.changes.find(r=>r.files.some(f=>f.path==='a.txt'&&f.after.sha256===current.sha256))
  delete last.files[0].artifactCapture.data
  expect(()=>inspect()).toThrow()
})

test.skipIf(process.platform!=='win32')('restore rechecks permission epoch, live job gate and owner after confirmation',async()=>{
  const {db,s}=fixture()
  await write(db,s,'note.txt','first')
  await write(db,s,'note.txt','second')
  const item=list(db,s)[0],p={id:item.id,versionId:item.versions[1].id}
  let epoch=0,allowed=true,key='original',onConfirm
  const broker=createArtifactBroker({
    current:()=>({db,s,key,...options}),host:()=>null,protectedRoots:()=>[],
    canRestore:()=>allowed,restoreEpoch:()=>epoch,
    dialog:async()=>{onConfirm();return {response:1}}
  })
  for(const change of [()=>epoch++,()=>{allowed=false},()=>{key='other'}]){
    allowed=true
    onConfirm=change
    await expect(broker.perform('restore',s.id,p)).rejects.toThrow()
    expect(fs.readFileSync(path.join(s.root,'note.txt'),'utf8')).toBe('second')
  }
},30000)

test('a generated HTML card pins only its own captured version and never matches by filename',async()=>{
  const {db,s}=fixture()
  await write(db,s,'report.html','<p>Original</p>')
  const m=s.messages.at(-1)
  m.tools[0].decision='allowed'
  const original=list(db,s)[0].versions[0]
  const card=()=>deliveryList(db,s,m.turnId,()=>true)[0]
  expect(card().previewId).toBe(original.id)
  expect(card().canOpen).toBe(false)
  await write(db,s,'report.html','<p>Another turn</p>')
  expect(card().previewId).toBe(original.id)
  expect(card().previewId).not.toBe(list(db,s)[0].latestVersionId)
  delete s.changes[0].files[0].artifactCapture.data
  expect(card().previewId).toBeUndefined()
  m.tools[0].decision='denied'
  expect(card()).toBeUndefined()
})

test('paged reads recheck the exact picked version and scope on every request',async()=>{
  const {db,s}=fixture()
  put(s,'large.log','row\n'.repeat(42000)+'match772')
  let live=true
  const broker=createArtifactBroker({
    current:()=>live?{db,s,key:'session',...options}:null,host:()=>null,
    dialog:async()=>({canceled:false,filePaths:[path.join(s.root,'large.log')]})
  })
  const catalog=await broker.perform('pick',s.id)
  const file=catalog.items.find(i=>i.id===catalog.selectedId)
  const p={id:file.id,versionId:file.latestVersionId,page:1,query:'match772',hit:1}
  const result=await broker.perform('text',s.id,p)
  expect(result.preview.firstLine).toBe(42001)
  expect(result.preview.text).toBe('match772')
  await expect(broker.perform('text','other',p)).rejects.toThrow()
  put(s,'large.log','different')
  await expect(broker.perform('text',s.id,p)).rejects.toThrow()
  live=false
  await expect(broker.perform('text',s.id,p)).rejects.toThrow()
})

import {readSiteFile,resolveHtmlPath} from './artifact-registry.mjs'

test('H live HTML capability follows same-name edits, not a moved file; only scoped site resources are readable',async()=>{
  const {db,s}=fixture(),dir=path.join(s.root,'中文目录');fs.mkdirSync(dir)
  const name='中文目录/工作台.html',file=path.join(dir,'工作台.html'),js=path.join(dir,'页面.js')
  await write(db,s,name,'<!doctype html><title>原始页面</title>')
  const item=list(db,s).find(v=>v.path===name),resolve=()=>resolveHtmlPath(db,s,item.id,options)
  expect(resolve()).toBe(file);const readLive=(n='工作台.html',probe=false)=>readSiteFile(db,s,resolve(),n,options.secrets,{probe})
  const first=readLive().revision,initial=read(db,s,item).toString()
  fs.writeFileSync(js,'document.title="交互"')
  expect(readLive('页面.js').mime).toBe('text/javascript')
  fs.writeFileSync(path.join(dir,'字体.woff2'),Buffer.from('test font'))
  expect(readLive('字体.woff2').mime).toBe('font/woff2')
  expect(()=>readLive('../账户.html')).toThrow();expect(()=>readLive('不存在.css')).toThrow('找不到文件')
  fs.writeFileSync(path.join(dir,'hidden.js'),db.key)
  expect(()=>readLive('hidden.js')).toThrow()
  fs.utimesSync(file,new Date(0),new Date(0));expect(readLive().revision).not.toBe(first)
  fs.writeFileSync(file+'.new','<h1>当前</h1>');fs.renameSync(file+'.new',file)
  expect(readLive().bytes.toString()).toContain('当前');expect(read(db,s,item).toString()).toBe(initial)
  const picked=pick(db,s,name);fs.writeFileSync(file+'.new','<h1>另一个版本</h1>');fs.renameSync(file+'.new',file)
  expect(resolveHtmlPath(db,s,picked.id,{...options,picked:[picked]})).toBe(file)
  fs.renameSync(file,file+'.moved');expect(resolve).toThrow('找不到文件')
  expect(list(db,s).find(v=>v.id===item.id)).toBeUndefined()
  db.active=randomUUID();expect(resolve).toThrow()
})
