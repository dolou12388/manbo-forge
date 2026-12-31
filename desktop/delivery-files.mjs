import {canOpenNative} from './artifact-formats.mjs'
import {capturedVersionId} from './artifact-registry.mjs'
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
export function exportTurns(s){return [...new Set(rows(s||{}).map(r=>r.turnId).filter(uuid))]}
function exportTarget(p,allowMissing=false){
  must(absoluteFileName(p)&&path.resolve(p)===p)
  return safePath(path.parse(p).root,p.slice(3),{kind:'file',allowMissing})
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
  s.deliveryExports=[ext,...rows(s).filter(r=>r.turnId!==turnId||r.versionId!==versionId||r.path.toLowerCase()!==t.path.toLowerCase())].slice(0,maxExports)
  return true
}
// Keep live-path access separate from strict historical byte verification.
function projectPath(root,relative,opts){
  try{return safePath(root,relative,opts)}catch(e){
    // safePath validated every segment and every existing ancestor. Returning
    // a missing receipt is for display/clipboard only; it is never opened.
    if(opts.allowMissing&&e.message==='工作区路径不存在')return {path:path.resolve(root,relative),stat:null,missingTree:true}
    throw e
  }
}
function historical(state){return state==='missing'?{state,canOpen:false}:{state}}
function stampState(t,r){
  must(typeof r.stamp==='string'&&r.stamp.split(':').length===8&&idPattern.test(r.sha256))
  if(!t.stat)return historical('missing')
  const stamp=identity(fs.lstatSync(t.path,{bigint:true}))
  if(stamp===r.stamp)return null
  const old=r.stamp.split(':'),now=stamp.split(':')
  return historical([0,1,3].some(i=>old[i]!==now[i])?'replaced':'changed')
}
function candidates(db,s,turnId,checkExternal,id,writeId,mode='strict'){
  const history=mode!=='strict',verify=!!id&&(mode==='strict'||mode==='recheck')
  const sc=owner(db,s),m=pair(s,turnId,!!writeId),items=[],seen=new Map()
  const add=(target,key,physical,versionId,previewId)=>{
    const name=target.toLowerCase()+(versionId?":"+versionId:""),index=seen.get(name)
    if(id&&key!==id||!goodName(target,db))return
    if(index===undefined?items.length>=maxItems:!items[index].state)return
    const actual=physical()
    if(!actual||index!==undefined&&actual.state)return
    const item={id:key,...(versionId?{versionId}:{}),...(previewId?{previewId}:{}),path:target,name:path.basename(target),canOpen:canOpenNative(path.extname(target).slice(1).toLowerCase()),...actual}
    if(index!==undefined)items[index]=item
    else{seen.set(name,items.length);items.push(item)}
  }
  for(const tool of m.tools||[]){
    if(writeId||tool?.name!=='run_terminal'||tool.phase!=='completed'||tool.status!=='已完成'||tool.decision!=='allowed'||!Array.isArray(tool.deliveryOutputs)||tool.deliveryOutputs.length>8)continue
    for(const r of tool.deliveryOutputs){
      if(r?.scope!==sc||r.turnId!==turnId||r.callId!==tool.callId||!idPattern.test(r.sha256))continue
      // Older created-only receipts have no outputKind. For updated outputs,
      // keep actual before/after evidence tied to this successful exact call.
      if(r.outputKind!==undefined&&!['created','updated'].includes(r.outputKind)||r.outputKind==='updated'&&(!idPattern.test(r.beforeSha256)||r.beforeSha256===r.sha256||typeof r.beforeStamp!=='string'||!r.beforeStamp))continue
      try{add(r.path,token(sc,turnId,r.callId,r.path,r.stamp),()=>{
        const opts={kind:'file',allowMissing:history}
        const get=()=>r.external?openFileAccess(s.root,[r.path],checkExternal)?.resolve(r.path,opts):projectPath(s.root,path.relative(s.root,r.path),opts)
        const t=get()
        must(t&&t.path===r.path&&(history&&!r.external&&t.missingTree||parentTrail(r.path)===r.parents))
        const stale=stampState(t,r)
        if(stale){must(history);return stale}
        if(verify){const checked=outputSnapshot({get,path:r.path,parents:r.parents},()=>true);must(checked.stamp===r.stamp&&checked.sha256===r.sha256)}
        return {}
      })}catch{}
      if(items.length>=maxItems)break
    }
  }
  for(const r of rows(s)){
    if(items.length>=maxItems)break
    if(writeId||r.turnId!==turnId||r.scope!==sc)continue
    try{add(r.path,token(sc,turnId,r.versionId,r.path,r.stamp),()=>{
      const t=exportTarget(r.path,history);must(t.path===r.path&&r.parents===parentTrail(t.path)&&idPattern.test(r.versionId))
      const stale=stampState(t,r)
      if(stale){must(history);return stale}
      if(verify)must(readHash(t.path,r.stamp,16*1024**2)===r.sha256)
      return {}
    },r.versionId)}catch{}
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
          const opts={kind:'file',allowMissing:history}
          const t=absolute?receiptAccess(s.root,[{files:[f]}],checkExternal)?.resolve(f.path,opts):projectPath(s.root,f.path,opts)
          const prior=f.after.identity
          must(t&&t.path===target&&prior&&idPattern.test(f.after.sha256)&&Number.isSafeInteger(f.after.length)&&
            ['dev','ino','mtimeMs','ctimeMs','mode'].every(k=>Number.isFinite(prior[k])))
          if(!t.stat){must(history);return historical('missing')}
          if(!sameInfo(t.stat,f.after)){
            must(history)
            if(prior.dev!==t.stat.dev||prior.ino!==t.stat.ino){const row=historical('replaced');if(verify&&f.after.length===t.stat.size)row.sameContent=readHash(t.path,identity(fs.lstatSync(t.path,{bigint:true})),96*1024)===f.after.sha256;return row}
            if(f.after.length!==t.stat.size)return historical('changed')
            if(prior.mtimeMs!==t.stat.mtimeMs&&!verify)return historical('changed')
            const row=historical('metadata')
            if(verify){
              const stamp=identity(fs.lstatSync(t.path,{bigint:true}))
              row.sameContent=readHash(t.path,stamp,96*1024)===f.after.sha256
              if(!row.sameContent)return historical('changed')
            }
            return row
          }
          if(verify){const stamp=identity(fs.lstatSync(t.path,{bigint:true}));must(readHash(t.path,stamp,96*1024)===f.after.sha256)}
          return {}
        },undefined,history&&!absolute?capturedVersionId(f,r.id,turnId):undefined)
      }catch{}
    }
  }
  return items
}
const outputFileMax=16*1024**2,outputBatchMax=32*1024**2
function workspaceOutput(root,target){
  const relative=path.relative(root,target)
  return relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)
}
// Snapshot only the declared regular file; both the handle identity and the
// original, non-redirected parent chain must stay stable throughout the hash.
// Reserve byte budget before reading, including a later rejected snapshot.
function outputSnapshot(row,consume){
  const t=row.get()
  must(t?.stat?.isFile()&&t.stat.nlink===1&&t.path===row.path&&parentTrail(t.path)===row.parents)
  const bytes=t.stat.size
  must(Number.isSafeInteger(bytes)&&bytes>=0&&bytes<=outputFileMax&&consume(bytes))
  const stamp=identity(fs.lstatSync(t.path,{bigint:true})),sha256=readHash(t.path,stamp,outputFileMax)
  const after=row.get()
  must(after?.stat?.isFile()&&after.path===t.path&&after.stat.size===bytes&&parentTrail(t.path)===row.parents&&identity(fs.lstatSync(t.path,{bigint:true}))===stamp)
  return {stamp,sha256,bytes}
}
// Capture specifically declared paths immediately before a foreground command
// is submitted. Existing workspace files are eligible only if a new stable
// content hash proves the successful command actually updated that output.
// No directory enumeration, inference from prose, or unchanged old files.
export function planCommandOutputs(db,s,paths,externalAlive){
  const sc=owner(db,s)
  must(Array.isArray(paths)&&paths.length>0&&paths.length<=8)
  const distinct=new Set();let beforeBytes=0
  const consumeBefore=n=>beforeBytes+n<=outputBatchMax?(beforeBytes+=n,true):false
  const rows=paths.map(p=>{
    must(typeof p==='string'&&p.length<=1024)
    const external=absoluteFileName(p)
    // The original parent must exist and remain the same. Do not grant a new
    // directory or an implicitly broadened search when a claimed target is missing.
    const a=external?openFileAccess(s.root,[p],externalAlive):null
    const t=external?a.resolve(p,{kind:'file',allowMissing:true}):safePath(s.root,p,{kind:'file',allowMissing:true})
    const k=t.path.toLowerCase()
    must(goodName(t.path,db)&&!distinct.has(k));distinct.add(k)
    const row={external,path:t.path,existed:!!t.stat,parents:parentTrail(t.path),get:()=>a?a.resolve(p,{kind:'file'}):safePath(s.root,p,{kind:'file'})}
    // Retain the created-only rule for pre-existing files outside the workspace.
    if(row.existed&&workspaceOutput(s.root,row.path))try{row.before=outputSnapshot(row,consumeBefore)}catch{/* no stable preimage, no updated delivery */}
    return row
  })
  must(owner(db,s)===sc)
  return (turnId,callId)=>{
    must(owner(db,s)===sc&&uuid(turnId)&&Number.isSafeInteger(callId))
    const out=[];let afterBytes=0
    const consumeAfter=n=>afterBytes+n<=outputBatchMax?(afterBytes+=n,true):false
    for(const r of rows){
      if(r.existed&&!r.before)continue
      try{
        const value=outputSnapshot(r,consumeAfter)
        if(r.existed&&value.sha256===r.before.sha256)continue
        out.push({scope:sc,turnId,callId,path:r.path,parents:r.parents,stamp:value.stamp,sha256:value.sha256,external:r.external,
          outputKind:r.existed?'updated':'created',...(r.existed?{beforeStamp:r.before.stamp,beforeSha256:r.before.sha256}:{})})
      }catch{/* No proof, no deliverable. */}
    }
    must(owner(db,s)===sc)
    return out
  }
}
export function confirmedWritePaths(db,s,turnId,writeId,alive){try{return uuid(writeId)?candidates(db,s,turnId,alive,null,writeId).map(r=>r.path):[]}catch{return []}}
export function deliveryList(db,s,turnId,alive){try{return candidates(db,s,turnId,alive,null,null,'list')}catch{return []}}
export function deliveryCard(db,s,{turnId,id}={},alive,mode){
  must((mode==='copy'||mode==='recheck')&&typeof id==='string'&&idPattern.test(id))
  const matches=candidates(db,s,turnId,alive,id,null,mode);must(matches.length===1)
  const row=matches[0]
  // List/copy check metadata only. Only recheck takes the bounded hash path.
  return mode==='recheck'&&(!row.state||row.sameContent)?{...row,contentVerified:true}:row
}
// Foreground user actions resolve the originally granted path again, not the
// old content identity. Strict provenance checks remain for tool receipts.
export function currentDelivery(db,s,{turnId,id}={},alive){
  must(typeof id==='string'&&idPattern.test(id))
  let matches
  try{matches=candidates(db,s,turnId,alive,id,null,'current')}catch{throw Error('文件访问权限已失效')}
  if(matches.length!==1)throw Error('当前无权访问此交付文件')
  const row=matches[0];if(row.state==='missing')throw Error('找不到文件')
  return row
}
export function deliveryTarget(db,s,{turnId,id}={},alive){
  must(typeof id==='string'&&idPattern.test(id))
  const matches=candidates(db,s,turnId,alive,id);must(matches.length===1)
  return matches[0]
}
