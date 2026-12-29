import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {safePath,workspaceRoot} from './workspace-paths.mjs'
import {snapshot} from './file-changes.mjs'
import {graphRootSnapshot,graphRootMatches} from './advanced-team.mjs'

function check(ok,message='文件快照或目录已变化，请重新核对'){
  if(!ok)throw Error(message)
}
const key=name=>name.replaceAll('\\','/').toLowerCase()
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function independentMode(source){
  return fs.lstatSync(path.join(workspaceRoot(source),'.git'),{throwIfNoEntry:false})?'git':'snapshot'
}

// Only native picker paths enter this function. Keep hashes and file identities,
// never source bytes, in the encrypted dispatch record.
export function planSnapshot(source,parent,id,selected){
  workspaceRoot(source)
  check(/^[0-9a-f-]{36}$/.test(id)&&/^D:\\/i.test(parent))
  const rel=path.relative(source,parent)
  check(path.isAbsolute(rel)||rel.startsWith('..'+path.sep),'快照目录必须在源项目之外')
  check(Array.isArray(selected)&&selected.length>0&&selected.length<=32,'请选择 1 至 32 个项目内的 UTF-8 文本文件')
  const root=path.join(parent,id)
  const exists=!!fs.lstatSync(parent,{throwIfNoEntry:false})
  const anchor=exists?parent:path.dirname(parent)
  if(anchor!==path.parse(anchor).root)workspaceRoot(anchor)
  check(!fs.lstatSync(root,{throwIfNoEntry:false}))
  const files=new Map()
  const include=(name,optional=false)=>{
    if(files.has(key(name)))return
    check(files.size<64,'文件及上级说明数量过多，请缩小选择范围')
    const item=snapshot(source,name,optional)
    files.set(key(name),{path:item.relative,info:item.info})
  }
  for(const file of selected){
    const name=path.relative(source,file)
    const parts=name.split(path.sep)
    check(path.isAbsolute(file)&&!path.isAbsolute(name)&&!parts.some(p=>p==='..'||/^node_modules$/i.test(p))&&parts.length<=16,'只支持项目内的普通文件，不包含依赖目录')
    include(name)
    for(let i=0;i<parts.length;i++)include([...parts.slice(0,i),'AGENTS.md'].join('/'),true)
  }
  const manifest=[...files.values()]
  const bytes=manifest.reduce((n,f)=>n+(f.info?.length||0),0)
  const disk=fs.statfsSync(anchor)
  check(disk.bavail*disk.bsize>bytes+512*1024**2,'D 盘剩余空间不足')
  return {root,bytes,manifest,snapshotId:id,base:digest(manifest),parentIdentity:exists?graphRootSnapshot(parent):null}
}

function checked(w,file){
  const current=snapshot(w.source,file.path)
  check(digest(current.info)===digest(file.info),'源文件或项目说明已变化：'+file.path)
  return current.bytes
}

export function materializeSnapshot(w,signal){
  const parent=path.dirname(w.root)
  signal.throwIfAborted()
  check(graphRootMatches(w.source,w.sourceIdentity)&&w.base===digest(w.manifest)&&path.basename(w.root)===w.snapshotId)
  if(!w.parentIdentity){
    fs.mkdirSync(parent)
    w.parentIdentity=graphRootSnapshot(parent)
  }
  check(graphRootMatches(parent,w.parentIdentity))
  const inputs=w.manifest.map(file=>checked(w,file))
  fs.mkdirSync(w.root)
  w.identity=graphRootSnapshot(w.root)
  for(const [i,file] of w.manifest.entries()){
    if(inputs[i]===null)continue
    signal.throwIfAborted()
    check(graphRootMatches(w.root,w.identity))
    const parts=file.path.split('/')
    for(let n=1;n<parts.length;n++){
      const dir=safePath(w.root,parts.slice(0,n).join('/'),{kind:'directory',allowMissing:true})
      if(!dir.stat)fs.mkdirSync(dir.path)
    }
    const dest=safePath(w.root,file.path,{kind:'file',allowMissing:true})
    fs.writeFileSync(dest.path,inputs[i],{flag:'wx'})
    check(snapshot(w.root,file.path,false).info.sha256===file.info.sha256)
  }
}

export function snapshotCurrent(w){
  return !w.branch&&w.root!==w.source&&path.basename(w.root)===w.snapshotId&&
    graphRootMatches(path.dirname(w.root),w.parentIdentity)&&graphRootMatches(w.root,w.identity)&&graphRootMatches(w.source,w.sourceIdentity)
}
export function freezeSnapshot(w,entries){
  check(snapshotCurrent(w)&&w.base===digest(w.manifest))
  const names=new Set(entries.map(e=>key(e.path)))
  const relevant=w.manifest.filter(f=>names.has(key(f.path))||path.basename(f.path).toLowerCase()==='agents.md')
  for(const entry of entries){
    const original=relevant.find(f=>key(f.path)===key(entry.path))
    check(entry.bytes===null?!original?.info:original?.info?.sha256===createHash('sha256').update(entry.bytes).digest('hex'),
      '文件不符合派发时的快照：'+entry.path)
  }
  for(const file of relevant)checked(w,file)
  // The transaction checks each target immediately before its own write.
  // Only recheck untouched guidance here, so a multi-file transaction can advance.
  const guides=relevant.filter(f=>!names.has(key(f.path)))
  return ()=>{
    for(const file of guides)checked(w,file)
    return snapshotCurrent(w)
  }
}
