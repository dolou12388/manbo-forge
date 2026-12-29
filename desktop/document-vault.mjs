import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash,randomBytes,randomUUID} from 'node:crypto'

export const DOCUMENT_LIMITS=Object.freeze({count:6,raw:16*1024*1024,turnRaw:32*1024*1024,chars:65536,sections:128,encoded:128*1024,wireChars:30000})
const L=DOCUMENT_LIMITS,idRE=/^[a-f0-9]{64}$/,kinds=new Set(['text','pdf','docx','xlsx','pptx'])
const invalid='文件引用无效、已损坏或不属于当前会话'
const storage='本机文件安全存储不可用，请检查磁盘空间与权限'
class VaultError extends Error{}
const fail=message=>{throw new VaultError(message)}
export const documentIdOk=id=>typeof id==='string'&&idRE.test(id)
export function documentName(name){
  if(typeof name!=='string'||!name.length||name.length>160||name!==name.trim()||/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name)||name==='.'||name==='..'||/[. ]$/.test(name))fail('只接受文件名，不接受路径或控制字符')
  return name
}
const countText=sections=>sections.reduce((n,s)=>n+s.text.length,0)
const warningsOk=w=>Array.isArray(w)&&w.length<=130&&w.every(x=>typeof x==='string'&&x.length<=300&&!/[\x00-\x08\x0b-\x1f\x7f]/u.test(x))
function normalizeContent(p){
  if(!p||!kinds.has(p.kind)||!Array.isArray(p.sections)||p.sections.length>L.sections||!warningsOk(p.warnings)||typeof p.truncated!=='boolean')fail('文件解析结果无效')
  const sections=p.sections.map(s=>{
    if(!s||typeof s.label!=='string'||s.label.length<1||s.label.length>180||/[\x00-\x1f\x7f]/u.test(s.label)||typeof s.text!=='string'||s.text.length>L.chars||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(s.text)||s.truncated!==undefined&&typeof s.truncated!=='boolean')fail('文件解析结果超出安全范围')
    return {label:s.label,text:s.text,...(s.truncated?{truncated:true}:{})}
  })
  if(countText(sections)>L.chars||Buffer.byteLength(sections.map(x=>x.text).join(''),'utf8')>L.encoded)fail('文件提取内容超过本地预算')
  return {kind:p.kind,sections,warnings:[...p.warnings],truncated:p.truncated}
}
export function validateDocumentTurn(refs,images=[]){
  if(!Array.isArray(refs)||refs.length>L.count)fail('每条消息最多 6 个文件')
  if(!Array.isArray(images))fail(invalid)
  let raw=images.reduce((sum,r)=>sum+(r.rawBytes||0),0)
  const seen=new Set()
  for(const r of refs){
    if(!r||!documentIdOk(r.id)||seen.has(r.id)||!kinds.has(r.kind)||documentName(r.name)!==r.name||
      !Number.isSafeInteger(r.rawBytes)||r.rawBytes<1||r.rawBytes>L.raw||!Number.isSafeInteger(r.chars)||r.chars<0||r.chars>L.chars||
      !Number.isSafeInteger(r.sectionCount)||r.sectionCount<0||r.sectionCount>L.sections||!warningsOk(r.warnings)||typeof r.truncated!=='boolean')fail(invalid)
    seen.add(r.id);raw+=r.rawBytes
  }
  if(raw>L.turnRaw)fail('单条消息的原始文件和图片合计不能超过 32 MiB')
  return {rawBytes:raw,count:seen.size}
}
const scopeTag=s=>{if(typeof s!=='string'||!s||s.length>32768)fail(invalid);return createHash('sha256').update('manbo-documents-v1\0').update(s).digest('hex')}
async function directory(p,create=false){
  if(create)await fs.mkdir(p,{recursive:true,mode:0o700})
  const s=await fs.lstat(p)
  if(!s.isDirectory()||s.isSymbolicLink())fail(storage)
}
async function exists(p){try{await fs.lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function readCipher(p){
  const s=await fs.lstat(p)
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size<1||s.size>1024*1024)fail(invalid)
  const f=await fs.open(p,'r')
  try{
    const st=await f.stat()
    if(st.ino!==s.ino||st.dev!==s.dev||st.size!==s.size||st.nlink!==1||!st.isFile())fail(invalid)
    const buf=Buffer.alloc(st.size)
    let off=0
    while(off<buf.length){const {bytesRead}=await f.read(buf,off,buf.length-off,off);if(!bytesRead)fail(invalid);off+=bytesRead}
    return buf
  }finally{await f.close()}
}
const same=(a,b)=>['id','name','kind','rawBytes','chars','sectionCount','truncated'].every(k=>a?.[k]===b?.[k])&&JSON.stringify(a.warnings)===JSON.stringify(b.warnings)
// Only bounded, locally extracted text is stored. Original binary data is
// deliberately discarded after extraction; it never appears in the corpus.
export class DocumentVault{
  #root;#ss;#parse;#tail=Promise.resolve();#queued=0;#held=0
  constructor({directory:root,safeStorage,parse}){
    if(typeof root!=='string'||!path.isAbsolute(root)||!safeStorage||typeof parse!=='function')throw Error('无效的文件库配置')
    this.#root=path.resolve(root);this.#ss=safeStorage;this.#parse=parse
  }
  #run(op,reserve=0){
    if(this.#queued>=24||this.#held+reserve>L.turnRaw)return Promise.reject(Error('文件处理正忙，请稍后重试'))
    this.#queued++;this.#held+=reserve
    const p=this.#tail.then(op).catch(e=>{throw Error(e instanceof VaultError?e.message:storage)}).finally(()=>{this.#queued--;this.#held-=reserve})
    // A settled queue must not keep the last decrypted payload alive.
    this.#tail=p.then(()=>{},()=>{});return p
  }
  async #open(scope,create=false){
    const tag=scopeTag(scope)
    if(!await this.#ss.isAsyncEncryptionAvailable())fail('系统加密不可用，未读取或保存文件')
    await directory(this.#root,create)
    const parent=path.join(this.#root,tag)
    await directory(parent,create)
    return {tag,parent}
  }
  async #read({tag,parent},id){
    if(!documentIdOk(id))fail(invalid)
    try{
      const record=JSON.parse((await this.#ss.decryptStringAsync(await readCipher(path.join(parent,id+'.bin')))).result)
      if(record?.v!==1||record.scope!==tag||record.ref?.id!==id)fail(invalid)
      validateDocumentTurn([record.ref])
      const content=normalizeContent(record.content)
      if(content.kind!==record.ref.kind||countText(content.sections)!==record.ref.chars||content.sections.length!==record.ref.sectionCount||content.truncated!==record.ref.truncated||JSON.stringify(content.warnings)!==JSON.stringify(record.ref.warnings))fail(invalid)
      return {ref:record.ref,content}
    }catch{fail(invalid)}
  }
  import(scope,input){
    let name
    try{name=documentName(input?.name)}catch(e){return Promise.reject(e)}
    if(!(input?.bytes instanceof Uint8Array)||!input.bytes.byteLength||input.bytes.byteLength>L.raw||input.bytes.buffer instanceof SharedArrayBuffer)return Promise.reject(Error('每个文件须为 1 字节至 16 MiB'))
    if(this.#queued>=24||this.#held+input.bytes.byteLength>L.turnRaw)return Promise.reject(Error('文件处理正忙，请稍后重试'))
    const raw=Buffer.from(input.bytes)
    return this.#run(async()=>{
      let parsed
      try{parsed=await this.#parse({name,bytes:raw})}catch(e){
        // Parser errors should be from its controlled vocabulary; never echo
        // input bytes, XML content, arbitrary subpaths or native stack traces.
        const msg=String(e?.message||'')
        fail(msg.length<=180&&/^[\p{Script=Han}\p{Letter}\p{Number} ，。；：！、（）()/.%-]+$/u.test(msg)&&!/[\\/]|base64/i.test(msg)?msg:'文件解析失败，请检查文件格式、加密或大小限制')
      }
      const content=normalizeContent(parsed)
      const {tag,parent}=await this.#open(scope,true),id=randomBytes(32).toString('hex')
      const ref={id,name,kind:content.kind,rawBytes:raw.length,chars:countText(content.sections),sectionCount:content.sections.length,warnings:content.warnings,truncated:content.truncated}
      validateDocumentTurn([ref])
      const tmp=path.join(parent,'.pending-'+randomUUID()),dest=path.join(parent,id+'.bin')
      const cipher=await this.#ss.encryptStringAsync(JSON.stringify({v:1,scope:tag,ref,content}))
      const f=await fs.open(tmp,'wx',0o600)
      try{
        try{await f.writeFile(cipher);await f.sync()}finally{await f.close()}
        await fs.rename(tmp,dest)
      }finally{await fs.unlink(tmp).catch(()=>{})}
      return ref
    },raw.length)
  }
  preview(scope,ref){
    return this.#run(async()=>{
      const {ref:actual,content}=await this.#read(await this.#open(scope),ref?.id)
      if(!same(ref,actual))fail(invalid)
      return content
    })
  }
  model(scope,refs,images=[]){
    return this.#run(async()=>{
      validateDocumentTurn(refs,images)
      if(!refs.length)return []
      const p=await this.#open(scope),out=[]
      let remaining=L.wireChars-2-refs.length
      // Distribute the extraction budget among selected files so a large
      // first document cannot silently consume all later document material.
      for(let i=0;i<refs.length;i++){
        const r=refs[i],{ref,content}=await this.#read(p,r.id)
        if(!same(r,ref))fail(invalid)
        const budget=Math.min(remaining,Math.floor(remaining/(refs.length-i)))
        const item={name:ref.name,kind:ref.kind,sections:[],warnings:content.warnings.slice(0,4).map(w=>w.slice(0,200)),truncated:content.truncated||content.warnings.length>4||content.warnings.some(w=>w.length>200)}
        for(const s of content.sections){
          const candidate={label:s.label,text:s.text,...(s.truncated?{truncated:true}:{})}
          item.sections.push(candidate)
          if(JSON.stringify(item).length<=budget-16)continue
          // The budget is measured after JSON escaping (including metadata),
          // not just raw body characters; even control characters stay bounded.
          item.truncated=true;candidate.truncated=true
          let low=0,high=s.text.length
          while(low<high){
            const mid=Math.ceil((low+high)/2);candidate.text=s.text.slice(0,mid)
            if(JSON.stringify(item).length<=budget-16)low=mid;else high=mid-1
          }
          candidate.text=s.text.slice(0,low)
          if(JSON.stringify(item).length>budget-16||!candidate.text&&s.text)item.sections.pop()
          break
        }
        remaining-=JSON.stringify(item).length
        out.push(item)
      }
      if(JSON.stringify(out).length>L.wireChars)fail('文件上下文超过模型输入上限')
      return out
    })
  }
  discard(scope,refs){
    return this.#run(async()=>{
      if(!Array.isArray(refs)||refs.length>128||refs.some(r=>!documentIdOk(r?.id)))fail(invalid)
      const tag=scopeTag(scope),folder=path.join(this.#root,tag)
      if(!await exists(folder))return
      const p=await this.#open(scope)
      for(const id of new Set(refs.map(r=>r.id))){
        try{await this.#read(p,id)}catch{continue}
        await fs.unlink(path.join(p.parent,id+'.bin'))
      }
    })
  }
  // Only the main process's durably retired session scope can call this.
  // Private recognized ciphertext/temporary names are removed without opening
  // plaintext, even if decryption is no longer possible. Keep foreign entries,
  // directories and links untouched, and report incomplete reclamation.
  purgeDeletedScope(scope){
    return this.#run(async()=>{
      const tag=scopeTag(scope),target=path.join(this.#root,tag)
      if(!await exists(target))return true
      const {parent}=await this.#open(scope)
      const root=await fs.realpath(this.#root),expected=path.join(root,tag)
      const canonical=p=>path.resolve(p).toLowerCase()
      const verify=async()=>{
        await directory(this.#root);await directory(parent)
        if(canonical(await fs.realpath(parent))!==canonical(expected))fail(invalid)
      }
      await verify()
      for(const entry of await fs.readdir(parent,{withFileTypes:true})){
        if(!entry.isFile()||entry.isSymbolicLink()||!(/^[a-f0-9]{64}\.bin$/.test(entry.name)||/^\.pending-[a-f0-9-]{36}$/.test(entry.name)))continue
        await verify()
        const file=path.join(parent,entry.name),st=await fs.lstat(file)
        if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)continue
        await fs.unlink(file)
      }
      await verify()
      if((await fs.readdir(parent)).length)return false
      await fs.rmdir(parent)
      return true
    })
  }
  sweep(scope,refs){
    return this.#run(async()=>{
      if(!Array.isArray(refs)||refs.some(r=>!documentIdOk(r?.id)))fail(invalid)
      const tag=scopeTag(scope),folder=path.join(this.#root,tag)
      if(!await exists(folder))return
      const p=await this.#open(scope),live=new Set(refs.map(r=>r.id))
      for(const f of await fs.readdir(p.parent,{withFileTypes:true})){
        if(!f.isFile()||f.isSymbolicLink())continue
        const id=f.name.slice(0,-4),file=path.join(p.parent,f.name)
        if(f.name.endsWith('.bin')&&documentIdOk(id)&&!live.has(id)){
          try{await this.#read(p,id)}catch{continue}
          await fs.unlink(file)
        }else if(/^\.pending-[a-f0-9-]{36}$/.test(f.name)){
          const st=await fs.lstat(file)
          if(st.nlink===1&&Date.now()-st.mtimeMs>3600e3)await fs.unlink(file)
        }
      }
    })
  }
}
