import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomBytes,createCipheriv,createDecipheriv,randomUUID} from 'node:crypto'
import {studioReservations} from './background-jobs.mjs'

const hash=data=>createHash('sha256').update(data).digest('hex')
const MiB=1024*1024,limit=1024*MiB
function check(ok){if(!ok)throw Error('媒体文件或存储目录不可用')}
function owner(db){check(/^(user-[1-9]\d{0,15}|key-[a-f0-9]{64})$/.test(db.profile));return hash(db.profile)}
function settings(db){
  const config=db.mediaStores?.[owner(db)]
  check(config&&/^[a-f0-9]{64}$/.test(config.key))
  return config
}
function directory(dir){
  check(path.isAbsolute(dir)&&fs.lstatSync(dir).isDirectory()&&fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase())
  return dir
}
export function configureMedia(db,base,change=false){
  const id=owner(db),stores=db.mediaStores??={}
  if(stores[id]&&!change)return settings(db)
  const root=path.join(directory(base),'Manbo-Media-'+id.slice(0,24))
  if(!fs.existsSync(root))fs.mkdirSync(root,{mode:0o700})
  directory(root)
  const config=stores[id]??={key:randomBytes(32).toString('hex'),roots:[]}
  const previous=config.roots.findIndex(x=>x.toLowerCase()===root.toLowerCase())
  config.current=previous<0?config.roots.push(root)-1:previous
  return config
}
function file(config,index,digest){
  check(Number.isInteger(index)&&/^[a-f0-9]{64}$/.test(digest))
  return path.join(directory(config.roots[index]),digest+'.mfg')
}
function verify(r,bytes){
  check(bytes.length===r.size&&r.size>0&&r.size<=6*MiB&&hash(bytes)===r.sha256)
  return bytes
}
export function mediaBytes(db,r){
  if(typeof r.data==='string'){
    const bytes=Buffer.from(r.data,'base64')
    check(bytes.toString('base64')===r.data)
    return verify(r,bytes)
  }
  const config=settings(db),name=file(config,r.media,r.sha256),st=fs.lstatSync(name)
  check(st.isFile()&&st.nlink===1&&st.size===r.size+28&&st.size<=6*MiB+28)
  const data=fs.readFileSync(name)
  const cipher=createDecipheriv('aes-256-gcm',Buffer.from(config.key,'hex'),data.subarray(0,12))
  cipher.setAAD(Buffer.from(owner(db)+r.sha256))
  cipher.setAuthTag(data.subarray(12,28))
  return verify(r,Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]))
}
export function storeMedia(db,r){
  const bytes=mediaBytes(db,r),config=settings(db)
  const existing=db.sessions.flatMap(s=>s.studioImages||[]).find(x=>x.sha256===r.sha256&&Number.isInteger(x.media))
  const index=existing?.media??config.current,name=file(config,index,r.sha256)
  if(!fs.existsSync(name)){
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(config.key,'hex'),nonce)
    cipher.setAAD(Buffer.from(owner(db)+r.sha256))
    const body=Buffer.concat([cipher.update(bytes),cipher.final()])
    const temp=name+'.'+randomUUID()+'.tmp'
    fs.writeFileSync(temp,Buffer.concat([nonce,cipher.getAuthTag(),body]),{flag:'wx',flush:true,mode:0o600})
    fs.renameSync(temp,name)
  }
  mediaBytes(db,{...r,data:undefined,media:index})
  r.media=index
  delete r.data
}
export function mediaUsage(db){
  const config=settings(db),refs=new Set(),unused=[]
  let bytes=0,inline=0,offline=0
  for(const s of db.sessions)for(const r of s.studioImages||[]){
    if(typeof r.data==='string')inline++
    else refs.add(r.sha256)
  }
  for(const [index,root] of config.roots.entries()){
    try{
      for(const name of fs.readdirSync(directory(root))){
        if(!/^[a-f0-9]{64}\.mfg$/.test(name))continue
        const digest=name.slice(0,64),st=fs.lstatSync(path.join(root,name))
        if(!st.isFile()||st.nlink!==1)continue
        bytes+=st.size
        if(!refs.has(digest))unused.push({media:index,sha256:digest,size:st.size-28})
      }
    }catch{offline++}
  }
  return {bytes,inline,offline,limit,unused,root:config.roots[config.current]}
}
export function checkSpace(db,s){
  const {bytes,limit,root,offline}=mediaUsage(db)
  const needed=(studioReservations(db,s).global+1)*(6*MiB+28)
  check(!offline&&bytes+needed<=limit)
  const disk=fs.statfsSync(directory(root))
  check(disk.bavail*disk.bsize>=needed+16*MiB)
  const probe=path.join(root,randomUUID()+'.probe')
  fs.writeFileSync(probe,'',{flag:'wx'})
  fs.unlinkSync(probe)
}
export function clearUnused(db,candidates){
  const config=settings(db),now=mediaUsage(db).unused
  let removed=0
  for(const r of candidates){
    if(!now.some(x=>x.media===r.media&&x.sha256===r.sha256))continue
    mediaBytes(db,r)
    fs.unlinkSync(file(config,r.media,r.sha256))
    removed++
  }
  return removed
}
