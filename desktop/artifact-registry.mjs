// Main process only. A conversation describes files; it cannot register them.
// This index joins the broker's tool links to its scoped, applied write journal.
// An explicit native file pick is a separate, in-memory capability, not evidence
// that the agent generated that file. No directory enumeration takes place.
import {mediaBytes} from './media-store.mjs'
import {studioReservations,hiddenStudioVersion} from './background-jobs.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {matchingChange} from './change-state.mjs'
import {previewKind} from './artifact-formats.mjs'
import {maxFileBytes} from './file-changes.mjs'
import {permissionScope} from './permission-policy.mjs'
import {privateResearchText} from './research-sources.mjs'
import {keyProfile} from './runtime-state.mjs'
import {referencePath} from './workspace-search.mjs'
import {isProtectedSegment} from './workspace-paths.mjs'

export const artifactLimits=Object.freeze({items:80,versions:32,picks:16,messages:6000,changes:6000,tools:20000,
  text:2*1024*1024,image:12*1024*1024,binary:16*1024*1024,snapshotChars:1024*1024,deadline:1400})
const L=artifactLimits,privatePicks=new WeakMap(),verified=new WeakMap(),allowedTools=new Set(['write_file','edit_file','apply_patch'])
const idPattern=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const sha=x=>createHash('sha256').update(x).digest('hex'),token=(...xs)=>sha(JSON.stringify(xs))
const isId=x=>typeof x==='string'&&idPattern.test(x),isUUID=x=>typeof x==='string'&&uuid.test(x)
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x),denied=()=>{throw Error('产物不可用：文件范围、版本、内容或安全策略已变化，请刷新后重新选择')}
const must=x=>{if(!x)denied()}
const own=(x,name)=>Object.hasOwn(x,name)
const clipName=/[\p{Cc}\p{Cf}<>:"|?*\\]/u
const credentialName=/(?:^|[._ -])(?:credentials?|secrets?|passwords?|api[-_]?keys?|(?:access|auth|refresh)[-_]?tokens?|tokens?)(?:$|[._ -])/i
const device=/^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i
function safeText(value,secrets){
  if(typeof value!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value))return false
  const normalized=value.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi,(_m,u,x)=>String.fromCharCode(parseInt(u||x,16)))
  return ![value,normalized].some(s=>privateResearchText(s,secrets)||/\b(?:AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{12,}|hf_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{25,})\b|(?:密码|密钥|访问令牌)\s*[:=：]\s*\S+/i.test(s))
}
function knownSecrets(db,add=[]){
  must(Array.isArray(add)&&add.length<=1024)
  const values=[db.key,db.account?.refresh,...add].filter(s=>typeof s==='string'&&s.length)
  const set=new Set(values)
  for(const v of values){
    must(v.length<=16384)
    set.add(JSON.stringify(v).slice(1,-1))
    if(v.length>=6){set.add(Buffer.from(v).toString('base64'));set.add(Buffer.from(v).toString('base64url'))}
  }
  return [...set]
}
const webTypes=Object.freeze(Object.assign(Object.create(null),{
  html:['text/html','html'],htm:['text/html','html'],js:['text/javascript','code'],mjs:['text/javascript','code'],css:['text/css','code'],
  png:['image/png','image'],jpg:['image/jpeg','image'],jpeg:['image/jpeg','image'],webp:['image/webp','image'],gif:['image/gif','image'],ico:['image/x-icon','image'],avif:['image/avif','image'],bmp:['image/bmp','image'],svg:['image/svg+xml','code'],
  woff:['font/woff','image'],woff2:['font/woff2','image'],ttf:['font/ttf','image'],otf:['font/otf','image']
}))
function classified(relative,secrets,web=false){
  if(typeof relative!=='string'||!relative||relative.length>360||clipName.test(relative)||!safeText(relative,secrets))return null
  const parts=relative.split('/'),name=parts.at(-1)
  if(parts.length>12||parts.some(p=>!p||p.length>255||p.startsWith('.')||/[ .]$/.test(p)||device.test(p)||isProtectedSegment(p)||credentialName.test(p)||p.toLowerCase()==='node_modules'))return null
  const format=path.posix.extname(name).slice(1).toLowerCase()
  const kind=web?(webTypes[format]?.[1]||null):previewKind(format)
  if(!kind)return null
  return {path:relative,name,format,kind}
}
function checkedOwnerScope(db,s,checkpointOnly=false,completedStudioRead=false){
  must(s&&typeof db?.key==='string'&&db.key&&(checkpointOnly||db.active===s.id)&&db.sessions?.includes(s)&&!s.retractJournal&&(completedStudioRead||!s.recovery?.length)&&
    !Object.hasOwn(db.profiles||{},db.profile)&&/^(?:user-[1-9]\d{0,15}|key-[a-f0-9]{64})$/.test(db.profile)&&
    db.profile===(db.account?'user-'+db.account.id:keyProfile(db.key)))
  // Background jobs can finish an already-approved write after the user
  // opens another chat. Only the checkpoint hook uses this scoped projection.
  // Keep every owner/project/root/unique-session guard, never grant an action,
  // never switch db.active, and never expose inactive sessions via list/read.
  const identity=permissionScope(checkpointOnly&&db.active!==s.id?{...db,active:s.id}:db,s)
  must(identity)
  const st=fs.lstatSync(identity.root,{bigint:true})
  return {root:identity.root,key:token('artifact-scope-v1',identity.profile,s.id,s.projectId,s.root,String(st.dev),String(st.ino))}
}
const scope=(db,s)=>checkedOwnerScope(db,s,false)
function stamp(st){return [st.dev,st.ino,st.mode,st.size,st.mtimeMs,st.ctimeMs]}
function equalStamp(a,b){return a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i])}
const fileKey=st=>[String(st.dev),String(st.ino)].join(':')
const limitFor=f=>f.kind==='image'?L.image:['pdf','document'].includes(f.kind)?L.binary:L.text
function checked(sc,f,deadline=Date.now()+L.deadline){
  const item=referencePath(sc.root,f.path,'file',undefined,deadline).item
  must(item.relative===f.path&&item.stat.size<=limitFor(f))
  const dirs=f.path.split('/').slice(0,-1),ids=[]
  let dir=sc.root
  for(const part of dirs){
    dir=path.join(dir,part)
    const st=fs.lstatSync(dir,{bigint:true})
    must(st.isDirectory()&&!st.isSymbolicLink());ids.push(fileKey(st))
  }
  const precise=fs.lstatSync(item.path,{bigint:true})
  must(precise.isFile()&&precise.nlink===1n)
  return {item,anchor:token(sc.key,ids),fileKey:fileKey(precise),
    revision:token(String(precise.mtimeNs),String(precise.ctimeNs),String(precise.size),String(precise.mode),fileKey(precise))}
}
function checkedBytes(sc,f,prior,secrets,max){
  const a=prior||checked(sc,f),st=a.item.stat
  must(Number.isSafeInteger(st.size)&&st.size>=0&&st.size<=max)
  const fd=fs.openSync(a.item.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    const opened=fs.fstatSync(fd)
    must(opened.isFile()&&opened.nlink===1&&equalStamp(stamp(opened),stamp(st))&&fileKey(fs.fstatSync(fd,{bigint:true}))===a.fileKey)
    const bytes=Buffer.allocUnsafe(st.size+1)
    let n=0
    while(n<bytes.length){const next=fs.readSync(fd,bytes,n,bytes.length-n,null);if(!next)break;n+=next}
    const b=checked(sc,f)
    must(n===st.size&&b.anchor===a.anchor&&b.revision===a.revision&&equalStamp(stamp(st),stamp(fs.fstatSync(fd)))&&equalStamp(stamp(st),stamp(b.item.stat)))
    const result=bytes.subarray(0,n)
    checkContent(result,f,secrets)
    return result
  }finally{fs.closeSync(fd)}
}
// Only called after explicit selection of the exact HTML resource list.
export function readHtmlResource(db,s,relative,secrets,maxBytes){
  const sc=scope(db,s),known=knownSecrets(db,secrets),f=classified(relative,known)
  must(f&&(f.format==='css'||f.kind==='image'))
  const c=checked(sc,f)
  return checkedBytes(sc,f,c,known,maxBytes)
}
// Only the private scheme handler calls this. Inputs are relative to a broker-
 // authorized entry, never an absolute path supplied by a guest or renderer.
