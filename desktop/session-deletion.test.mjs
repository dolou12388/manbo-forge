import {test,expect} from 'bun:test'
import {createHash,randomBytes} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {sessionDeletionView,deleteSessionsLocally,reclaimDeletedSessionScopes} from './session-deletion.mjs'
import {ImageVault} from './attachments/vault.mjs'
import {DocumentVault} from './document-vault.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
import {imageScope} from './image-broker.mjs'
import {mutateProjectMemory,projectMemoryView,retrieveProjectMemory} from './project-memory.mjs'
const T=Date.parse('2026-12-25T00:00:00Z'),key='fixture-delete-owner',other='fixture-delete-foreign'
const hash=x=>createHash('sha256').update(x).digest('hex')
const profile=k=>'key-'+hash(k)
function fixture(){
  const s=(id,projectId,root,archived=false,updatedAt=T)=>({id,title:'Fixture '+id,projectId,root,archived,updatedAt,model:'fixture-model',messages:[],recovery:[],changes:[],localEvents:[],imageDraft:[],documentDraft:[]})
  const a=s('session-a','project-a','D:\\synthetic-a',true),b=s('session-b','project-a','D:\\synthetic-a',false,T+1),c=s('session-c','project-c','D:\\synthetic-c'),d=s('session-d',null,'',true,T+2)
  a.messages=[{role:'user',turnId:'turn-a',text:'old-chat-sentinel'},{role:'assistant',turnId:'turn-a',runState:'succeeded',text:'fixture',tools:[]}]
  a.native={scope:{profile:profile(key),session:a.id,root:a.root},data:{messages:[{text:'deleted native'}]}}
  a.imageDraft=[{id:'a'.repeat(64)}];a.documentDraft=[{id:'b'.repeat(64)}]
  b.native={data:{messages:[{text:'retained-native'}]}}
  const foreign=s('session-a','project-a','D:\\synthetic-a',true);foreign.native={data:{messages:['foreign-history']}}
  const db={key,profile:profile(key),active:b.id,models:['fixture-model'],projects:[{id:'project-a',root:a.root,archived:false,name:'A'},{id:'project-c',root:c.root,archived:true,name:'C'}],sessions:[a,b,c,d],profiles:{[profile(other)]:{sessions:[foreign],projects:[]}},schedules:{},projectMemory:{},imageScopeLedger:[imageScope(profile(key),a),imageScope(profile(other),foreign)],documentScopeLedger:[]}
  return {db,a,b,c,d,foreign}
}
const single=(db,id)=>({scope:'session',id,count:1,revision:sessionDeletionView(db).revision})
const batch=db=>{const x=sessionDeletionView(db);return {scope:'archived',ids:x.archivedIds,count:x.archivedCount,revision:x.revision}}
function mock(db,{first=true,second=true,purge=true}={}){
  const writes=[],calls=[]
  const vault=kind=>({async purgeDeletedScope(scope){calls.push({kind,scope});return purge}})
  const args={db,save:async(_flush,candidate=db)=>{writes.push(JSON.parse(JSON.stringify(candidate)));return writes.length===1?first:second},imageVault:vault('image'),documentVault:vault('doc'),now:T+7}
  return {writes,calls,args}
}
test('batch strict actual archived set; preserve archived project-only child, active session, other owner, and independent memory',async()=>{
  const {db,a,b,c,d,foreign}=fixture()
  const row=mutateProjectMemory(db,b,'memorySave',{kind:'fact',title:'历史决策',content:'Synthetic project recall',source:{type:'session',sessionId:a.id,turnId:'turn-a'},revision:0},[key],T).entries[0]
  mutateProjectMemory(db,b,'memoryEnable',{enabled:true,revision:1},[key],T)
  expect(retrieveProjectMemory(db,b,'历史决策',[key]).refs[0]?.id).toBe(row.id)
  const priorProjects=JSON.stringify(db.projects),priorOther=JSON.stringify(db.profiles),mem=JSON.stringify(db.projectMemory)
  const m=mock(db)
  expect(sessionDeletionView(db).archivedIds).toEqual([a.id,d.id])
  const deleted=await deleteSessionsLocally({...m.args,action:'deleteArchivedSessions',value:batch(db)})
  expect(deleted.ids).toEqual([a.id,d.id]);expect(deleted.cleanupPending).toBe(0);expect(db.active).toBe(b.id)
  expect(db.sessions).toEqual([b,c]);expect(db.sessions[0].native.data.messages[0].text).toBe('retained-native')
  expect(JSON.stringify(db.projects)).toBe(priorProjects);expect(JSON.stringify(db.profiles)).toBe(priorOther);expect(JSON.stringify(db.projectMemory)).toBe(mem)
  expect(projectMemoryView(db,b,[key]).entries[0].sourceValid).toBe(false);expect(retrieveProjectMemory(db,b,'历史决策',[key]).refs).toEqual([])
  expect(m.calls.length).toBe(4);expect(m.calls.every(x=>x.scope===imageScope(db.profile,a)||x.scope===imageScope(db.profile,d))).toBe(true)
  expect(db.imageScopeLedger).toEqual([imageScope(profile(other),foreign)])
  expect(db.sessionDeletionCleanup).toEqual([])
  expect(JSON.stringify(m.writes[0])).not.toContain('deleted native')
  expect(m.writes[0].sessionDeletionCleanup).toHaveLength(2)
})
test('explicit stale, count, scope, IDs, replay, identity and archived-only rejects without any write',async()=>{
  const {db,a,b,c,d}=fixture(),m=mock(db)
  for(const value of [
    {...single(db,a.id),count:2},{...single(db,a.id),scope:'archived'},{...single(db,a.id),path:'D:\\anything'},{...single(db,a.id),id:'foreign'},
    {...single(db,a.id),revision:'no'},{...single(db,a.id),id:'../danger'}
  ])await expect(deleteSessionsLocally({...m.args,action:'deleteSession',value})).rejects.toThrow()
  for(const value of [
    {...batch(db),ids:[a.id,b.id]},{...batch(db),ids:[a.id,c.id]},{...batch(db),ids:[a.id,a.id]},{...batch(db),count:1,ids:[a.id]},
    {...batch(db),ids:[a.id,d.id,'unknown'],count:3},{...batch(db),scope:'session'},{...batch(db),count:0,ids:[]}
  ])await expect(deleteSessionsLocally({...m.args,action:'deleteArchivedSessions',value})).rejects.toThrow()
  const saved=batch(db)
  a.archived=false;await expect(deleteSessionsLocally({...m.args,action:'deleteArchivedSessions',value:saved})).rejects.toThrow()
  a.archived=true;const v=single(db,a.id);db.key=other
  expect(sessionDeletionView(db).available).toBe(false)
  await expect(deleteSessionsLocally({...m.args,action:'deleteSession',value:v})).rejects.toThrow()
  expect(m.writes).toEqual([]);expect(m.calls).toEqual([])
})
test('all running/pending guards and any linked schedule must block; malformed history fails closed',async()=>{
  const {db,a,b}=fixture(),m=mock(db),del=()=>deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,a.id)})
  db.schedules[db.profile]=[{id:'plan-a',sessionId:a.id,enabled:false,history:[]}]
  expect(sessionDeletionView(db).blockedIds).toContain(a.id);await expect(del()).rejects.toThrow('定时任务')
  db.schedules[db.profile][0].history={invalid:true};expect(sessionDeletionView(db).available).toBe(false);await expect(del()).rejects.toThrow()
  db.schedules[db.profile]=[]
  b.messages=[{role:'assistant',runState:'running',tools:[]}];expect(sessionDeletionView(db).busy).toBe(true);await expect(del()).rejects.toThrow()
  b.messages=[{role:'assistant',runState:'succeeded',tools:{bad:true}}];expect(sessionDeletionView(db).busy).toBe(true);await expect(del()).rejects.toThrow()
  b.messages={invalid:true};expect(sessionDeletionView(db).busy).toBe(true);await expect(del()).rejects.toThrow()
  b.messages=[];await expect(deleteSessionsLocally({...m.args,busy:true,action:'deleteSession',value:single(db,a.id)})).rejects.toThrow()
  expect(m.writes).toHaveLength(0);expect(m.calls).toHaveLength(0)
})
test('active fallback picks visible latest, creates rootless when none, nonactive explicit delete leaves focus unchanged',async()=>{
  const {db,a,b,c,d}=fixture(),m=mock(db)
  const singleImplicit=await deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,c.id)})
  expect(singleImplicit.activeChanged).toBe(false);expect(db.active).toBe(b.id);expect(db.projects).toHaveLength(2)
  a.archived=false;d.archived=false
  const last=await deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,b.id)})
  expect(last.activeChanged).toBe(true);expect(db.active).toBe(d.id)
  await deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,d.id)});expect(db.active).toBe(a.id)
  await deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,a.id)})
  expect(db.sessions).toHaveLength(1);expect(db.sessions[0].root).toBe('');expect(db.sessions[0].projectId).toBeNull();expect(db.sessions[0].id).toBe(db.active);expect(db.projects).toHaveLength(2)
})
test('first durable save observes detached candidate and failure preserves all exact live references; no vault invoked',async()=>{
  const {db,a}=fixture(),old=db.sessions,active=db.active,ledger=db.imageScopeLedger,original=JSON.stringify(db)
  let calls=0
  await expect(deleteSessionsLocally({db,action:'deleteSession',value:single(db,a.id),save:async(flush,candidate)=>{
    expect(flush).toBe(true);expect(db.sessions).toBe(old);expect(candidate.sessions).not.toContain(a);expect(candidate.sessionDeletionCleanup).toHaveLength(1);return false
  },imageVault:{purgeDeletedScope(){calls++}},documentVault:{purgeDeletedScope(){calls++}}})).rejects.toThrow('原会话及附件已保留')
  expect(db.sessions).toBe(old);expect(db.active).toBe(active);expect(db.imageScopeLedger).toBe(ledger);expect(JSON.stringify(db)).toBe(original);expect(calls).toBe(0)
})
test('second durable save or cleanup failure never resurrects deleted session; retry only known retired scopes and no live foreign',async()=>{
  const {db,a,b,foreign}=fixture(),m=mock(db,{second:false})
  const r=await deleteSessionsLocally({...m.args,action:'deleteSession',value:single(db,a.id)})
  expect(r.cleanupPending).toBe(1);expect(db.sessions.includes(a)).toBe(false);expect(db.sessionDeletionCleanup).toHaveLength(1)
  expect(sessionDeletionView(db).pendingCleanupCount).toBe(1)
  const retired=imageScope(db.profile,a),live=imageScope(db.profile,b),foreignScope=imageScope(profile(other),foreign)
  db.sessionDeletionCleanup.push({v:1,scope:live,image:true,document:true},{v:1,scope:foreignScope,image:true,document:true},{v:1,scope:'../bad',image:true,document:true})
  const replay=JSON.parse(JSON.stringify(db)),calls=[]
  const vault={async purgeDeletedScope(scope){calls.push(scope);return true}}
  const cleanup=await reclaimDeletedSessionScopes(replay,vault,vault)
  expect(calls).toEqual([retired,retired]);expect(cleanup.pending).toBe(2);expect(replay.sessions.map(x=>x.id)).not.toContain(a.id)
  expect(replay.sessionDeletionCleanup.map(x=>x.scope)).toEqual([live,foreignScope])
  // Missing/malformed live profile prevents all subsequent reclamation.
  replay.profiles[profile(other)].sessions=null
  calls.length=0;await reclaimDeletedSessionScopes(replay,vault,vault);expect(calls).toEqual([])
  const second=fixture(),m2=mock(second.db,{purge:false})
  const denied=await deleteSessionsLocally({...m2.args,action:'deleteSession',value:single(second.db,second.a.id)})
  expect(denied.cleanupPending).toBe(1);expect(second.db.sessions).not.toContain(second.a)
})
function fakeStorage(){
  const records=new Map()
  return {async isAsyncEncryptionAvailable(){return true},async encryptStringAsync(value){const bytes=randomBytes(32);records.set(bytes.toString('hex'),value);return bytes},
    async decryptStringAsync(bytes){const result=records.get(bytes.toString('hex'));if(!result)throw Error('damaged fixture');return {result}}}
}
test('actual D: vault cleanup removes historical/draft and recent pending ciphertext only in deleted scope, no traversal/link or unrelated files',async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),'manbo-delete-unit-'))
  try{
    const {db,a,b}=fixture(),ss=fakeStorage(),iRoot=path.join(root,'images'),dRoot=path.join(root,'docs')
    const images=new ImageVault({directory:iRoot,safeStorage:ss,normalize:async(info,mime)=>{const item={width:info.width,height:info.height,mime,data:info.clean.toString('base64')};return {full:item,thumb:item}}})
    const docs=new DocumentVault({directory:dRoot,safeStorage:ss,parse:async()=>({kind:'text',sections:[{label:'Text',text:'Synthetic fixture'}],warnings:[],truncated:false})})
    const [p,q]=syntheticPair(),scopeA=imageScope(db.profile,a),scopeB=imageScope(db.profile,b)
    const ia=await images.import(scopeA,{bytes:p,mime:'image/png'}),ib=await images.import(scopeB,{bytes:q,mime:'image/png'})
    const historicalScope=imageScope(db.profile,{...a,root:'D:\\synthetic-old-root',projectId:'previous-project'}),oldRef=await images.import(historicalScope,{bytes:q,mime:'image/png'})
    db.imageScopeLedger.push(historicalScope)
    const da=await docs.import(scopeA,{bytes:Buffer.from('Synthetic'),name:'source.txt'}),dd=await docs.import(scopeB,{bytes:Buffer.from('Sibling'),name:'source.txt'})
    a.imageDraft=[ia];a.documentDraft=[da];b.imageDraft=[ib];b.documentDraft=[dd]
    const iDir=path.join(iRoot,hash('manbo-attachments-v1\0'+scopeA)),dDir=path.join(dRoot,hash('manbo-documents-v1\0'+scopeA))
    const tmpId='12345678-1234-1234-1234-123456789abc'
    await fs.mkdir(path.join(iDir,'.pending-'+tmpId));await fs.writeFile(path.join(iDir,'.pending-'+tmpId,'full.bin'),'temporary synthetic')
    await fs.writeFile(path.join(dDir,'.pending-'+tmpId),'temporary synthetic')
    const external=path.join(root,'outside');await fs.mkdir(external);await fs.writeFile(path.join(external,'full.bin'),'protected external')
    // Directory junction rather than symlink; Windows can create it without
    // altering system policy. Never follow it or unlink its destination.
    const junction=path.join(iDir,'f'.repeat(64));await fs.symlink(external,junction,'junction')
    await fs.writeFile(path.join(dDir,'unrelated.txt'),'protected unrelated')
    const saved=[]
    const result=await deleteSessionsLocally({db,action:'deleteSession',value:single(db,a.id),save:async(_flush,candidate=db)=>{saved.push(JSON.stringify(candidate));return true},imageVault:images,documentVault:docs})
    expect(result.cleanupPending).toBe(1);expect(db.sessions).not.toContain(a)
    expect((await fs.readdir(iDir)).sort()).toEqual(['f'.repeat(64)])
    expect(await fs.readdir(dDir)).toEqual(['unrelated.txt'])
    expect(await fs.readFile(path.join(external,'full.bin'),'utf8')).toBe('protected external')
    await expect(images.preview(historicalScope,oldRef)).rejects.toThrow();expect(db.imageScopeLedger).not.toContain(historicalScope)
    expect((await images.preview(scopeB,ib)).bytes.length).toBeGreaterThan(0)
    expect((await docs.preview(scopeB,dd)).sections.length).toBe(1)
    await expect(images.preview(scopeA,ia)).rejects.toThrow();await expect(docs.preview(scopeA,da)).rejects.toThrow()
    // Remove only the test-created foreign entries, then retry exactly scopeA.
    await fs.unlink(junction);await fs.unlink(path.join(dDir,'unrelated.txt'))
    const again=await reclaimDeletedSessionScopes(db,images,docs)
    expect(again.pending).toBe(0);expect(db.sessionDeletionCleanup).toEqual([])
    await expect(fs.stat(iDir)).rejects.toThrow();await expect(fs.stat(dDir)).rejects.toThrow()
    expect(await fs.readFile(path.join(external,'full.bin'),'utf8')).toBe('protected external')
  }finally{await fs.rm(root,{recursive:true,force:true})}
})
