import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {referenceDocumentKind} from './attachments/document-limits.mjs'
import {isProtectedSegment} from './workspace-paths.mjs'

export const referenceLimits=Object.freeze({bytes:512*1024*1024,chunk:8192})
const invalid='本地文件不可用、已变化或位于不安全路径，请重新选择'
export const referenceEncodingNotice='此文件片段不是受支持的 UTF-8 文本，可使用经批准的本地工具读取'
const unsupported='此格式的大文件暂不支持安全分块解析；可通过经批准的本地工具处理'
const must=(ok,message=invalid)=>{if(!ok)throw Error(message)}
const equal=(a,b)=>a.toLowerCase()===b.toLowerCase()
const reserved=/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:[ .]|$)/i
const sensitive=/(?:^|[ ._-])(?:credentials?|secrets?|passwords?|api[-_]?keys?|(?:access|auth|refresh)[-_]?tokens?|tokens?|private[-_]?keys?)(?:$|[ ._-])/i
const restricted=/^(?:appdata|programdata|windows|program files(?: \(x86\))?|system32|system volume information|recovery|node_modules|startup|start menu|windows ?powershell|release-keys|manbo-agent-backups)$/i
const environmentRoots=['APPDATA','LOCALAPPDATA','SystemRoot','WINDIR','ProgramFiles','ProgramFiles(x86)','ProgramData','ProgramW6432','CommonProgramFiles']
const stat=f=>fs.lstat(f,{bigint:true})
const identity=s=>[s.dev,s.ino,s.birthtimeNs].join('/')
const stamp=s=>[identity(s),s.size,s.mtimeNs,s.ctimeNs,s.mode,s.nlink].join('/')
const validFile=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1n&&s.ino!==0n&&s.size>=1n&&s.size<=BigInt(referenceLimits.bytes)