export function readSiteFile(db,s,entry,relative,secrets,{probe=false,single=false}={}){
  const known=knownSecrets(db,secrets),sc=scope(db,s),ext=path.extname(entry).toLowerCase(),dir=path.dirname(entry)
  must((ext==='.html'||ext==='.htm')&&path.isAbsolute(entry)&&path.normalize(entry)===entry)
  const f=classified(relative,known,true)
  if(!f||single&&relative!==path.basename(entry))throw Error('资源不在授权范围')
  const resolved=path.resolve(dir,...relative.split('/')),rel=path.relative(sc.root,resolved).split(path.sep).join('/')
  if(!rel||rel==='..'||rel.startsWith('../')||path.isAbsolute(rel))throw Error('资源不在授权范围')
  const local=classified(rel,known,true);if(!local)throw Error('资源不在授权范围')
  let c
  try{c=checked(sc,local)}catch(e){
    // safePath gives this message only after validating every existing
    // ancestor. Never probe the filesystem after a symlink/permission denial.
    if(e?.message==='工作区路径不存在')throw Error('找不到文件')
    let checkedSize
    try{checkedSize=referencePath(sc.root,local.path,'file').item.stat.size}catch{}
    if(checkedSize>limitFor(local))throw Error('资源超过读取限制')
    throw Error('资源不在授权范围')
  }
  if(probe)return {revision:c.revision,anchor:c.anchor}
  const bytes=checkedBytes(sc,local,c,known,limitFor(local))
  return {bytes,mime:webTypes[f.format][0],revision:c.revision,anchor:c.anchor}
}
// Explicit grants outside a project cover precisely that one document. The
// caller validates its original owner/parent/receipt before and after reading.
export function resolveHtmlPath(db,s,id,{secrets=[],picked=[]}={}){
  const sc=scope(db,s),known=knownSecrets(db,secrets)
  let f,anchors
  for(const h of pickedList(picked)){
    if(h?.id!==id)continue
    const p=privatePicks.get(h);must(p&&p.scope===sc.key)
    f=p.f;anchors=[p.anchor];break
  }
  if(!f){
    const group=derive(db,s,sc,known).groups.find(x=>x.id===id)
    must(group&&group.kind==='html')
    f=group;anchors=group.versions.map(v=>v.file.artifactCapture?.anchor).filter(Boolean)
  }
  must(f.kind==='html')
  const file=path.resolve(sc.root,...f.path.split('/'))
  const probe=readSiteFile(db,s,file,path.basename(file),secrets,{probe:true})
  if(anchors.length&&!anchors.includes(probe.anchor))throw Error('文件访问权限已失效')
  return file
}
export function readSingleWebEntry(db,s,file,secrets,check,probe=false){
  const known=knownSecrets(db,secrets),name=path.basename(file),f=classified(name,known,true)
  must(f?.kind==='html'&&check()===file)
  const a=fs.lstatSync(file,{bigint:true}),rev=x=>[x.dev,x.ino,x.ctimeNs,x.mtimeNs,x.size].join(':')
  must(a.isFile()&&!a.isSymbolicLink()&&a.nlink===1n&&a.size<=BigInt(L.text))
  if(probe)return {revision:rev(a)}
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    must(rev(fs.fstatSync(fd,{bigint:true}))===rev(a))
    const bytes=Buffer.alloc(Number(a.size)+1);let n=0
    while(n<bytes.length){const next=fs.readSync(fd,bytes,n,bytes.length-n,null);if(!next)break;n+=next}
    must(n===Number(a.size)&&rev(fs.fstatSync(fd,{bigint:true}))===rev(a)&&check()===file&&rev(fs.lstatSync(file,{bigint:true}))===rev(a))
    const result=bytes.subarray(0,n);checkContent(result,f,known)
    return {bytes:result,revision:rev(a),mime:'text/html'}
  }finally{fs.closeSync(fd)}
}
function checkContent(bytes,f,secrets){
  if(['image','document','pdf'].includes(f.kind)){
    // Never interpret arbitrary binary as HTML/text. Actual PDF/OOXML/image
    // decoding and type verification belong to the isolated format parser.
    for(const s of secrets)must(!bytes.includes(Buffer.from(s))&&!bytes.includes(Buffer.from(s,'utf16le')))
    return
  }
  const utf16=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8'
  must(safeText(new TextDecoder(utf16,{fatal:true}).decode(bytes),secrets))
}
function info(entry){return record(entry)&&isId(entry.sha256)&&Number.isSafeInteger(entry.length)&&entry.length>=0&&entry.length<=maxFileBytes&&
  record(entry.identity)&&['dev','ino','mtimeMs','ctimeMs','mode'].every(k=>Number.isFinite(entry.identity[k]))}
