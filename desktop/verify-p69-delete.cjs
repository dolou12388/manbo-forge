// Real main-process deletion + encrypted native sessions and attachment vaults.
// Only launched by the development-only isolated profile runner.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{pathToFileURL}=require('node:url')
const {dialog,shell}=require('electron')
module.exports=async({db,store,action,update,state,app,images,documents})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-context-p69'
 const base=path.join(path.dirname(store),path.basename(store)+'-delete-workspace'),root=path.join(base,'Alpha'),rootB=path.join(base,'Beta'),evidence=path.join(path.dirname(store),path.basename(store)+'-delete-evidence')
 fs.mkdirSync(evidence,{recursive:true})
 const sha=x=>createHash('sha256').update(x).digest('hex')
 const session=id=>db.sessions.find(x=>x.id===id),active=()=>session(db.active),view=()=>state().sessionDeletion
 const sleep=ms=>new Promise(r=>setTimeout(r,ms))
 async function until(fn,label,timeout=90000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await sleep(50)}throw Error('P69 DELETE timeout: '+label)}
 const act=async(type,value)=>{await action(type,value);update()}
 const ready=()=>until(()=>!view().busy,'deletion lock idle')
 const one=id=>({scope:'session',id,count:1,revision:view().revision})
 const batch=()=>({scope:'archived',ids:[...view().archivedIds],count:view().archivedCount,revision:view().revision})
 const getScope=(owner,s)=>JSON.stringify([owner,s.projectId||'',s.id,s.root||''])
 const scopeDir=(s,kind,owner=db.profile)=>path.join(store,kind==='image'?'user-images':'user-documents',sha((kind==='image'?'manbo-attachments-v1\0':'manbo-documents-v1\0')+getScope(owner,s)))
 const report={phase,checks:[]}
 const pass=s=>{report.checks.push(s);console.log('P69 DELETE PASS '+s)}
 let chosen=root
 dialog.showOpenDialog=async()=>({filePaths:[chosen]})
 shell.openExternal=async()=>{throw Error('Unexpected external navigation')}
 global.fetch=async(url,opt)=>{
   const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud')
   assert.ok(['Bearer '+key,'Bearer '+other].includes(opt.headers.Authorization))
   if(u.pathname==='/v1/models')return Response.json({success:true,data:[{id:model,input_modalities:['text','image'],context_length:24000,max_input_tokens:21000,max_output_tokens:3000}]})
   throw Error('Unexpected gateway endpoint in deletion fixture')
 }
 function writeReport(){
   const encrypted=fs.readFileSync(path.join(store,'sessions.dat'))
   assert.ok(!encrypted.includes(Buffer.from(key))&&!encrypted.includes(Buffer.from('P69_DELETE_PRIVATE')))
   fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
 }
 if(phase==='p69-delete-reopen'){
   const rec=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
   assert.equal(db.profile,rec.profile);assert.equal(db.active,rec.kept);assert.ok(!session(rec.removed));assert.ok(!session(rec.single))
   assert.equal(active().native?.data?.info?.id,rec.keptNative)
   assert.deepEqual(active().imageDraft?.map(r=>r.id),rec.keepImages);assert.deepEqual(active().documentDraft?.map(r=>r.id),rec.keepDocs)
   assert.equal(view().pendingCleanupCount,0);assert.equal(fs.existsSync(rec.removedImageDir),false);assert.equal(fs.existsSync(rec.removedDocDir),false)
   assert.equal(state().projectMemory.entries.find(r=>r.id===rec.memory)?.sourceValid,false)
   assert.equal(fs.readFileSync(path.join(root,'source.txt'),'utf8'),'PROJECT_SOURCE_MUST_REMAIN')
   assert.ok(db.projects.some(p=>p.id===rec.project));assert.ok(session(rec.implicit)?.archived!==true)
   pass('cold restart retained sibling native checkpoint/drafts, deleted scope absent, cleanup retry completed and stale memory source excluded')
   const ownerScope=state().rendererScope
   await act('logout');await act('login',other);assert.notEqual(state().rendererScope,ownerScope)
   assert.equal(session(rec.foreign).archived,true);assert.equal(view().archivedCount,1);assert.ok(!session(rec.kept))
   pass('foreign archived session persists after cold restart; renderer identity changed')
   writeReport();console.log('P69 DELETE REOPEN ACCEPTANCE OK');app.quit();return
 }
 assert.equal(db.key,'')
 fs.mkdirSync(root,{recursive:true});fs.mkdirSync(rootB,{recursive:true})
 fs.writeFileSync(path.join(root,'source.txt'),'PROJECT_SOURCE_MUST_REMAIN')
 const {syntheticPair}=await import(pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
 const [picA,picB]=syntheticPair()
 const md=Buffer.from('P69_DELETE_PRIVATE synthetic document; no private data')
 async function importBoth(s,bytes=picA,doc=md){
   await images.perform('import',s.id,{bytes,mime:'image/png'})
   await documents.perform('import',s.id,{bytes:doc,name:'fixture.txt'})
   assert.ok(s.imageDraft.length&&s.documentDraft.length)
 }
 async function send(s,text){
   const before=s.messages.length
   await act('send',{text,attachmentIds:(s.imageDraft||[]).map(x=>x.id),documentIds:(s.documentDraft||[]).map(x=>x.id)})
   await until(()=>s.messages.length>before&&s.messages.at(-1)?.runState!=='running'&&!state().tasks.some(t=>t.id===s.id),'native turn')
   assert.equal(s.messages.at(-1).runState,'succeeded',s.messages.at(-1).error)
   assert.ok(s.native?.data?.info?.id)
   return s.messages.at(-1).turnId
 }
 await act('login',key);await act('autoSessionTitles',false);await act('folder');await act('model',model)
 const owner=db.profile,a=active(),project=a.projectId
 await importBoth(a)
 const turn=await send(a,'P69_RECENT_EXACT synthetic deletion target')
 assert.ok(a.messages.find(m=>m.role==='user'&&m.turnId===turn)?.attachments.length)
 assert.ok(a.messages.find(m=>m.role==='user'&&m.turnId===turn)?.documents.length)
 await importBoth(a,picB,Buffer.from('P69_DELETE_PRIVATE remaining draft'))
 await act('memorySave',{kind:'decision',title:'合成契约',content:'独立项目记忆必须保留。',source:{type:'session',sessionId:a.id,turnId:turn},revision:state().projectMemory.revision})
 const memory=state().projectMemory.entries[0].id
 await act('memoryEnable',{enabled:true,revision:state().projectMemory.revision})
 await act('scheduleSave',{name:'Synthetic disabled plan',prompt:'Synthetic plan text',sessionId:a.id,model,kind:'interval',intervalMinutes:15,maxRuns:2,enabled:false})
 await ready();assert.ok(view().blockedIds.includes(a.id))
 await assert.rejects(action('deleteSession',one(a.id)),/关联定时任务/)
 const schedule=state().schedules.find(r=>r.sessionId===a.id)
 await act('scheduleRemove',{id:schedule.id,revision:schedule.revision});await ready()
 pass('native history plus encrypted image/document attachments and drafts created; disabled linked schedule blocks deletion until explicit removal')
 await act('projectNew',project);const kept=active();await act('model',model)
 await send(kept,'P69_RECENT_EXACT unrelated sibling native checkpoint')
 await importBoth(kept)
 const keepImages=kept.imageDraft.map(x=>x.id),keepDocs=kept.documentDraft.map(x=>x.id),keptNative=kept.native.data.info.id
 await act('archiveSession',{id:a.id,archived:true})
 const stale=batch()
 await act('archiveSession',{id:a.id,archived:false})
 await assert.rejects(action('deleteArchivedSessions',stale),/变化|确认/)
 await act('archiveSession',{id:a.id,archived:true})
 await act('newChat');chosen=rootB;await act('folder');const implicit=active()
 await act('archiveProject',{id:implicit.projectId,archived:true})
 await act('select',kept.id)
 assert.deepEqual(view().archivedIds,[a.id]);assert.equal(session(implicit.id).archived,false)
 pass('restore invalidates stale confirmation; batch excludes chats implicitly hidden inside archived project')
 const rendererBefore=state().rendererScope
 await act('logout');await act('login',other);assert.notEqual(state().rendererScope,rendererBefore)
 const foreign=active();await act('archiveSession',{id:foreign.id,archived:true})
 assert.ok(view().archivedIds.includes(foreign.id));assert.ok(!view().archivedIds.includes(a.id))
 await act('logout');await act('login',key);assert.equal(db.profile,owner)
 await act('select',kept.id)
 assert.deepEqual(view().archivedIds,[a.id]);assert.ok(!session(foreign.id))
 await assert.rejects(action('deleteArchivedSessions',{...batch(),ids:[foreign.id]}),/变化|确认/)
 await assert.rejects(action('deleteArchivedSessions',{...batch(),ids:[implicit.id]}),/变化|确认/)
 await ready()
 const file=path.join(store,'sessions.dat'),temp=file+'.tmp',previous=sha(fs.readFileSync(file))
 const removedImageDir=scopeDir(a,'image'),removedDocDir=scopeDir(a,'document')
 assert.ok(fs.existsSync(removedImageDir)&&fs.existsSync(removedDocDir))
 assert.equal(fs.existsSync(temp),false)
 fs.mkdirSync(temp)
 try{
   await assert.rejects(action('deleteArchivedSessions',batch()),/保存失败/)
   assert.equal(sha(fs.readFileSync(file)),previous)
   assert.ok(session(a.id)?.native&&session(a.id).imageDraft.length&&session(a.id).documentDraft.length)
   assert.ok(fs.existsSync(removedImageDir)&&fs.existsSync(removedDocDir))
 }finally{fs.rmdirSync(temp)}
 pass('actual encrypted first-save failure leaves original sessions.dat, native checkpoint and both attachment scopes unchanged')
 // Unknown file is intentionally synthetic and is not a vault object; the
 // purge must not unlink it. Leave a durable retry, then remove only this
 // test-created unknown file so the next startup can reclaim the directory.
 const keepUnknown=path.join(removedDocDir,'unrelated-fixture.txt');fs.writeFileSync(keepUnknown,'RETAIN_UNKNOWN')
 await ready();await act('deleteArchivedSessions',batch())
 assert.ok(!session(a.id));assert.ok(session(kept.id)?.native)
 assert.equal(fs.existsSync(removedImageDir),false);assert.equal(fs.readFileSync(keepUnknown,'utf8'),'RETAIN_UNKNOWN')
 assert.deepEqual(fs.readdirSync(removedDocDir),['unrelated-fixture.txt'])
 assert.equal(view().pendingCleanupCount,1)
 assert.equal(state().projectMemory.entries.find(r=>r.id===memory)?.sourceValid,false)
 assert.ok(db.projects.some(p=>p.id===project));assert.equal(fs.readFileSync(path.join(root,'source.txt'),'utf8'),'PROJECT_SOURCE_MUST_REMAIN')
 assert.ok(session(implicit.id));assert.deepEqual(kept.imageDraft.map(r=>r.id),keepImages);assert.deepEqual(kept.documentDraft.map(r=>r.id),keepDocs)
 fs.unlinkSync(keepUnknown)
 pass('batch deletion commits records, removes recognized encrypted objects, protects unrelated file/project/sibling, preserves independent memory with invalid source')
 await act('newChat');const single=active();assert.notEqual(single.id,kept.id)
 await ready();await act('deleteSession',one(single.id))
 assert.ok(!session(single.id));assert.equal(db.active,kept.id)
 pass('active single delete picks next visible existing chat without switching identity or reviving archived project')
 fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({profile:owner,removed:a.id,single:single.id,kept:kept.id,keptNative,keepImages,keepDocs,removedImageDir,removedDocDir,project,implicit:implicit.id,memory,foreign:foreign.id}))
 writeReport();console.log('P69 DELETE ACCEPTANCE OK');app.quit()
}
