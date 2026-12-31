import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {previewKind} from './artifact-formats.mjs'
import {isProtectedSegment} from './workspace-paths.mjs'

// Trusted main-process boundary. Never accept a destination or a ticket over IPC.
// inspect is read-only. The host shows its own overwrite prompt and revalidates
// the session, source version and original bytes before calling write, synchronously.
const MAX=16*1024*1024,tickets=new WeakMap()
const bad='不能导出到此位置。请选择本地普通文件，保留原扩展名，并避开系统、隐藏和凭据目录。'
const changed='目标文件或目录已变化；未覆盖该文件。请重新选择导出位置。'
const must=(ok,message=bad)=>{if(!ok)throw Error(message)}
const lower=x=>x.toLowerCase(),eq=(a,b)=>lower(a)===lower(b)
const protectedName=/(?:^|[ ._-])(?:credentials?|secrets?|passwords?|api[-_]?keys?|(?:access|auth|refresh)[-_]?tokens?|tokens?)(?:$|[ ._-])/i
const reserved=/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:[ .]|$)/i
const badDir=/^(?:appdata|programdata|windows|program files(?: \(x86\))?|system volume information|recovery|node_modules|startup|start menu|windows ?powershell|release-keys|manbo-agent-backups)$/i
const startupFile=/^(?:autorun\.inf|desktop\.ini|ntuser(?:\..*)?|(?:[\w.-]+_)?profile\.ps1)$/i
const ext=n=>path.win32.extname(n).slice(1).toLowerCase()
function parts(file){
  must(process.platform==='win32'&&typeof file==='string'&&file.length<=1024&&/^[a-z]:\\/i.test(file)&&!file.includes('/')&&path.win32.normalize(file)===file)
  const ps=file.slice(3).split('\\');must(ps.length>=2&&ps.length<=24)
  for(const n of ps){
    const k=n.normalize('NFKC')
    must(n.length>0&&n.length<=255&&k.length>0&&!/^[.$ ]|[. ]$|[<>:"|?*\\/\p{Cc}\p{Cf}]/u.test(k)&&!reserved.test(k)&&!badDir.test(k)&&!isProtectedSegment(k)&&!protectedName.test(k))
  }
  must(!startupFile.test(ps.at(-1).normalize('NFKC')))
  return ps
}
function roots(extra){
  must(Array.isArray(extra)&&extra.length<=40)
  return [...extra,path.dirname(process.execPath),...['APPDATA','LOCALAPPDATA','SystemRoot','WINDIR','ProgramFiles','ProgramFiles(x86)','ProgramData','ProgramW6432','CommonProgramFiles'].map(k=>process.env[k]).filter(Boolean)].flatMap(v=>{
    must(typeof v==='string'&&path.win32.isAbsolute(v))
    const literal=path.win32.resolve(v);let actual
    try{actual=fs.realpathSync.native(literal)}catch(e){must(e.code==='ENOENT'||e.code==='ENOTDIR')}
    return [literal,...(actual?[actual]:[])].map(lower)
  })
}
function allowed(file,blocked){
  const f=lower(file);must(!blocked.some(d=>f===d||f.startsWith(d.endsWith('\\')?d:d+'\\')))
}
const stat=p=>fs.lstatSync(p,{bigint:true})
const id=s=>[s.dev,s.ino,s.birthtimeNs].join('/')
const stamp=s=>[id(s),s.size,s.mtimeNs,s.ctimeNs,s.mode,s.nlink].join('/')
function timebox(){return {until:Date.now()+5000,attrs:new Map(),volumes:new Map()}}
function osRead(ctx,exe,args){
  // Fixed inbox Windows utilities, absolute image, read-only switches, never
  // cmd.exe/PowerShell/PATH or user-selected code. Windows file attributes and
  // arbitrary reparse tags are not exposed by Node's public fs.Stats API.
  const sys=process.env.SystemRoot;must(typeof sys==='string'&&/^[a-z]:\\[^<>:"|?*\p{Cc}]+$/iu.test(sys))
  const dir=path.win32.join(sys,'System32'),ms=ctx.until-Date.now();must(ms>0)
  const r=spawnSync(path.win32.join(dir,exe),args,{cwd:dir,shell:false,windowsHide:true,timeout:Math.min(1500,ms),maxBuffer:65536,encoding:'buffer',stdio:['ignore','pipe','pipe']})
  must(!r.error&&!r.signal&&r.status!==null)
  return [r.status,Buffer.concat([r.stdout,r.stderr]).toString('latin1').trimEnd()]
}
function volume(ctx,drive){
  const key=lower(drive);if(ctx.volumes.has(key))return ctx.volumes.get(key)
  // A drive-letter path may still be a network mapping or substituted root.
  const [rc,out]=osRead(ctx,'mountvol.exe',[drive,'/L'])
  must(rc===0&&/^\s*\\\\\?\\Volume\{[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\}\\\s*$/i.test(out))
  const guid=out.trim().toLowerCase();ctx.volumes.set(key,guid);return guid
}
function attrs(ctx,file,s,leaf){
  const key=lower(file),rev=stamp(s),old=ctx.attrs.get(key)
  if(old?.rev===rev){must(!leaf||!old.readonly);return}
  const [code,msg]=osRead(ctx,'fsutil.exe',['reparsepoint','query',file])
  // ERROR_NOT_A_REPARSE_POINT is language-independent. Access denied,
  // unsupported filesystem, unavailable helper, and unknown output fail closed.
  must(code===1&&/^\D{0,40}4390[ \t]*:/u.test(msg))
  let readonly=false
  if(file.length!==3){
    const [rc,out]=osRead(ctx,'attrib.exe',[file,'/L'])
    const fields=/^([A-Z ]{1,30})[A-Za-z]:\\[^\r\n]+$/.exec(out)
    must(rc===0&&fields&&!/[HSOU]/.test(fields[1]));readonly=fields[1].includes('R')
  }
  ctx.attrs.set(key,{rev,readonly});must(!leaf||!readonly)
}
function walk(ctx,file,ps,dest){
  const drive=file.slice(0,3),chain=[volume(ctx,drive)];let p=drive,last
  for(let i=-1;i<ps.length;i++){
    if(i>=0)p=path.win32.join(p,ps[i])
    const leaf=i===ps.length-1;let s
    try{s=stat(p)}catch(e){if(dest&&leaf&&e.code==='ENOENT')return {chain,file:null};throw e}
    must(!s.isSymbolicLink()&&s.ino!==0n&&(leaf?s.isFile()&&s.nlink===1n:s.isDirectory())&&eq(fs.realpathSync.native(p),p))
    attrs(ctx,p,s,dest&&leaf)
    if(leaf)last=s;else chain.push(id(s))
  }
  return {chain,file:last}
}
function fingerprint(file,expected){
  must(expected.isFile()&&!expected.isSymbolicLink()&&expected.nlink===1n&&expected.size>=0n&&expected.size<=BigInt(MAX))
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    const opened=fs.fstatSync(fd,{bigint:true});must(stamp(opened)===stamp(expected)&&opened.isFile()&&opened.nlink===1n,changed)
    // Don't readFileSync on an untrusted growing file. Check one extra byte.
    const size=Number(opened.size),buf=Buffer.allocUnsafe(Math.min(65536,size+1)),h=createHash('sha256')
    let n=0
    while(n<=size){const got=fs.readSync(fd,buf,0,Math.min(buf.length,size+1-n),n);if(!got)break;h.update(buf.subarray(0,got));n+=got}
    must(n===size&&stamp(fs.fstatSync(fd,{bigint:true}))===stamp(opened)&&stamp(stat(file))===stamp(opened),changed)
    return {id:id(opened),stamp:stamp(opened),stable:[id(opened),opened.size,opened.mtimeNs,opened.mode,opened.nlink].join('/'),hash:h.digest('hex')}
  }finally{fs.closeSync(fd)}
}
function snapshot(t,ctx){
  if(t.snapshotDigest){
    const dst=walk(ctx,t.destination,t.dstParts,true)
    return {parents:dst.chain.join('|'),source:t.snapshotDigest,target:dst.file?fingerprint(t.destination,dst.file):null}
  }
  const src=walk(ctx,t.source,t.srcParts,false),dst=walk(ctx,t.destination,t.dstParts,true)
  must(src.file.size<=BigInt(MAX)&&(!dst.file||id(src.file)!==id(dst.file)))
  return {parents:src.chain.join('|')+'!'+dst.chain.join('|'),source:stamp(src.file),target:dst.file?fingerprint(t.destination,dst.file):null}
}
function recheck(t,ctx){
  const n=snapshot(t,ctx),s=t.seen
  must(n.parents===s.parents&&n.source===s.source&&n.target?.stamp===s.target?.stamp&&n.target?.hash===s.target?.hash,changed)
}
// Encrypted, immutable generated bytes have no physical workspace source.
// Retain all destination checks and pin the digest to this single-use ticket.
function immutableTicket(destination,digest,protectedRoots,restore){
  const dstParts=parts(destination)
  must(/^[a-f0-9]{64}$/.test(digest)&&(restore?previewKind(ext(destination)):ext(destination)==='png'))
  allowed(destination,roots(protectedRoots))
  const t={destination,dstParts,snapshotDigest:digest}
  t.seen=snapshot(t,timebox())
  if(restore)must(t.seen.target)
  const ticket=Object.freeze(restore?{currentHash:t.seen.target.hash}:{exists:!!t.seen.target})
  tickets.set(ticket,t)
  return ticket
}
export function inspectStudioExport({destination,digest,protectedRoots=[]}={}){
  try{return immutableTicket(destination,digest,protectedRoots,false)}catch{throw Error(bad)}
}
export function inspectRestore({destination,digest,protectedRoots=[]}={}){
  try{return immutableTicket(destination,digest,protectedRoots,true)}
  catch{throw Error('无法安全核对原文件，未恢复。')}
}
export function inspectExportDestination({destination,source,name,protectedRoots=[]}={}){
  try{
    const dstParts=parts(destination),srcParts=parts(source),blocked=roots(protectedRoots)
    must(!eq(destination,source)&&typeof name==='string'&&eq(srcParts.at(-1),name)&&previewKind(ext(name))&&ext(destination)===ext(name))
    allowed(destination,blocked);allowed(source,blocked)
    const t={destination,source,dstParts,srcParts};t.seen=snapshot(t,timebox())
    const ticket=Object.freeze({exists:!!t.seen.target});tickets.set(ticket,t);return ticket
  }catch{throw Error(bad)}
}
// Only remove the specific private file/dir created by this operation, under
// the same parent. Never recurse, follow a link, or clean unfamiliar entries.
function sameObject(file,identity){
  if(!identity)return false
  try{const s=stat(file);return !s.isSymbolicLink()&&id(s)===identity&&eq(fs.realpathSync.native(file),file)}catch{return false}
}
export function writeArtifactExport(ticket,bytes){
  const t=tickets.get(ticket);must(t,changed);tickets.delete(ticket)
  must(bytes instanceof Uint8Array&&bytes.byteLength<=MAX&&!(typeof SharedArrayBuffer!=='undefined'&&bytes.buffer instanceof SharedArrayBuffer))
  if(t.snapshotDigest)must(createHash('sha256').update(bytes).digest('hex')===t.snapshotDigest,changed)
  const ctx=timebox();try{recheck(t,ctx)}catch{throw Error(changed)}
  const parent=path.win32.dirname(t.destination),parentId=id(stat(parent))
  const dir=path.win32.join(parent,'.forge-export-'+randomUUID()),fresh=path.win32.join(dir,'pending'),prior=path.win32.join(dir,'original')
  let dirId='',freshId='',holdId='',preserve=false
  const ours=()=>sameObject(parent,parentId)&&sameObject(dir,dirId)
  try{
    fs.mkdirSync(dir,{mode:0o700});dirId=id(stat(dir))
    const fd=fs.openSync(fresh,'wx',0o600)
    try{freshId=id(fs.fstatSync(fd,{bigint:true}));fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    // A second full path/target check occurs after the potentially slow write.
    recheck(t,ctx);must(ours()&&sameObject(fresh,freshId),changed)
    if(t.seen.target){
      // Node has no Windows path-conditional replace/CAS. Never rename the
      // staged bytes *over* a path. Move the old entry to a private empty slot,
      // verify the identity/content actually moved, then publish no-replace.
      fs.renameSync(t.destination,prior);holdId=id(stat(prior))
      must(holdId===t.seen.target.id,changed)
      const h=fingerprint(prior,stat(prior))
      must(h.stable===t.seen.target.stable&&h.hash===t.seen.target.hash,changed)
    }
    must(ours()&&sameObject(fresh,freshId),changed)
    fs.linkSync(fresh,t.destination) // atomic no-replace or fail
    return {ok:true,bytes:bytes.byteLength}
  }catch{
    if(holdId){
      // Ordinary failure: restore without ever replacing a second writer.
      // If another process has already filled the destination, leave its
      // file untouched and keep the displaced original for explicit recovery.
      try{must(ours()&&sameObject(prior,holdId));fs.linkSync(prior,t.destination)}
      catch{
        preserve=true
        if(!ours()||!sameObject(prior,holdId))throw Error('目标目录或原文件已被移动，无法确认恢复位置。')
        const error=Error('目标已被占用，未覆盖。此前的文件已保留，可从暂存位置恢复。')
        error.code='ARTIFACT_EXPORT_RECOVERY';error.recoveryPath=prior;throw error
      }
    }
    throw Error(changed)
  }finally{
    if(ours()){
      if(holdId&&!preserve&&sameObject(prior,holdId))try{fs.unlinkSync(prior)}catch{}
      if(sameObject(fresh,freshId))try{fs.unlinkSync(fresh)}catch{}
      if(!preserve)try{fs.rmdirSync(dir)}catch{}
    }
  }
}