function sameInfo(a,b){return info(a)&&info(b)&&a.length===b.length&&a.sha256===b.sha256&&['dev','ino','mtimeMs','ctimeMs','mode'].every(k=>a.identity[k]===b.identity[k])}
function validReceipt(db,s,r){
  return r?.version===1&&isUUID(r.id)&&matchingChange(db,s,r)&&allowedTools.has(r.kind)&&Number.isSafeInteger(r.createdAt)&&r.createdAt>0&&
    Array.isArray(r.files)&&r.files.length>0&&r.files.length<=8&&r.files.every(f=>record(f)&&typeof f.path==='string'&&f.path.length<=4096&&f.state==='applied'&&(f.after===null||info(f.after)))&&
    new Set(r.files.map(f=>f.path.toLowerCase())).size===r.files.length
}
function snapshotBytes(data,expected){
  must(typeof data==='string'&&data.length===4*Math.ceil(expected.length/3))
  const bytes=Buffer.from(data,'base64')
  must(bytes.length===expected.length&&bytes.toString('base64')===data&&sha(bytes)===expected.sha256)
  return bytes
}
// Optional, non-fatal final checkpoint enrichment. Never edit an older receipt
// to evict snapshots: its hash may already be sealed by a retraction checkpoint.
export function captureAppliedArtifact(db,s,receipt,{secrets=[]}={}){
  let count=0
  try{
    must(s.changes?.includes(receipt)&&s.changes.length<=L.changes&&receipt.state==='applied'&&validReceipt(db,s,receipt))
    const sc=checkedOwnerScope(db,s,true),known=knownSecrets(db,secrets)
    let budget=L.snapshotChars
    for(const r of s.changes){
      if(!Array.isArray(r?.files)||r.files.length>32)return 0
      for(const f of r.files)budget-=typeof f?.artifactCapture?.data==='string'?f.artifactCapture.data.length:0
    }
    const deadline=Date.now()+L.deadline
    for(const file of receipt.files){
      if(!file.after||file.externalParent||own(file,'artifactCapture'))continue
      file.artifactCapture={v:1,blocked:true}
      try{
        const f=classified(file.path,known)
        must(f&&['text','code','html'].includes(f.kind)&&Date.now()<deadline)
        const check=checked(sc,f,deadline)
        must(matchDisk(file.after,check))
        const bytes=checkedBytes(sc,f,check,known,maxFileBytes)
        must(sha(bytes)===file.after.sha256)
        const data=bytes.toString('base64'),saved={v:1,scope:sc.key,anchor:check.anchor}
        if(data.length<=budget){saved.data=data;budget-=data.length}
        file.artifactCapture=saved;count++
      }catch{/* The applied write stays valid even if preview policy denies it. */}
    }
  }catch{/* No file mutation, approval, retry or model request. */}
  return count
}
function matchDisk(e,c){
  return info(e)&&e.length===c.item.stat.size&&Object.keys(e.identity).length===5&&
    ['dev','ino','mtimeMs','ctimeMs','mode'].every(k=>e.identity[k]===c.item.stat[k])
}
// A hint for the card, not a capability. The catalog and readArtifactVersion
// independently check current scope and the exact version before reading.
const generatedId=(scopeKey,key)=>token('generated',scopeKey,key)
const versionFor=(id,changeId,turnId,digest)=>token(id,changeId,turnId,digest)
export function capturedVersionId(file,changeId,turnId){
  const cap=file?.artifactCapture
  if(!cap||!isId(cap.scope)||!safeCapture(file,{key:cap.scope})||typeof cap.data!=='string'||!isId(file.after?.sha256))return
  return versionFor(generatedId(cap.scope,file.path.toLowerCase()),changeId,turnId,file.after.sha256)
}
function safeCapture(f,sc){return f.artifactCapture?.v===1&&!f.artifactCapture.blocked&&f.artifactCapture.scope===sc.key&&isId(f.artifactCapture.anchor)}

