import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {workspaceRoot,safePath} from './workspace-paths.mjs'
import {ensureProject,projectFor} from './project-state.mjs'
import {snapshotFor,scopeFor} from './runtime-state.mjs'

export function defaultBase(db,documents){
  return db.chatDirectories?.[db.profile]||path.join(documents,'Manbo Forge')
}
export function dayFolder(now){
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')
}

// Assign the logical scope before attachment imports or reference tokens.
// A blank conversation does not touch the filesystem.
export function planChat(db,s,documents,now=new Date()){
  if(!db.key||!s||s.archived||s.root||s.projectId||s.recovery?.length||s.retractJournal||s.pendingMessageEdit||
    s.studioImages?.length||s.changes?.length||s.backgroundRuns?.length||s.imageDraft?.length||s.documentDraft?.length||
    s.messages.some(m=>m.attachments?.length||m.documents?.length))return false
  // Only a validated, previously folderless transcript can make this transition.
  if(s.native){try{snapshotFor(db,s)}catch{return false}}
  const base=defaultBase(db,documents)
  const leaf='new-chat-'+randomUUID().slice(0,12)
  const root=path.join(base,dayFolder(now),leaf)
  if(db.projects?.some(p=>p.root?.toLowerCase()===root.toLowerCase()))throw Error('会话目录冲突，请重试')
  const p=ensureProject(db,root)
  p.automatic=true
  p.name='默认工作区'
  s.projectId=p.id
  s.root=root
  s.pendingDirectory=true
  if(s.native)s.native={...s.native,scope:scopeFor(db,s)}
  return true
}

function child(parent,name,exclusive=false){
  const target=safePath(parent,name,{kind:'directory',allowMissing:true})
  if(exclusive||!target.stat)fs.mkdirSync(target.path)
  return workspaceRoot(target.path)
}

export function materializeChat(db,s,documents){
  if(!s?.pendingDirectory)return false
  const p=projectFor(db,s)
  if(!p?.automatic||p.archived||s.archived||db.active!==s.id||p.root!==s.root)throw Error('会话目录归属已变化')
  const day=path.dirname(s.root),base=path.dirname(day),leaf=path.basename(s.root)
  if(!/^new-chat-[0-9a-f]{8}-[0-9a-f]{3}$/.test(leaf)||!/^\d{4}-\d{2}-\d{2}$/.test(path.basename(day)))throw Error('会话目录格式不正确')
  try{
    const parent=base===path.join(documents,'Manbo Forge')?child(workspaceRoot(documents),'Manbo Forge'):workspaceRoot(base)
    child(child(parent,path.basename(day)),leaf,true)
    delete s.pendingDirectory
    return true
  }catch{throw Error('无法创建独立会话目录，请在设置 → 常规检查默认目录或选择其他项目')}
}

export function discardPlan(db,s){
  if(!s?.pendingDirectory)return
  db.projects=db.projects.filter(p=>p.id!==s.projectId||!p.automatic)
  delete s.pendingDirectory
  s.projectId=null
  s.root=''
  if(s.native)s.native={...s.native,scope:scopeFor(db,s)}
}
