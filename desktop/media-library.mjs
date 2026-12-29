import fs from 'node:fs'
import path from 'node:path'
import {studioMessageArtifacts,readArtifactVersion} from './artifact-registry.mjs'
import {checkSpace,mediaUsage,storeMedia,mediaBytes} from './media-store.mjs'
import {redactString} from './runtime-state.mjs'

export function libraryRows(db,secrets=[],sessionId){
  const rows=[]
  for(const s of db.sessions){
    if(sessionId&&s.id!==sessionId)continue
    const project=db.projects?.find(p=>p.id===s.projectId)
    if(s.archived||project?.archived||!s.studioImages?.length)continue
    for(const ref of studioMessageArtifacts({...db,active:s.id},s)){
      const r=s.studioImages.find(x=>x.versionId===ref.versionId)
      const index=s.messages.findIndex(m=>m.role==='assistant'&&m.turnId===r.turnId)
      const tool=s.messages[index]?.tools?.find(t=>t.callId===r.callId)
      rows.push({...ref,sessionId:s.id,title:s.title||'新会话',project:project?.name||'独立对话',projectId:project?.id||'',
        createdAt:r.createdAt,size:r.size,favorite:r.favorite===true,model:r.model||tool?.studioModel||'',
        message:redactString(s.messages[index-1]?.text,secrets).slice(0,2000)})
    }
  }
  return rows.sort((a,b)=>b.createdAt-a.createdAt)
}
export function lookup(db,selector,secrets){
  const s=db.sessions.find(x=>x.id===selector?.sessionId)
  const row=s&&libraryRows(db,secrets,s.id).find(x=>x.versionId===selector.versionId)
  if(!row)throw Error('图片版本已失效')
  const entry=s.studioImages.find(x=>x.versionId===row.versionId)
  return {entry,read:()=>readArtifactVersion({...db,active:s.id},s,{id:row.id,versionId:row.versionId},{secrets}).bytes}
}
export function exportImages(db,selectors,folder,secrets){
  if(!Array.isArray(selectors)||!selectors.length||selectors.length>100||!fs.lstatSync(folder).isDirectory()||fs.realpathSync.native(folder).toLowerCase()!==path.resolve(folder).toLowerCase())throw Error()
  let count=0
  for(const selector of selectors){
    try{
      const {entry,read}=lookup(db,selector,secrets)
      const name='Manbo-'+entry.versionId.slice(0,16)+'-v'+entry.number+'.png'
      fs.writeFileSync(path.join(folder,name),read(),{flag:'wx',flush:true})
      count++
    }catch{/* Failed or existing files are never counted as exported. */}
  }
  return {message:'已导出 '+count+' / '+selectors.length+' 张'+(count<selectors.length?'，已跳过同名或不可用文件':'')}
}

// Only change the index after each verified copy. A retry skips committed
// entries and authenticates any file left by an interrupted commit.
export async function migrateMedia(db,restore,save,valid){
  const rows=db.sessions.flatMap(s=>(s.studioImages||[]).map(r=>({s,r})))
  let count=0
  for(const {s,r} of rows){
    if(!valid()||!db.sessions.includes(s)||!s.studioImages.includes(r))throw Error()
    if(restore?!r.migrated:typeof r.data!=='string')continue
    const before={...r}
    if(restore){
      const data=mediaBytes(db,r).toString('base64')
      const length=x=>x.data?.length||0
      const total=[db,...Object.values(db.profiles||{})].flatMap(p=>p.sessions||[]).flatMap(q=>q.studioImages||[]).reduce((n,x)=>n+length(x),0)
      if(total+data.length>56*1024*1024||s.studioImages.reduce((n,x)=>n+length(x),0)+data.length>16*1024*1024)throw Error()
      r.data=data;delete r.media;delete r.migrated
    }else{
      checkSpace(db,s)
      storeMedia(db,r);r.migrated=true
    }
    if(!await save(true)){
      delete r.media;delete r.migrated;delete r.data;Object.assign(r,before)
      throw Error()
    }
    count++
  }
  return count
}
export function libraryView(db,secrets){
  const {unused,...usage}=mediaUsage(db)
  return {rows:libraryRows(db,secrets),usage:{...usage,unused:unused.length,restore:db.sessions.some(s=>s.studioImages?.some(r=>r.migrated))}}
}