// Derive the graph solely from authenticated session state; do not inspect
// model prose, tool parameters/output, file hyperlinks or the workspace.
function derive(db,s,sc,known){
  const messages=s.messages,changes=s.changes
  if(!Array.isArray(messages)||!Array.isArray(changes)||messages.length>L.messages||changes.length>L.changes)return {groups:[],truncated:true}
  const linked=new Map(),repeats=new Set(),turns=new Set()
  let calls=0
  for(let i=1;i<messages.length;i++){
    const m=messages[i],u=messages[i-1]
    if(m?.role!=='assistant'||!isUUID(m.turnId)||u?.role!=='user'||u.turnId!==m.turnId||!Array.isArray(m.tools))continue
    if(turns.has(m.turnId))return {groups:[],truncated:true}
    turns.add(m.turnId);calls+=m.tools.length
    if(calls>L.tools)return {groups:[],truncated:true}
    for(const t of m.tools){
      if(!allowedTools.has(t?.name)||!isUUID(t.changeId)||t.phase!=='completed'||t.decision==='denied')continue
      if(linked.has(t.changeId))repeats.add(t.changeId)
      linked.set(t.changeId,{turnId:m.turnId,name:t.name})
    }
  }
  const journalIds=new Set(),duplicates=new Set()
  for(const r of changes){if(journalIds.has(r?.id))duplicates.add(r?.id);journalIds.add(r?.id)}
  const groups=new Map(),last=new Map()
  let truncated=false
  for(const r of changes){
    const link=linked.get(r?.id)
    if(!link||duplicates.has(r.id)||repeats.has(r.id)||link.name!==r.kind||!validReceipt(db,s,r)||!['applied','undone'].includes(r.state))continue
    for(const file of r.files){
      const f=classified(file.path,known)
      if(!f||!['text','code','html'].includes(f.kind))continue
      const key=f.path.toLowerCase(),prior=last.get(key)
      last.delete(key)
      if(prior&&sameInfo(prior.file.after,file.before)&&typeof file.before?.data==='string')prior.nextBefore=file.before
      if(!file.after||r.state!=='applied'||r.undoPending||(own(file,'artifactCapture')&&!safeCapture(file,sc)))continue
      const group=groups.get(key)||{...f,id:generatedId(sc.key,key),source:'generated',count:0,versions:[]}
      groups.delete(key);groups.set(key,group)
      const number=++group.count
      const v={id:versionFor(group.id,r.id,link.turnId,file.after.sha256),number,turnId:link.turnId,createdAt:r.createdAt,size:file.after.length,file}
      group.versions.unshift(v);last.set(key,v)
      if(group.versions.length>L.versions){truncated=true;group.versions.pop()}
      if(groups.size>L.items){truncated=true;const oldest=groups.keys().next().value;groups.delete(oldest);last.delete(oldest)}
    }
  }
  return {groups:[...groups.values()].reverse(),truncated}
}
// The encrypted session owns each version. Pixels can be inline or in the media store.
// Only an approved broker result in the original authenticated turn can surface.
// The ordinary workspace write journal and its size/undo limits remain unchanged.
function studioScope(db,s,completedRead=false,background=false){
  if(s?.root||s?.projectId)return checkedOwnerScope(db,s,background,completedRead)
  must(s&&isUUID(s.id)&&(background?db.sessions?.includes(s):s===db.sessions?.find(x=>x.id===db.active))&&db.sessions.filter(x=>x.id===s.id).length===1&&!s.archived&&!s.retractJournal&&(completedRead||!s.recovery?.length)&&!!db.key&&!Object.hasOwn(db.profiles||{},db.profile)&&
    /^(?:user-[1-9]\d{0,15}|key-[a-f0-9]{64})$/.test(db.profile)&&db.profile===(db.account?'user-'+db.account.id:keyProfile(db.key)))
  return {key:token('studio-rootless-v1',db.profile,s.id)}
}
export const studioVersionLimit=64
const studioBook=s=>Array.isArray(s.studioImages)&&s.studioImages.length<=studioVersionLimit?s.studioImages:[]
const validImageEntry=(r,sc)=>r?.v===1&&r.scope===sc.key&&isId(r.id)&&isId(r.versionId)&&isId(r.sha256)&&isUUID(r.turnId)&&Number.isSafeInteger(r.number)&&r.number>=1&&r.number<=studioVersionLimit&&Number.isSafeInteger(r.callId)&&r.callId>=0&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=6*1024*1024&&((typeof r.data==='string'&&r.data.length===4*Math.ceil(r.size/3))||(r.data===undefined&&Number.isSafeInteger(r.media)&&r.media>=0))
function studioGroups(s,sc){
  if(!Array.isArray(s.messages)||s.messages.length>L.messages)return []
  const valid=new Set();let scanned=0
  for(let i=1;i<s.messages.length;i++){const a=s.messages[i],u=s.messages[i-1]
    if(a?.role!=='assistant'||u?.role!=='user'||u.turnId!==a.turnId||!Array.isArray(a.tools))continue
    scanned+=a.tools.length;if(scanned>L.tools)return []
    for(const t of a.tools)if(t?.name==='manbo_image'&&t.decision==='allowed'&&t.phase==='completed'&&isId(t.studioImageVersion))
      valid.add(a.turnId+':'+t.callId+':'+t.studioImageVersion)
  }
  for(const bg of s.backgroundRuns||[]){
    if(bg?.source&&bg.phase==='completed'&&bg.sessionId===s.id&&isId(bg.artifactVersion)&&s.messages.some(a=>a.role==='assistant'&&a.turnId===bg.originTurnId&&a.tools?.some(t=>t.name==='manbo_image'&&t.callId===bg.toolCallId&&t.backgroundTaskId===bg.id&&t.decision==='allowed')))valid.add(bg.originTurnId+':'+bg.toolCallId+':'+bg.artifactVersion)
  }
  const groups=new Map()
  for(const r of studioBook(s)){
    if(hiddenStudioVersion(s,r?.versionId)||!validImageEntry(r,sc)||!valid.has(r.turnId+':'+r.callId+':'+r.versionId))continue
    const name='图像-'+r.id.slice(0,8)+'.png',g=groups.get(r.id)||{id:r.id,path:name,name,kind:'image',format:'png',source:'studio',versions:[]}
    g.versions.unshift({id:r.versionId,number:r.number,state:'snapshot',size:r.size,turnId:r.turnId,createdAt:r.createdAt,reference:'I-'+r.versionId.slice(0,16)})
    g.latestVersionId=r.versionId;groups.delete(r.id);groups.set(r.id,g)
  }return [...groups.values()].reverse()
}
export const studioOwner=(db,s)=>studioScope(db,s,true,true).key
export function studioCapacity(db,s,reservation){
  studioScope(db,s,!!reservation?.source,!!reservation)
  const held=studioReservations(db,s,reservation)
  const n=studioBook(s).reduce((a,x)=>a+(x?.data?.length||0),0)
  const total=[db,...Object.values(db.profiles||{})].reduce((sum,b)=>sum+(b.sessions||[]).reduce((v,x)=>v+studioBook(x).reduce((a,r)=>a+(r?.data?.length||0),0),0),0)
  must(n+held.session*8*1024*1024<=16*1024*1024&&total+held.global*8*1024*1024<=56*1024*1024&&studioBook(s).length+held.session<studioVersionLimit)
}
// Renderer receives only trusted, immutable version selectors bound to the
// originating completed tool turn. Pixels remain in the artifact broker.
export function studioMessageArtifacts(db,s){
  if(!s||!studioBook(s).length)return []
  try{return studioGroups(s,studioScope(db,s,true)).flatMap(g=>g.versions.map(v=>({id:g.id,versionId:v.id,name:g.name,turnId:v.turnId,number:v.number,reference:v.reference})))}
  catch{return []}
}
export function studioRefs(db,s){
  const groups=studioGroups(s,studioScope(db,s))
  return groups.flatMap(g=>g.versions.map(v=>({label:v.reference,id:g.id,versionId:v.id,name:g.name+' v'+v.number})))
}
export function stageStudioResult(db,s,item,answer,image,parent=null,reservation=null){
  const bg=!!reservation?.source
  if(reservation)must(s.backgroundRuns?.includes(reservation)&&reservation.phase==='running'&&reservation.submitted&&reservation.profile===db.profile&&reservation.originTurnId===answer.turnId&&reservation.toolCallId===item.callId&&reservation.sessionId===s.id&&reservation.referenceVersion===(parent?.versionId||''))
  const sc=studioScope(db,s,bg,bg);studioCapacity(db,s,reservation)
  must(item.name==='manbo_image'&&item.decision==='allowed'&&(bg?(item.backgroundTaskId===reservation.id&&['completed','executing'].includes(item.phase)&&s.messages.includes(answer)):(item.phase==='executing'&&answer===s.messages.at(-1)))&&answer.tools.includes(item)&&isUUID(answer.turnId)&&
    Buffer.isBuffer(image.bytes)&&image.bytes.length>0&&image.bytes.length<=6*1024*1024&&image.sha256===sha(image.bytes))
  const groups=studioGroups(s,sc)
  must(!parent||groups.some(g=>g.id===parent.id&&g.versions.some(v=>v.id===parent.versionId)))
  const id=parent?.id||token('studio',sc.key,randomUUID()),versionId=token('studio-version',id,randomUUID())
  const number=1+studioBook(s).filter(r=>r.id===id).length
  const entry={v:1,scope:sc.key,id,versionId,number,turnId:answer.turnId,callId:item.callId,createdAt:Date.now(),size:image.bytes.length,sha256:image.sha256,data:image.bytes.toString('base64')}
  ;(s.studioImages??=[]).push(entry);if(!bg)item.studioImageVersion=versionId
  return {versionId,ref:'I-'+versionId.slice(0,16),number}
}
function studioHit(s,sc,request){
  const g=studioGroups(s,sc).find(v=>v.id===request.id),v=g?.versions.find(v=>v.id===request.versionId)
  if(!v)return null
  return {g,v,r:studioBook(s).find(r=>r.versionId===v.id&&r.id===g.id)}
}
const pickedVersion=(p,c)=>({id:token(p.id,c.revision),number:1,state:'workspace',createdAt:Math.trunc(c.item.stat.mtimeMs),size:c.item.stat.size})
export function createPickedArtifact(db,s,absolutePath,{secrets=[]}={}){
  try{
    const sc=scope(db,s),known=knownSecrets(db,secrets)
    must(typeof absolutePath==='string'&&/^[a-z]:\\/i.test(absolutePath)&&path.resolve(absolutePath)===absolutePath)
    const relative=path.relative(sc.root,absolutePath).split(path.sep).join('/'),f=classified(relative,known)
    must(f)
    const c=checked(sc,f)
    must(c.item.path.toLowerCase()===absolutePath.toLowerCase())
    const bytes=checkedBytes(sc,f,c,known,limitFor(f))
    const id=token('picked',sc.key,randomUUID()),handle=Object.freeze({id,...f})
    privatePicks.set(handle,{id,f,scope:sc.key,anchor:c.anchor,fileKey:c.fileKey,revision:c.revision,digest:sha(bytes)})
    return handle
  }catch{denied()}
}
function checkedPick(sc,h,known,deadline){
  const p=privatePicks.get(h)
  if(!p||p.scope!==sc.key||!classified(p.f.path,known))return null
  const c=checked(sc,p.f,deadline)
  if((p.f.kind!=='html'&&p.fileKey!==c.fileKey)||p.anchor!==c.anchor)return null
  return {p,c,v:pickedVersion(p,c)}
}
function pickedList(x){return Array.isArray(x)?[...new Set(x.slice(0,L.picks))]:[]}
function rememberVerified(s,id,known){
  let cache=verified.get(s)
  if(!cache)verified.set(s,cache=new Map())
  cache.delete(id);cache.set(id,token(known))
  if(cache.size>64)cache.delete(cache.keys().next().value)
}
const state=v=>typeof v.file.artifactCapture?.data==='string'||v.nextBefore?'snapshot':'receipt'
function publicVersion(v){return {id:v.id,number:v.number,turnId:v.turnId,createdAt:v.createdAt,size:v.size,state:state(v)}}
export function artifactCatalog(db,s,{secrets=[],picked=[]}={}){
  const items=[]
  let truncated=false
  try{
    const sc=studioScope(db,s,true),known=knownSecrets(db,secrets),deadline=Date.now()+L.deadline
    if(!s.root||s.recovery?.length)return {items:studioGroups(s,sc),truncated:false}
    for(const h of pickedList(picked)){
      try{
        const result=checkedPick(sc,h,known,deadline)
        if(!result)continue
        const {p,v}=result
        items.push({id:p.id,...p.f,source:'picked',versions:[v],latestVersionId:v.id})
      }catch{}
    }
    items.unshift(...studioGroups(s,sc).slice(0,Math.max(0,L.items-items.length)))
    const found=derive(db,s,sc,known)
    truncated=found.truncated||picked.length>L.picks
    for(const group of found.groups){
      if(items.length>=L.items||Date.now()>=deadline){truncated=true;break}
      try{
        const c=checked(sc,group,deadline)
        const versions=group.versions.filter(v=>!v.file.artifactCapture||v.file.artifactCapture.anchor===c.anchor).map(publicVersion)
        if(!versions.length)continue
        const {id,path,name,format,kind,source}=group
        items.push({id,path,name,format,kind,source,latestVersionId:versions[0].id,versions})
      }catch{}
    }
  }catch{return {items:[],truncated:false}}
  return {items,truncated}
}
// Pin both sides to readable generated snapshots. An external edit must
// not be displaced merely because the user can still preview old versions.
export function restoreVersions(db,s,id,versionId,currentHash,options={}){
  const sc=studioScope(db,s,true),known=knownSecrets(db,options.secrets||[])
  const group=derive(db,s,sc,known).groups.find(g=>g.id===id)
  const selected=group?.versions.find(v=>v.id===versionId)
  const current=group?.versions.find(v=>v.file.after.sha256===currentHash&&state(v)==='snapshot')
  if(!selected||state(selected)!=='snapshot')throw Error('该版本没有可用快照，未恢复。')
  if(!current)throw Error('当前文件有未保存在历史中的更改，请先另存副本。')
  if(selected.file.after.sha256===currentHash)throw Error('当前文件已是所选版本的内容。')
  const prior=readArtifactVersion(db,s,{id,versionId:current.id},options)
  const target=readArtifactVersion(db,s,{id,versionId},options)
  must(prior.source==='generated'&&target.source==='generated'&&prior.path===target.path&&prior.sha256===currentHash)
  return {from:current.number,to:selected.number,target}
}
export function readArtifactVersion(db,s,request,{secrets=[],picked=[]}={}){
  try{
    must(record(request)&&Object.keys(request).length===2&&isId(request.id)&&isId(request.versionId))
    const sc=studioScope(db,s,true),known=knownSecrets(db,secrets)
    const studio=studioHit(s,sc,request)
    if(studio){const {g,r}=studio,bytes=mediaBytes(db,r);checkContent(bytes,g,known);rememberVerified(s,r.versionId,known);return {id:g.id,path:g.path,name:g.name,format:'png',kind:'image',source:'studio',turnId:r.turnId,versionId:r.versionId,bytes,sha256:r.sha256}}
    must(s.root&&!s.recovery?.length)
    for(const h of pickedList(picked)){
      if(h?.id!==request.id)continue
      const hit=checkedPick(sc,h,known)
      must(hit&&hit.v.id===request.versionId)
      const {p,c,v}=hit,bytes=checkedBytes(sc,p.f,c,known,limitFor(p.f)),digest=sha(bytes)
      if(p.revision===c.revision)must(p.digest===digest)
      p.revision=c.revision;p.digest=digest
      rememberVerified(s,v.id,known)
      return {...p.f,id:p.id,source:'picked',versionId:v.id,bytes,sha256:digest}
    }
    const group=derive(db,s,sc,known).groups.find(g=>g.id===request.id)
    const v=group?.versions.find(x=>x.id===request.versionId)
    must(v)
    const {file}=v,c=checked(sc,group),cap=file.artifactCapture
    if(cap)must(safeCapture(file,sc)&&cap.anchor===c.anchor)
    let bytes
    if(typeof cap?.data==='string')bytes=snapshotBytes(cap.data,file.after)
    else if(v.nextBefore){
      // Legacy receipts lack a root inode anchor. Prove that a generated
      // post-image still matches this path before serving an older backup.
      if(!cap)must(group.versions.some(x=>matchDisk(x.file.after,c)))
      bytes=snapshotBytes(v.nextBefore.data,file.after)
    }else{
      must(matchDisk(file.after,c))
      bytes=checkedBytes(sc,group,c,known,maxFileBytes)
      must(sha(bytes)===file.after.sha256)
    }
    checkContent(bytes,group,known)
    const {path,name,format,kind,id,source}=group
    rememberVerified(s,v.id,known)
    return {path,name,format,kind,id,source,turnId:v.turnId,versionId:v.id,bytes,sha256:file.after.sha256}
  }catch{denied()}
}

