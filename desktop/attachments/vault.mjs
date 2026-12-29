import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto'
import {inspectImage,limits} from './image-format.mjs'
import {chromiumNormalize} from './codec.mjs'
import {validatePngStream} from './png-stream.mjs'
export {limits}
const idRE=/^[a-f0-9]{64}$/
const pendingRE=/^\.pending-[a-f0-9-]{36}$/
const refError='附件不存在、已损坏或不属于当前会话'
const diskError='本机安全存储不可用，请检查磁盘空间与目录权限'
class VaultError extends Error{}
const fail=msg=>{throw new VaultError(msg)}
const exactId=r=>{const id=typeof r==='string'?r:r?.id;if(typeof id!=='string'||!idRE.test(id))fail(refError);return id}
const scopeTag=s=>{if(typeof s!=='string'||!s||s.length>32768)fail(refError);return createHash('sha256').update('manbo-attachments-v1\0').update(s).digest('hex')}
const b64n=n=>4*Math.ceil(n/3)
const wireCost=r=>b64n(r.bytes)+128
export function validateImageTurn(refs){
  if(!Array.isArray(refs)||refs.length>limits.count)fail('每条消息最多附上 8 张图片')
  const seen=new Set();let raw=0,wire=0
  for(const r of refs){
    const id=exactId(r)
    if(!r||r.kind!=='image'||!['image/jpeg','image/png'].includes(r.mime)||seen.has(id)||![r.width,r.height,r.rawBytes,r.bytes].every(n=>Number.isSafeInteger(n)&&n>0)||r.width>limits.edge||r.height>limits.edge||r.bytes>limits.encoded||r.rawBytes>limits.raw)fail('图片引用无效或重复，请重新选择')
    seen.add(id);raw+=r.rawBytes;wire+=wireCost(r)
  }
  if(raw>limits.turnRaw)fail('单条消息的原始图片总量不能超过 32 MiB')
  if(wire>limits.wire)fail('图片编码后的总量超过 4 MiB，请减少图片或降低分辨率')
  return {count:seen.size,rawBytes:raw,wireBytes:wire}
}
async function directory(p,create=false){
  if(create)await fs.mkdir(p,{recursive:true,mode:0o700})
  const stat=await fs.lstat(p)
  if(!stat.isDirectory()||stat.isSymbolicLink())fail(diskError)
}
async function privateFile(p,cap){
  const s=await fs.lstat(p)
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size<1||s.size>cap)fail(refError)
  const f=await fs.open(p,'r')
  try{
    const st=await f.stat()
    if(st.ino!==s.ino||st.dev!==s.dev||st.size!==s.size||st.nlink!==1||!st.isFile())fail(refError)
    const buf=Buffer.alloc(st.size)
    let off=0
    while(off<buf.length){const {bytesRead}=await f.read(buf,off,buf.length-off,off);if(!bytesRead)fail(refError);off+=bytesRead}
    return buf
  }finally{await f.close()}
}
async function writeNew(p,b){
  const f=await fs.open(p,'wx',0o600)
  try{await f.writeFile(b);await f.sync()}finally{await f.close()}
}
async function exists(p){try{await fs.lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function removeObject(parent,name){
  if(!idRE.test(name)&&!pendingRE.test(name))return
  const dir=path.join(parent,name)
  if(!await exists(dir))return
  await directory(dir)
  const files=await fs.readdir(dir,{withFileTypes:true})
  // Never recurse, follow a link, remove an unrelated file or a future-version format.
  if(files.some(f=>!['full.bin','thumb.bin'].includes(f.name)||!f.isFile()||f.isSymbolicLink()))return
  for(const f of files)await fs.unlink(path.join(dir,f.name))
  await fs.rmdir(dir)
}
function normalized(result,side,budget){
  if(!result||!Number.isSafeInteger(result.width)||!Number.isSafeInteger(result.height)||result.width<1||result.height<1||result.width>side||result.height>side||!['image/png','image/jpeg'].includes(result.mime)||typeof result.data!=='string'||result.data.length===0||result.data.length>b64n(budget)||result.data.length%4!==0||!/^[a-zA-Z0-9+/]+={0,2}$/.test(result.data))fail('规范化图片无效')
  const bytes=Buffer.from(result.data,'base64')
  if(bytes.length>budget||bytes.toString('base64')!==result.data)fail('规范化图片超过大小限制')
  let info
  try{info=inspectImage(bytes,result.mime)}catch{fail('规范化图片无效')}
  if(info.width!==result.width||info.height!==result.height||info.orientation!==1)fail('规范化图片尺寸无效')
  // Remove even metadata freshly emitted by the platform encoder (e.g. JFIF/pHYs).
  return {width:info.width,height:info.height,mime:result.mime,data:info.clean.toString('base64'),bytes:info.clean.length}
}
const sameRef=(a,b)=>['id','kind','width','height','mime','bytes','rawBytes'].every(k=>a?.[k]===b?.[k])
export class ImageVault{
  #dir;#ss;#normalize;#secret;#tail=Promise.resolve();#queued=0;#held=0
  constructor({directory:root,safeStorage,normalize=chromiumNormalize}){
    if(typeof root!=='string'||!path.isAbsolute(root)||!safeStorage)throw Error('无效的附件库配置')
    this.#dir=path.resolve(root);this.#ss=safeStorage;this.#normalize=normalize
  }
  #run(op,reserve=0){
    if(this.#queued>=24||this.#held+reserve>limits.turnRaw)return Promise.reject(Error('图片处理正忙，请稍后重试'))
    this.#queued++;this.#held+=reserve
    const p=this.#tail.then(op).catch(e=>{throw Error(e instanceof VaultError?e.message:diskError)}).finally(()=>{this.#queued--;this.#held-=reserve})
    // A settled queue must not keep the last decrypted payload alive.
    this.#tail=p.then(()=>{},()=>{});return p
  }
  async #open(scope,create=false){
    const tag=scopeTag(scope)
    if(!await this.#ss.isAsyncEncryptionAvailable())fail('系统加密不可用，未读取或保存图片')
    await directory(this.#dir,create)
    const parent=path.join(this.#dir,tag)
    await directory(parent,create)
    return {tag,parent}
  }
  async #key(){
    if(this.#secret)return this.#secret
    const keyDir=path.join(this.#dir,'object-id-key.v1')
    if(!await exists(keyDir)){
      const temp=path.join(this.#dir,'.object-key-'+randomUUID()),tmpKey=path.join(temp,'key.bin')
      await fs.mkdir(temp,{mode:0o700})
      try{
        await writeNew(tmpKey,await this.#ss.encryptStringAsync('v1:'+randomBytes(32).toString('base64')))
        // Nonempty directory rename publishes atomically and cannot replace an existing key.
        try{await fs.rename(temp,keyDir)}catch(e){if(!await exists(keyDir))throw e}
      }finally{await fs.unlink(tmpKey).catch(()=>{});await fs.rmdir(temp).catch(()=>{})}
    }
    await directory(keyDir)
    const plain=(await this.#ss.decryptStringAsync(await privateFile(path.join(keyDir,'key.bin'),16384))).result
    if(typeof plain!=='string'||!/^v1:[A-Za-z0-9+/]{43}=$/.test(plain))fail(diskError)
    return this.#secret=Buffer.from(plain.slice(3),'base64')
  }
  async #read({tag,parent},id,which){
    try{
      const obj=path.join(parent,id);await directory(obj)
      const budget=which==='full'?limits.encoded:limits.thumbBytes
      const cipher=await privateFile(path.join(obj,which+'.bin'),b64n(budget)*2+65536)
      const record=JSON.parse((await this.#ss.decryptStringAsync(cipher)).result)
      if(record?.v!==1||record.scope!==tag||record.id!==id||record.which!==which||record.ref?.id!==id)fail(refError)
      validateImageTurn([record.ref])
      const media=normalized(record.media,which==='full'?limits.edge:limits.thumb,budget)
      if(which==='full'&&(media.width!==record.ref.width||media.height!==record.ref.height||media.mime!==record.ref.mime||media.bytes!==record.ref.bytes))fail(refError)
      return {ref:record.ref,media}
    }catch{fail(refError)}
  }
  import(scope,input){
    if(!(input?.bytes instanceof Uint8Array)||!input.bytes.byteLength||input.bytes.byteLength>limits.raw)return Promise.reject(Error('每张图片须为 1 字节至 20 MiB'))
    const rawBytes=input.bytes.byteLength,mime=input.mime
    if(typeof mime!=='string'||!['image/png','image/jpeg','image/webp'].includes(mime))return Promise.reject(Error('仅支持静态 PNG、JPEG、WebP 图片'))
    if(typeof SharedArrayBuffer!=='undefined'&&input.bytes.buffer instanceof SharedArrayBuffer)return Promise.reject(Error('不支持共享图片缓冲区'))
    if(this.#queued>=24||this.#held+rawBytes>limits.turnRaw)return Promise.reject(Error('图片处理正忙，请稍后重试'))
    // Stable snapshot across the queued decode and its asynchronous platform key step.
    const raw=Buffer.from(input.bytes)
    return this.#run(async()=>{
      let info
      try{info=inspectImage(raw,mime)}catch(e){fail(e.message)}
      const context=await this.#open(scope,true),{tag,parent}=context
      const id=createHmac('sha256',await this.#key()).update(tag).update('\0').update(mime).update('\0').update(raw).digest('hex')
      const dest=path.join(parent,id)
      if(await exists(dest)){
        const a=await this.#read(context,id,'thumb');await this.#read(context,id,'full')
        return a.ref
      }
      if(mime==='image/png'){try{await validatePngStream(info)}catch(e){fail(e.message)}}
      let out
      try{out=await this.#normalize(info,mime)}catch{fail('图片解码失败或超时，请重新导出静态图片')}
      const full=normalized(out?.full,limits.edge,limits.encoded),thumb=normalized(out?.thumb,limits.thumb,limits.thumbBytes)
      const ref={id,kind:'image',mime:full.mime,displayName:'图片',width:full.width,height:full.height,bytes:full.bytes,rawBytes}
      validateImageTurn([ref])
      const temp='.pending-'+randomUUID(),tmp=path.join(parent,temp)
      await fs.mkdir(tmp,{mode:0o700})
      try{
        for(const [which,m] of [['full',full],['thumb',thumb]]){
          const media={mime:m.mime,width:m.width,height:m.height,data:m.data}
          const cipher=await this.#ss.encryptStringAsync(JSON.stringify({v:1,scope:tag,id,which,ref,media}))
          await writeNew(path.join(tmp,which+'.bin'),cipher)
        }
        await fs.rename(tmp,dest)
      }finally{await removeObject(parent,temp).catch(()=>{})}
      return ref
    },rawBytes)
  }
  preview(scope,ref,{full=false}={}){
    return this.#run(async()=>{
      const id=exactId(ref),p=await this.#open(scope),r=await this.#read(p,id,full?'full':'thumb')
      if(typeof ref!=='string'&&!sameRef(ref,r.ref))fail(refError)
      return {mime:r.media.mime,bytes:Buffer.from(r.media.data,'base64')}
    })
  }
  model(scope,refs){
    return this.#run(async()=>{
      validateImageTurn(refs);if(!refs.length)return []
      const p=await this.#open(scope),out=[]
      for(const ref of refs){
        const r=await this.#read(p,ref.id,'full');if(!sameRef(r.ref,ref))fail(refError)
        out.push({mime:r.media.mime,base64:r.media.data})
      }return out
    })
  }
  discard(scope,refs){
    return this.#run(async()=>{
      if(!Array.isArray(refs)||refs.length>128)fail(refError)
      const ids=refs.map(exactId),tag=scopeTag(scope),folder=path.join(this.#dir,tag)
      if(!await exists(folder))return
      const {parent}=await this.#open(scope)
      for(const id of new Set(ids))await removeObject(parent,id)
    })
  }
  // Called exclusively after the exact session scope's deletion tombstone
  // is committed. Delete only this vault's recognized private object shapes;
  // never walk or unlink an unknown directory entry or a link.
  purgeDeletedScope(scope){
    return this.#run(async()=>{
      const tag=scopeTag(scope),target=path.join(this.#dir,tag)
      if(!await exists(target))return true
      const {parent}=await this.#open(scope)
      const root=await fs.realpath(this.#dir),expected=path.join(root,tag)
      const canonical=p=>path.resolve(p).toLowerCase()
      const verify=async()=>{
        await directory(this.#dir);await directory(parent)
        if(canonical(await fs.realpath(parent))!==canonical(expected))fail(refError)
      }
      await verify()
      for(const entry of await fs.readdir(parent,{withFileTypes:true})){
        if(!entry.isDirectory()||entry.isSymbolicLink()||(!idRE.test(entry.name)&&!pendingRE.test(entry.name)))continue
        await verify()
        const dir=path.join(parent,entry.name)
        await directory(dir)
        if(canonical(await fs.realpath(dir))!==canonical(path.join(expected,entry.name)))continue
        const children=await fs.readdir(dir,{withFileTypes:true})
        if(children.some(x=>!['full.bin','thumb.bin'].includes(x.name)||!x.isFile()||x.isSymbolicLink()))continue
        let valid=true
        for(const child of children){
          const st=await fs.lstat(path.join(dir,child.name))
          if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1){valid=false;break}
        }
        if(!valid)continue
        await removeObject(parent,entry.name)
      }
      await verify()
      if((await fs.readdir(parent)).length)return false
      await fs.rmdir(parent)
      return true
    })
  }
  sweep(scope,liveRefs){
    return this.#run(async()=>{
      if(!Array.isArray(liveRefs))fail(refError)
      const live=new Set(liveRefs.map(exactId)),tag=scopeTag(scope),folder=path.join(this.#dir,tag)
      if(!await exists(folder))return
      const {parent}=await this.#open(scope)
      for(const entry of await fs.readdir(parent,{withFileTypes:true})){
        if(!entry.isDirectory()||entry.isSymbolicLink()||live.has(entry.name))continue
        if(idRE.test(entry.name)){
          // Corroborate our format/scope before collecting an orphaned object.
          try{await this.#read({tag,parent},entry.name,'thumb')}catch{continue}
          await removeObject(parent,entry.name)
        }else if(pendingRE.test(entry.name)&&(Date.now()-(await fs.lstat(path.join(parent,entry.name))).mtimeMs)>3600e3)await removeObject(parent,entry.name)
      }
    })
  }
}