function checkedPath(file){
  must(process.platform==='win32'&&typeof file==='string'&&file.length<=1024&&/^[a-z]:\\/i.test(file)&&!file.includes('/')&&path.normalize(file)===file)
  const parts=file.slice(3).split('\\')
  must(parts.length>0&&parts.length<=24)
  for(const raw of parts){
    const n=raw.normalize('NFKC')
    must(n.length>0&&n.length<=255&&!/^[.$ ]|[. ]$|[<>:"|?*\\/\p{Cc}\p{Cf}]/u.test(n)&&!reserved.test(n)&&!restricted.test(n)&&!isProtectedSegment(n)&&!sensitive.test(n))
  }
  return parts
}
async function allowed(file,extra=[]){
  must(Array.isArray(extra)&&extra.length<=40)
  for(const entry of [...extra,path.dirname(process.execPath),...environmentRoots.map(k=>process.env[k]).filter(Boolean)]){
    must(typeof entry==='string'&&path.isAbsolute(entry))
    const literal=path.resolve(entry)
    const blocked=root=>equal(file,root)||file.toLowerCase().startsWith((root.endsWith(path.sep)?root:root+path.sep).toLowerCase())
    must(!blocked(literal))
    try{must(!blocked(await fs.realpath(literal)))}catch(e){must(e.code==='ENOENT'||e.code==='ENOTDIR')}
  }
}
// Read-only inbox Windows utilities. Node Stats does not expose arbitrary
// reparse tags; lstat + realpath alone cannot reject every tag, e.g. cloud
// placeholders. Pin both the drive mount volume and each path component.
function osRead(exe,args,deadline){
  return new Promise((resolve,reject)=>{
    const sys=process.env.SystemRoot
    try{must(typeof sys==='string'&&/^[a-z]:\\[^<>:"|?*\p{Cc}]+$/iu.test(sys));must(deadline>Date.now())}catch(e){reject(e);return}
    const dir=path.join(sys,'System32')
    execFile(path.join(dir,exe),args,{cwd:dir,shell:false,windowsHide:true,timeout:Math.min(2000,deadline-Date.now()),maxBuffer:65536,encoding:'buffer'},(err,stdout,stderr)=>{
      if(err&&(typeof err.code!=='number'||err.killed||err.signal)){reject(Error(invalid));return}
      resolve([err?.code||0,Buffer.concat([stdout,stderr]).toString('latin1').trimEnd()])
    })
  })
}
async function inspect(file,extra,deadline){
  const parts=checkedPath(file)
  await allowed(file,extra)
  const drive=file.slice(0,3),[rc,out]=await osRead('mountvol.exe',[drive,'/L'],deadline)
  must(rc===0&&/^\s*\\\\\?\\Volume\{[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\}\\\s*$/i.test(out))
  const chain=[out.trim().toLowerCase()]
  let current=drive,last
  for(let i=-1;i<parts.length;i++){
    if(i>=0)current=path.join(current,parts[i])
    const leaf=i===parts.length-1,s=await stat(current)
    must(s.ino!==0n&&!s.isSymbolicLink()&&(leaf?validFile(s):s.isDirectory()))
    const resolved=await fs.realpath(current);must(equal(resolved,current)||i===-1&&equal(resolved,current.slice(0,-1)))
    const [err,why]=await osRead('fsutil.exe',['reparsepoint','query',current],deadline)
    must(err===1&&/^\D{0,40}4390[ \t]*:/u.test(why))
    if(i>=0){
      const [status,attrs]=await osRead('attrib.exe',[current,'/L'],deadline)
      const attr=/^([A-Z ]{1,30})[A-Za-z]:\\[^\r\n]+$/.exec(attrs)
      must(status===0&&attr&&!/[HSOU]/.test(attr[1]))
    }
    if(leaf)last=s;else chain.push(identity(s))
  }
  return {chain:chain.join('|'),stamp:stamp(last),size:Number(last.size),mtimeMs:Number(last.mtimeNs/1000000n)}
}

// The FD is opened only after the selected path and every ancestor have passed
// local, regular-file admission. Verify the original FD and full path chain
// before returning any bytes; path substitutions, renamed directories, new
// hard links, symlinks, truncation and edits invalidate this reference.
export async function withReference(file,roots,expected,fn){
  try{
    const deadline=Date.now()+10000,start=await inspect(file,roots,deadline)
    if(expected)must(start.chain===expected.chain&&start.stamp===expected.stamp&&start.size===expected.size)
    const fd=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
    try{
      const opened=await fd.stat({bigint:true})
      must(validFile(opened)&&stamp(opened)===start.stamp)
      const result=await fn(fd,start)
      const end=await inspect(file,roots,deadline),st=await fd.stat({bigint:true})
      must(validFile(st)&&stamp(st)===start.stamp&&end.stamp===start.stamp&&end.chain===start.chain)
      return result
    }finally{await fd.close()}
  }catch(e){
    // Never expose native error paths, operating system diagnostics or text.
    throw Error([referenceEncodingNotice,unsupported].includes(e?.message)?e.message:invalid)
  }
}

const continuation=b=>(b&0xc0)===0x80
// The persistent offset is an original-file byte offset, not a JS index.
// For arbitrary offsets inside a multibyte character, round backwards by
// <=3 bytes and return the actual start. Forward paging consumes only the
// decoded bytes, preserving Unicode and CR/LF exactly, with no partial char.
export async function readReferenceText(fd,size,offset=0,limit=4096){
  if(!Number.isSafeInteger(offset)||offset<0||offset>size||!Number.isSafeInteger(limit)||limit<4||limit>referenceLimits.chunk)throw Error(invalid)
  if(offset===size)return {text:'',offset,nextOffset:offset,eof:true}
  const base=Math.max(0,offset-3),end=Math.min(size,offset+limit+1),buf=Buffer.allocUnsafe(end-base)
  let got=0
  try{
    while(got<buf.length){
      const {bytesRead}=await fd.read(buf,got,buf.length-got,base+got)
      must(bytesRead>0)
      got+=bytesRead
    }
    let start=offset-base,tail
    while(start>=0&&continuation(buf[start]))start--
    must(start>=0&&offset-(base+start)<=3,referenceEncodingNotice)
    tail=Math.min(got,start+limit)
    if(base+tail<size){
      let rewound=0
      while(tail>start&&continuation(buf[tail])){tail--;rewound++}
      must(rewound<=3&&tail>start,referenceEncodingNotice)
    }
    let text
    try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf.subarray(start,tail))}catch{throw Error(referenceEncodingNotice)}
    if(base+start===0)text=text.replace(/^\uFEFF/,'')
    must(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text),referenceEncodingNotice)
    return {text,offset:base+start,nextOffset:base+tail,eof:base+tail===size}
  }finally{buf.fill(0)}
}

export async function chooseReference({path:file,name,size,lastModified}={},roots=[]){
  checkedPath(file)
  const actualName=path.basename(file),kind=referenceDocumentKind(actualName)
  must(name===undefined||name===actualName)
  return withReference(file,roots,null,async(fd,seen)=>{
    must(size===undefined||size===seen.size);must(lastModified===undefined||Number.isSafeInteger(lastModified)&&lastModified===seen.mtimeMs)
    // Admission is identity/metadata-only. Even a .txt may use another
    // encoding; leave any content inspection to an explicit read.
    return {name:actualName,kind,size:seen.size,file,identity:seen}
  })
}

export async function verifyReference(reference,roots,offset,limit){
  must(reference&&typeof reference.file==='string'&&reference.identity&&typeof reference.identity.chain==='string'&&typeof reference.identity.stamp==='string'&&Number.isSafeInteger(reference.identity.size))
  const kind=referenceDocumentKind(path.basename(reference.file))
  return withReference(reference.file,roots,reference.identity,async(fd,seen)=>{
    if(offset===undefined)return true
    if(kind!=='text')throw Error(unsupported)
    return readReferenceText(fd,seen.size,offset,limit)
  })
}
export const referenceUnavailableNotice=unsupported
