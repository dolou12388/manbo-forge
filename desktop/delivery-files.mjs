import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {safePath,workspaceRoot,isProtectedSegment} from './workspace-paths.mjs'
import {absoluteFileName,receiptAccess,openFileAccess} from './external-files.mjs'
import {matchingChange} from './change-state.mjs'
import {keyProfile} from './runtime-state.mjs'

const digest=x=>createHash('sha256').update(x).digest('hex'),token=(...v)=>digest(JSON.stringify(v))
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x)
const must=x=>{if(!x)throw Error('交付文件、会话或权限已变化，请重新核对')}
const tools=new Set(['write_file','edit_file','apply_patch'])
// Never hand scripts, shortcuts, HTML/SVG, executables or active documents to
// ShellExecute based on model prose. Their safe actions are reveal/copy only.
const nativeFormats=new Set('txt md markdown rst csv tsv json yaml yml toml log pdf docx xlsx pptx odt ods odp png jpg jpeg webp bmp gif tif tiff avif mp3 wav flac m4a mp4 mov webm mkv zip'.split(' '))
const idPattern=/^[a-f0-9]{64}$/
const maxItems=40,maxExports=80
function owner(db,s){
  must(db?.key&&s&&db.active===s.id&&db.sessions?.filter(x=>x.id===s.id).length===1&&db.sessions.includes(s)&&!s.archived&&!s.retractJournal&&!s.recovery?.length)
  must(db.profile===(db.account?'user-'+db.account.id:keyProfile(db.key))&&!Object.hasOwn(db.profiles||{},db.profile))
  if(s.root){must(workspaceRoot(s.root)===s.root);must(db.projects?.filter(x=>x.id===s.projectId&&x.root===s.root&&!x.archived).length===1)}
  return token('deliveries-v1',db.profile,s.id,s.projectId||'',s.root||'')
}
function pair(s,id,running=false){
  must(uuid(id)&&Array.isArray(s.messages)&&s.messages.length<=6000)
  const idx=s.messages.findIndex(x=>x.role==='assistant'&&x.turnId===id),m=s.messages[idx]
  must(idx>0&&s.messages[idx-1].role==='user'&&s.messages[idx-1].turnId===id&&(m.runState==='succeeded'||running&&m.runState==='running')&&s.messages.filter(x=>x.role==='assistant'&&x.turnId===id).length===1)
  return m
}
function goodName(p,db){
  const parts=p.slice(3).split('\\')
  return parts.length&&parts.every(n=>n.length>0&&!n.startsWith('.')&&!/[\p{Cc}\p{Cf}]/u.test(n)&&!isProtectedSegment(n)&&!/(^|[._ -])(credentials?|secrets?|passwords?|api[-_]?keys?|tokens?)(?:[._ -]|$)/i.test(n))&&
    ![db.key,db.account?.refresh].some(x=>typeof x==='string'&&x.length>0&&p.includes(x))
}
const identity=s=>[s.dev,s.ino,s.size,s.birthtimeNs,s.mtimeNs,s.ctimeNs,s.mode,s.nlink].map(String).join(':')
const sameInfo=(s,e)=>e?.identity&&s.isFile()&&s.nlink===1&&e.length===s.size&&['dev','ino','mtimeMs','ctimeMs','mode'].every(k=>e.identity[k]===s[k])
function readHash(p,expected,max){
  const fd=fs.openSync(p,'r')
  try{
    const st=fs.fstatSync(fd,{bigint:true});must(st.isFile()&&st.nlink===1n&&identity(st)===expected&&st.size<=BigInt(max))
    const size=Number(st.size),buf=Buffer.allocUnsafe(Math.min(size+1,65536)),hash=createHash('sha256')
    let n=0;while(n<=size){const got=fs.readSync(fd,buf,0,Math.min(size+1-n,buf.length),n);if(!got)break;hash.update(buf.subarray(0,got));n+=got}
    must(n===size&&identity(fs.fstatSync(fd,{bigint:true}))===expected&&identity(fs.lstatSync(p,{bigint:true}))===expected)
    return hash.digest('hex')
  }finally{fs.closeSync(fd)}
}
const rows=(s)=>Array.isArray(s.deliveryExports)&&s.deliveryExports.length<=maxExports?s.deliveryExports:[]
export function exportTurns(s){return rows(s||{}).map(r=>r.turnId).filter(uuid)}
function exportTarget(p){
  must(absoluteFileName(p)&&path.resolve(p)===p)
  return safePath(path.parse(p).root,p.slice(3),{kind:'file'})
}
const parentId=p=>{const s=fs.lstatSync(p,{bigint:true});must(s.isDirectory()&&s.ino);return [s.dev,s.ino,s.birthtimeNs].map(String).join(':')}
function parentTrail(p){
  const drive=path.parse(p).root;let dir=drive
  return [parentId(drive),...path.relative(drive,path.dirname(p)).split('\\').filter(Boolean).map(n=>{dir=path.join(dir,n);return parentId(dir)})].join('|')
}
export function recordExport(db,s,{path:output,source,turnId,versionId,sha256,bytes}){
  // Called only after the native save picker and verified P72 export write.
  if(!['generated','studio'].includes(source)||!turnId)return false
  const sc=owner(db,s);pair(s,turnId);must(idPattern.test(versionId)&&idPattern.test(sha256)&&goodName(output,db))
  const t=exportTarget(output),stamp=identity(fs.lstatSync(t.path,{bigint:true}));must(t.stat.size===bytes&&readHash(t.path,stamp,16*1024**2)===sha256)
  const ext={turnId,versionId,sha256,path:t.path,stamp,parents:parentTrail(t.path),scope:sc}
  s.deliveryExports=[ext,...rows(s).filter(r=>r.path.toLowerCase()!==t.path.toLowerCase())].slice(0,maxExports)
  return true
}
function candidates(db,s,turnId,checkExternal,id,writeId){
  const sc=owner(db,s),m=pair(s,turnId,!!writeId),items=[],seen=new Set()
  const add=(target,key,physical)=>{if(seen.has(target.toLowerCase())||!goodName(target,db)||id&&key!==id)return
    const actual=physical();if(!actual)return;seen.add(target.toLowerCase());items.push({id:key,path:target,name:path.basename(target),canOpen:nativeFormats.has(path.extname(target).slice(1).toLowerCase()),...actual})
  }
  for(const tool of m.tools||[]){
    if(writeId||tool?.name!=='run_terminal'||tool.phase!=='completed'||tool.status!=='已完成'||tool.decision!=='allowed'||!Array.isArray(tool.deliveryOutputs)||tool.deliveryOutputs.length>8)continue
    for(const r of tool.deliveryOutputs){
      if(r?.scope!==sc||r.turnId!==turnId||r.callId!==tool.callId||!idPattern.test(r.sha256))continue
      try{add(r.path,token(sc,turnId,r.callId,r.path,r.stamp),()=>{
        const t=r.external?openFileAccess(s.root,[r.path],checkExternal)?.resolve(r.path,{kind:'file'}):safePath(s.root,path.relative(s.root,r.path),{kind:'file'})
        must(t&&t.path===r.path&&parentTrail(r.path)===r.parents)
        const stamp=identity(fs.lstatSync(t.path,{bigint:true}));must(stamp===r.stamp)
        if(id)must(readHash(t.path,stamp,16*1024**2)===r.sha256)
        return {}
      })}catch{}
      if(items.length>=maxItems)break
    }
  }
  for(const r of rows(s)){
    if(items.length>=maxItems)break
    if(writeId||r.turnId!==turnId||r.scope!==sc)continue
    try{add(r.path,token(sc,turnId,r.versionId,r.path,r.stamp),()=>{
      const t=exportTarget(r.path),stamp=identity(fs.lstatSync(t.path,{bigint:true}));must(stamp===r.stamp&&r.parents===parentTrail(t.path))
      if(id)must(readHash(t.path,stamp,16*1024**2)===r.sha256)
      return {}
    })}catch{}
    if(items.length===maxItems)break
  }
  if(!Array.isArray(s.changes)||s.changes.length>6000||!Array.isArray(m.tools)||m.tools.length>2048)return items
  const linked=new Map();for(const t of m.tools)if(tools.has(t.name)&&t.phase==='completed'&&t.decision==='allowed'&&uuid(t.changeId))linked.set(t.changeId+':'+t.name,1+(linked.get(t.changeId+':'+t.name)||0))
  for(let i=s.changes.length-1;i>=0&&items.length<maxItems;i--){
    const r=s.changes[i]
    if(!r||writeId&&r.id!==writeId||linked.get(r.id+':'+r.kind)!==1||r.originTurnId&&r.originTurnId!==turnId||r.state!=='applied'||r.undoPending||!matchingChange(db,s,r)||r.version!==1||!Array.isArray(r.files)||r.files.length>8)continue
    for(const f of r.files){if(items.length===maxItems)break
      if(f?.state!=='applied'||!f.after||typeof f.path!=='string')continue
      try{
        const absolute=absoluteFileName(f.path),target=absolute?f.path:path.resolve(s.root,f.path),key=token(sc,turnId,r.id,f.path,f.after.sha256)
        add(target,key,()=>{
          const t=absolute?receiptAccess(s.root,[{files:[f]}],checkExternal)?.resolve(f.path,{kind:'file'}):safePath(s.root,f.path,{kind:'file'})
          must(t&&t.path===target&&sameInfo(t.stat,f.after))
          if(id){const stamp=identity(fs.lstatSync(t.path,{bigint:true}));must(readHash(t.path,stamp,96*1024)===f.after.sha256)}
          return {}
        })
      }catch{}
    }
  }
  return items
}
// Capture only the specifically declared paths on the host immediately before
// launching the approved foreground process. No directory enumeration/inference
// from shell prose. A pre-existing file is never claimed as a newly created output.
export function planCommandOutputs(db,s,paths,externalAlive){
  const sc=owner(db,s)
  must(Array.isArray(paths)&&paths.length>0&&paths.length<=8&&new Set(paths.map(p=>String(p).toLowerCase())).size===paths.length)
  const rows=paths.map(p=>{
    must(typeof p==='string'&&p.length<=1024)
    const external=absoluteFileName(p)
    // The original parent must exist and remain the same. Do not grant a new
    // directory or an implicitly broadened search when a claimed target is missing.
    const a=external?openFileAccess(s.root,[p],externalAlive):null
    const t=external?a.resolve(p,{kind:'file',allowMissing:true}):safePath(s.root,p,{kind:'file',allowMissing:true})
    must(goodName(t.path,db));return {external,path:t.path,existed:!!t.stat,parents:parentTrail(t.path),get:()=>a?a.resolve(p,{kind:'file'}):safePath(s.root,p,{kind:'file'})}
  })
  return (turnId,callId)=>{
    must(owner(db,s)===sc&&uuid(turnId)&&Number.isSafeInteger(callId))
    const out=[];let bytes=0
    for(const r of rows){if(r.existed)continue
      try{const t=r.get();must(t.path===r.path&&parentTrail(t.path)===r.parents&&t.stat.size<=16*1024**2&&bytes+t.stat.size<=32*1024**2)
        const stamp=identity(fs.lstatSync(t.path,{bigint:true})),sha256=readHash(t.path,stamp,16*1024**2)
        out.push({scope:sc,turnId,callId,path:t.path,parents:r.parents,stamp,sha256,external:r.external});bytes+=t.stat.size
      }catch{/* No proof, no deliverable. */}
    }
    return out
  }
}
export function confirmedWritePaths(db,s,turnId,writeId,alive){try{return uuid(writeId)?candidates(db,s,turnId,alive,null,writeId).map(r=>r.path):[]}catch{return []}}
export function deliveryList(db,s,turnId,alive){try{return candidates(db,s,turnId,alive)}catch{return []}}
export function deliveryTarget(db,s,{turnId,id}={},alive){
  must(typeof id==='string'&&idPattern.test(id))
  const matches=candidates(db,s,turnId,alive,id);must(matches.length===1)
  return matches[0]
}
