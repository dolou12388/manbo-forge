import {randomUUID} from 'node:crypto'
import path from 'node:path'

const forbidden=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const invalidRootSegment=/[<>:"|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const rootSegmentOk=s=>s!=='.'&&s!=='..'&&!/[. ]$/.test(s)&&!invalidRootSegment.test(s)

/**
 * Project membership is only an organizational Windows-root equivalence.
 * No filesystem probing, path resolution through links, or root rewriting.
 * The main-process workspace guard is still responsible for every tool call.
 */
function rootKey(root){
  if(typeof root!=='string'||! /^[a-z]:[\\/]/i.test(root)||root.length>4096)return ''
  const pieces=root.slice(3).split(/[\\/]/).filter(Boolean)
  if(pieces.some(piece=>!rootSegmentOk(piece)))return ''
  return root.slice(0,2).toLowerCase()+'\\'+pieces.join('\\').toLowerCase()
}
const validId=id=>typeof id==='string'&&id.trim().length>0&&id.length<=128&&!forbidden.test(id)
const validStamp=value=>Number.isFinite(value)&&value>=0
const dateValue=s=>validStamp(s?.updatedAt)?s.updatedAt:0
const validLabel=(label,max)=>typeof label==='string'&&label.trim().length>0&&label.length<=max&&!forbidden.test(label)

function requireBucket(bucket){
  if(!bucket||typeof bucket!=='object'||Array.isArray(bucket))throw Error('项目会话数据格式错误')
  if(bucket.sessions!==undefined&&!Array.isArray(bucket.sessions))throw Error('会话列表格式错误，拒绝覆盖原数据')
  return bucket
}
function label(value,max,kind){
  if(typeof value!=='string')throw Error(kind+'必须是文字')
  if(forbidden.test(value))throw Error(kind+'不能包含控制字符')
  const name=value.trim()
  if(!validLabel(name,max))throw Error(kind+'需为 1–'+max+' 字符，不能包含控制字符')
  return name
}
function defaultName(root){
  const p=root.replace(/\//g,'\\')
  const candidate=path.win32.basename(p.replace(/\\+$/,''))||root
  return (candidate.replace(forbidden,' ').trim()||'项目').slice(0,80)
}
function makeProject(root,ids){
  let id;do{id=randomUUID()}while(ids?.has(id))
  return {id,root,name:defaultName(root),createdAt:Date.now(),collapsed:false,archived:false}
}
function entries(bucket){return Array.isArray(bucket?.projects)?bucket.projects:[]}
function validProjects(bucket){return entries(bucket).filter(p=>p&&typeof p==='object'&&!Array.isArray(p)&&rootKey(p.root)&&validId(p.id))}
function requireProject(bucket,id){
  const found=validProjects(bucket).filter(p=>p.id===id)
  if(found.length!==1)throw Error('项目不存在或标识冲突')
  return found[0]
}
function requireSession(bucket,id){
  const found=(bucket.sessions||[]).filter(s=>s?.id===id)
  if(found.length!==1)throw Error('会话不存在或标识冲突')
  return found[0]
}
function associationKey(id,root){return id+'\0'+root}
function projectIndex(projects){
  const index=new Map()
  for(const p of projects){const key=associationKey(p.id,rootKey(p.root));index.set(key,index.has(key)?null:p)}
  return index
}
function indexedProject(index,s){
  const key=rootKey(s?.root)
  return key&&validId(s?.projectId)?index.get(associationKey(s.projectId,key))||null:null
}
export function projectFor(bucket,s){return indexedProject(projectIndex(validProjects(bucket)),s)}
function visible(bucket,s,index){
  const p=index?indexedProject(index,s):projectFor(bucket,s)
  return !!s&&s.archived!==true&&p?.archived!==true
}
function chooseVisible(bucket,expandFallback=false){
  const sessions=bucket.sessions||[]
  // Ambiguous legacy session IDs cannot be selected safely, since the native
  // and change scopes depend on the original immutable session ID.
  const counts=new Map()
  for(const s of sessions)if(validId(s?.id))counts.set(s.id,(counts.get(s.id)||0)+1)
  const index=projectIndex(validProjects(bucket))
  const options=sessions.filter(s=>counts.get(s?.id)===1&&visible(bucket,s,index))
  if(options.some(s=>s.id===bucket.active))return false
  let best=null
  // Keep the original list order when recency data is absent or equal.
  for(const s of options)if(!best||dateValue(s)>dateValue(best))best=s
  const replacement=best?.id||''
  if(bucket.active===replacement)return false
  bucket.active=replacement
  if(expandFallback&&best){const p=indexedProject(index,best);if(p)p.collapsed=false}
  return true
}
function preserveUnusable(bucket,value){
  if(!Array.isArray(bucket.projectRecovery))bucket.projectRecovery=
    bucket.projectRecovery===undefined?[]:[bucket.projectRecovery]
  bucket.projectRecovery.push(value)
}
function preserveDuplicate(winner,duplicate){
  if(winner===duplicate)return
  if(!Array.isArray(winner.mergedProjectRecords))winner.mergedProjectRecords=
    winner.mergedProjectRecords===undefined?[]:[winner.mergedProjectRecords]
  // Retain the duplicate's original metadata privately; do not surface it
  // as a second project or change the first project's chosen name/archive.
  const {mergedProjectRecords,...record}=duplicate
  winner.mergedProjectRecords.push(record)
  if(Array.isArray(mergedProjectRecords))for(const item of mergedProjectRecords.slice())winner.mergedProjectRecords.push(item)
  else if(mergedProjectRecords!==undefined)winner.mergedProjectRecords.push(mergedProjectRecords)
}

export function normalizeProjects(bucket){
  requireBucket(bucket)
  let changed=false
  if(!Array.isArray(bucket.sessions)){bucket.sessions=[];changed=true}
  const original=bucket.projects
  if(original!==undefined&&!Array.isArray(original)){preserveUnusable(bucket,original);changed=true}
  const normalized=[]
  const byRoot=new Map(),ids=new Set()
  for(const row of Array.isArray(original)?original:[]){
    if(!row||typeof row!=='object'||Array.isArray(row)||!rootKey(row.root)){
      preserveUnusable(bucket,row);changed=true;continue
    }
    const key=rootKey(row.root)
    if(byRoot.has(key)){
      preserveDuplicate(byRoot.get(key),row);changed=true;continue
    }
    // Keep the first valid project ID/root pair. If another distinct root
    // has a duplicate ID, create a new ID for that row; sessions are repaired
    // by their own roots below, never by a potentially cross-root old ID.
    if(!validId(row.id)||ids.has(row.id)){
      if(row.id!==undefined)row.legacyProjectId=row.id
      row.id=makeProject(row.root,ids).id;changed=true
    }
    if(!validLabel(row.name,80)){
      if(row.name!==undefined)row.legacyProjectName=row.name
      row.name=defaultName(row.root);changed=true
    }
    if(!validStamp(row.createdAt)){row.createdAt=Date.now();changed=true}
    if(typeof row.collapsed!=='boolean'){row.collapsed=false;changed=true}
    if(typeof row.archived!=='boolean'){row.archived=false;changed=true}
    normalized.push(row);byRoot.set(key,row);ids.add(row.id)
  }
  if(!Array.isArray(original)||normalized.length!==original.length||normalized.some((p,i)=>p!==original[i])){
    bucket.projects=normalized;changed=true
  }
  for(const s of bucket.sessions){
    if(!s||typeof s!=='object'||Array.isArray(s))continue
    const key=rootKey(s.root)
    let p=key?byRoot.get(key):null
    if(key&&!p){
      p=makeProject(s.root,ids)
      bucket.projects.push(p);byRoot.set(key,p);ids.add(p.id);changed=true
    }
    const desired=p?.id||null
    if(s.projectId!==desired){s.projectId=desired;changed=true}
    if(typeof s.archived!=='boolean'){s.archived=false;changed=true}
  }
  if(chooseVisible(bucket))changed=true
  return changed
}

export function ensureProject(bucket,root){
  const key=rootKey(root)
  if(!key)throw Error('项目需使用规范的 Windows 本机工作区路径')
  requireBucket(bucket)
  if(!Array.isArray(bucket.projects)){
    if(bucket.projects!==undefined)preserveUnusable(bucket,bucket.projects)
    bucket.projects=[]
  }
  const projects=validProjects(bucket)
  const roots=new Set(projects.map(p=>rootKey(p.root))),ids=new Set(projects.map(p=>p.id))
  // Normal callers have already normalized their profile. Only repair a
  // damaged project collection on demand; an ordinary attach must not
  // otherwise mutate an empty session's history/flags or active selection.
  if(projects.length!==bucket.projects.length||roots.size!==projects.length||ids.size!==projects.length)normalizeProjects(bucket)
  let p=validProjects(bucket).find(p=>rootKey(p.root)===key)
  if(p){
    // Only the explicit add/open/attach action calls ensureProject. The
    // startup migration above must not reopen archived projects implicitly.
    if(p.archived){p.archived=false;p.collapsed=false}
    return p
  }
  p=makeProject(root,new Set(validProjects(bucket).map(p=>p.id)))
  bucket.projects.push(p)
  return p
}
function hasHistory(s){
  const nonEmpty=value=>Array.isArray(value)?value.length>0:!!value
  return !!s.native||nonEmpty(s.messages)||nonEmpty(s.changes)||nonEmpty(s.recovery)||nonEmpty(s.localEvents)
}
export function attachProject(bucket,s,root){
  requireBucket(bucket)
  if(!s||typeof s!=='object'||Array.isArray(s))throw Error('会话数据格式错误')
  if(typeof root!=='string'||(root!==''&&!rootKey(root)))throw Error('项目工作区路径无效')
  // Even differently cased representations would change native/change
  // scope equality. An already-used session's exact root is immutable.
  if((s.root??'')!==root&&hasHistory(s))throw Error('已有会话不能更换工作区，请新建会话')
  const p=root?ensureProject(bucket,root):null
  s.root=root;s.projectId=p?.id||null
  return p
}
export function projectViews(bucket){
  const projects=validProjects(bucket),index=projectIndex(projects),grouped=new Map(projects.map(p=>[p,{total:0,visible:0,archived:0,updatedAt:0}]))
  for(const s of bucket.sessions||[]){
    const p=indexedProject(index,s)
    if(!p)continue
    const count=grouped.get(p);count.total++
    if(visible(bucket,s,index))count.visible++
    if(s.archived===true)count.archived++
    count.updatedAt=Math.max(count.updatedAt,dateValue(s))
  }
  return projects.map(p=>{
    const count=grouped.get(p)
    return {...(p.automatic?{automatic:true}:{}),id:p.id,root:p.root,name:p.name,createdAt:p.createdAt,collapsed:p.collapsed===true,archived:p.archived===true,
      sessionCount:count.total,visibleCount:count.visible,archivedCount:count.archived,
      visibleSessionCount:count.visible,archivedSessionCount:count.archived,updatedAt:count.updatedAt}
  })
}
export function renameProject(bucket,id,name){
  const p=requireProject(bucket,id)
  p.name=label(name,80,'项目名称')
  return p
}
export function renameSession(bucket,id,title){
  const s=requireSession(bucket,id)
  s.title=label(title,120,'会话标题')
  s.titleCustomized=true
  return s
}
function checkFlag(value){if(typeof value!=='boolean')throw Error('状态参数无效')}
export function setProjectCollapsed(bucket,id,collapsed){
  checkFlag(collapsed)
  const p=requireProject(bucket,id);p.collapsed=collapsed;return p
}
export function setProjectArchived(bucket,id,archived){
  checkFlag(archived)
  const p=requireProject(bucket,id);p.archived=archived
  chooseVisible(bucket,true)
  return p
}
export function setSessionArchived(bucket,id,archived){
  checkFlag(archived)
  const s=requireSession(bucket,id);s.archived=archived
  chooseVisible(bucket,true)
  return s
}
export function selectSession(bucket,id){
  const s=requireSession(bucket,id)
  if(!visible(bucket,s))throw Error('请先恢复已归档的项目或会话')
  const p=projectFor(bucket,s)
  if(p)p.collapsed=false
  bucket.active=s.id
  return s
}
export function touchSession(_bucket,s){
  if(!s||typeof s!=='object'||Array.isArray(s))throw Error('会话数据格式错误')
  s.updatedAt=Date.now()
  return s
}