// Cheap revocation check exclusively for an already verified, displayed
// immutable preview. It cannot supply bytes or authorize open/export. A
// changed credential set, retraction, ignored path, replaced picked inode
// or edited picked file invalidates the view without rereading its contents.
export function isArtifactVersionCurrent(db,s,request,{secrets=[],picked=[]}={}){
  try{
    must(record(request)&&Object.keys(request).length===2&&isId(request.id)&&isId(request.versionId))
    const sc=studioScope(db,s,true),known=knownSecrets(db,secrets)
    must(verified.get(s)?.get(request.versionId)===token(known))
    if(studioHit(s,sc,request))return true
    must(s.root&&!s.recovery?.length)
    for(const h of pickedList(picked)){
      if(h?.id===request.id)return checkedPick(sc,h,known)?.v.id===request.versionId
    }
    const group=derive(db,s,sc,known).groups.find(g=>g.id===request.id),v=group?.versions.find(x=>x.id===request.versionId)
    must(v)
    const c=checked(sc,group),cap=v.file.artifactCapture,expected=v.file.after
    if(cap)must(safeCapture(v.file,sc)&&cap.anchor===c.anchor)
    if(typeof cap?.data==='string')return cap.data.length===4*Math.ceil(expected.length/3)
    if(v.nextBefore)return v.nextBefore.data.length===4*Math.ceil(expected.length/3)&&(!!cap||group.versions.some(x=>matchDisk(x.file.after,c)))
    return matchDisk(expected,c)
  }catch{return false}
}
