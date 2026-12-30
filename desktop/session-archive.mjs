// One encrypted pointer file is the only commit point. Old clients cannot
// parse the versioned plaintext as legacy JSON; never fall back to stale grants.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

const HOMES='Manbo.SessionPages/2\n'
const MAGIC='Manbo.SessionPages/1\n', LEGACY=2*1024*1024, PAGE=96*1024, INLINE=4096, GROUP=16
const idPattern=/^[0-9a-f]{32}$/
const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k)
const obj=v=>v!==null&&typeof v==='object'
const put=(o,k,v)=>Object.defineProperty(o,k,{value:v,enumerable:true,configurable:true,writable:true})
const fail=()=>{throw Error('Invalid encrypted session archive; no fallback has been loaded')}
const tagMatch=(a,b)=>!obj(a)||!obj(b)||a.id===b.id&&a.profile===b.profile

// Capture JSON semantics synchronously at save admission. Shared descendants
// are immutable *private copies*, never live application objects or proxies.
// Comparing old scalars/keys catches in-place changes without encoding old text.
function copyJSON(v,prev,weights,seen,key=''){
  if(obj(v)&&typeof v.toJSON==='function')v=v.toJSON(key)
  if(v===null||typeof v==='string'||typeof v==='boolean')return v
  if(typeof v==='number')return Number.isFinite(v)?v: null
  if(typeof v==='bigint')throw TypeError('Non-JSON session value')
  if(!obj(v))return undefined
  if(seen.has(v))throw TypeError('Circular session value')
  seen.add(v)
  const arr=Array.isArray(v)
  const compatible=obj(prev)&&Array.isArray(prev)===arr&&tagMatch(v,prev)
  let same=compatible
  // Lazy copy only at the first changed child. Size is approximate and used
  // only for partitioning; the stored JSON is exact.
  const keys=arr?null:Object.keys(v),oldKeys=!arr&&compatible?Object.keys(prev):null
  const n=arr?v.length:keys.length
  let fresh=null,idx=0,size=2
  function start(){
    if(fresh)return
    if(arr)fresh=compatible?prev.slice(0,idx):[]
    else{fresh=Object.create(null);if(compatible)for(let j=0;j<idx;j++){const k=oldKeys[j];put(fresh,k,prev[k])}}
  }
  for(let i=0;i<n;i++){
    const k=arr?i:keys[i],prior=compatible&&own(prev,k)?prev[k]:undefined
    let value=copyJSON(v[k],prior,weights,seen,String(k))
    if(value===undefined){if(!arr)continue;value=null}
    size+=(typeof value==='string'?value.length+2:obj(value)?weights.get(value):12)+(arr?1:k.length+4)
    if(same&&(value!==prior||(!arr&&oldKeys[idx]!==k)))same=false
    if(!same){start();if(arr)fresh.push(value);else put(fresh,k,value)}
    idx++
  }
  if(same&&(arr?prev.length:oldKeys.length)!==idx)same=false
  seen.delete(v)
  if(same)return prev
  start();weights.set(fresh,size);return fresh
}
function copyLive(v){
  if(!obj(v))return v
  if(Array.isArray(v))return v.map(copyLive)
  const result={};for(const k of Object.keys(v))put(result,k,copyLive(v[k]));return result
}
function makePlan(v,old,weights,group=false){
  if(old&&v===old.v)return old
  if(old&&!tagMatch(v,old.v))old=null
  const size=typeof v==='string'?v.length:obj(v)?weights.get(v):12
  if(size<=INLINE&&(!group||size<=160))return {t:0,v}
  if(size<=PAGE)return {t:1,v,id:randomUUID().replaceAll('-','')}
  if(typeof v==='string'){
    const children=[]
    for(let i=0;i<v.length;i+=PAGE){
      const index=children.length,part=v.slice(i,i+PAGE)
      children.push(makePlan(part,old?.t===4?old.children[index]:null,weights))
    }
    return {t:4,v,children}
  }
  if(Array.isArray(v)){
    if(group&&v.length<2)return {t:2,v,children:v.map((x,i)=>makePlan(x,old?.t===2?old.children[i]:null,weights))}
    const children=[]
    const step=group?Math.ceil(v.length/2):GROUP
    for(let i=0;i<v.length;i+=step){
      const j=children.length,before=old?.t===5?old.children[j]:null
      const length=Math.min(step,v.length-i)
      if(before&&before.v.length===length&&before.v.every((x,k)=>x===v[i+k])){children.push(before);continue}
      const page=v.slice(i,i+length)
      weights.set(page,2+page.reduce((s,x)=>s+(typeof x==='string'?x.length+2:obj(x)?weights.get(x):12)+1,0))
      children.push(makePlan(page,before,weights,true))
    }
    return {t:5,v,children}
  }
  const children=Object.create(null)
  for(const k of Object.keys(v))put(children,k,makePlan(v[k],old?.t===3?old.children[k]:null,weights))
  return {t:3,v,children}
}
function manifestNode(p,refs){
  if(p.t===0)return [0,p.v]
  if(p.t===1){if(refs.has(p.id))fail();refs.set(p.id,p);return [1,p.id]}
  if(p.t===3)return [3,Object.entries(p.children).map(([k,x])=>[k,manifestNode(x,refs)])]
  return [p.t,p.children.map(x=>manifestNode(x,refs))]
}
function stat(file){return fs.lstatSync(file,{throwIfNoEntry:false})}
function regular(file){const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink())fail();return s}
export function sessionArchive({record,safeStorage,readOnly=false}){
  const dir=record+'.parts',weights=new WeakMap()
  let homes=false,last=null,paged=false,loaded=false,active=new Set(),sweep=true
  function checkDir(create=false){
    if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700})
    const st=fs.lstatSync(dir);if(st.isSymbolicLink()||!st.isDirectory())fail()
  }
  const file=id=>{if(!idPattern.test(id))fail();return path.join(dir,id+'.bin')}
  const decrypt=async p=>{regular(p);return (await safeStorage.decryptStringAsync(await fs.promises.readFile(p))).result}
  function gc(candidates,keep){
    try{checkDir();for(const id of candidates){if(keep.has(id)||!idPattern.test(id))continue
      try{const f=file(id);regular(f);fs.unlinkSync(f)}catch{/* Retry only owned names at next cold-open sweep. */}}}
    catch{/* No files or unavailable: commit result is unchanged. */}
  }
  async function reap(keep){
    // Do not unlink unknown or damaged files on the strength of a random-looking
    // filename alone. An uncommitted *valid* page carries its own sealed ID.
    try{checkDir();for(const n of fs.readdirSync(dir)){
      if(!/^[0-9a-f]{32}\.bin$/.test(n))continue
      const id=n.slice(0,-4);if(keep.has(id))continue
      try{const f=file(id);if(regular(f).size>4*1024*1024)continue
        const e=JSON.parse(await decrypt(f));if(Array.isArray(e)&&e.length===2&&e[0]===id)gc([id],keep)
      }catch{/* Corrupt/foreign: leave untouched. */}
    }}catch{/* Best effort only after validation. */}
  }
  async function read(){
    if(loaded)throw Error('Session archive is already open')
    if(!stat(record)){if(stat(dir)||stat(record+'.tmp'))fail();loaded=true;return null}
    const raw=await decrypt(record)
    homes=raw.startsWith(HOMES)
    if(!homes&&!raw.startsWith(MAGIC)){
      const legacy=JSON.parse(raw);if(!obj(legacy)||Array.isArray(legacy))fail()
      paged=raw.length>=LEGACY;loaded=true;return legacy
    }
    checkDir()
    const refs=new Set()
    async function unpack(d,depth=0){
      if(depth>256||!Array.isArray(d)||d.length!==2)fail()
      const [t,x]=d
      if(t===0||t===1){
        let data=x
        if(t===1){
          if(typeof x!=='string'||!idPattern.test(x)||refs.has(x))fail()
          refs.add(x)
          const envelope=JSON.parse(await decrypt(file(x)))
          if(!Array.isArray(envelope)||envelope.length!==2||envelope[0]!==x)fail()
          data=envelope[1]
        }
        return {t,v:copyJSON(data,null,weights,new Set()),...(t===1?{id:x}:{})}
      }
      if(!Array.isArray(x)||![2,3,4,5].includes(t))fail()
      if(t===3){
        const v=Object.create(null),children=Object.create(null)
        let size=2
        for(const pair of x){
          if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||own(v,pair[0]))fail()
          const [k,part]=pair,sub=await unpack(part,depth+1)
          put(v,k,sub.v);put(children,k,sub);size+=k.length+4+weight(sub.v)
        }
        weights.set(v,size);return {t,v,children}
      }
      const children=[],values=[]
      for(const part of x){
        const sub=await unpack(part,depth+1);children.push(sub)
        if(t===5){if(!Array.isArray(sub.v)||sub.v.length>GROUP||!sub.v.length)fail();values.push(...sub.v)}
        else{if(t===4&&typeof sub.v!=='string')fail();values.push(sub.v)}
      }
      const v=t===4?values.join(''):values
      if(obj(v))weights.set(v,2+values.reduce((n,x)=>n+weight(x)+1,0))
      return {t,v,children}
    }
    function weight(v){return typeof v==='string'?v.length+2:obj(v)?weights.get(v):12}
    const root=await unpack(JSON.parse(raw.slice(MAGIC.length)))
    if(homes!==Array.isArray(root.v?.agentHomes))fail()
    if(!obj(root.v)||Array.isArray(root.v)||!Array.isArray(root.v.sessions)||!obj(root.v.profiles))fail()
    // App state may subsequently be mutated in place. Never return the tree the
    // archive uses to compare later snapshots or to reconstruct queued writes.
    const live=copyLive(root.v)
    last=root;active=refs;paged=true;loaded=true
    if(!readOnly)await reap(active);sweep=false
    return live
  }
  function capture(source){
    if(!loaded||readOnly)throw Error('Session archive is not open for writing')
    const upgrade=Array.isArray(source.agentHomes)
    if(upgrade)paged=true
    if(!paged){
      const legacy=JSON.stringify(source)
      if(legacy.length<LEGACY)return {legacy}
      // One-time conversion; until this head is actually committed, old data
      // remains authoritative. Once converted, do not silently downgrade.
      paged=true
    }
    const shadow=copyJSON(source,last?.v,weights,new Set())
    last=makePlan(shadow,last,weights)
    return {plan:last,upgrade}
  }
  async function commit(snapshot,flush=false){
    if(!loaded||readOnly)throw Error('Session archive is not open for writing')
    if(homes&&!snapshot.upgrade)fail()
    // Freeze the last committed ciphertext, including every referenced page.
    // Finish the backup before replacing the head or collecting any pages.
    if(snapshot.upgrade&&!homes&&stat(record)){
      const backup=record+'.pre-homes-'+randomUUID()
      fs.mkdirSync(backup,{mode:0o700})
      const dest=path.join(backup,path.basename(record))
      const copy=(from,to)=>{
        regular(from)
        fs.writeFileSync(to,fs.readFileSync(from),{flag:'wx',mode:0o600,flush:true})
      }
      if(active.size){
        checkDir()
        fs.mkdirSync(dest+'.parts',{mode:0o700})
        for(const id of active)copy(file(id),path.join(dest+'.parts',id+'.bin'))
      }
      copy(record,dest)
    }
    const tmp=record+'.tmp'
    // Maintain compatibility with existing fault-injection and atomic rename
    // discipline. All referenced pages are always flushed, even when a later
    // durable barrier reuses pages originally written for lossy progress.
    function replaceHead(data,durable){
      if(stat(tmp)){regular(tmp);fs.unlinkSync(tmp)}
      fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600,flush:durable});fs.renameSync(tmp,record)
    }
    if(!snapshot.plan){
      const data=await safeStorage.encryptStringAsync(snapshot.legacy)
      replaceHead(data,flush)
      return
    }
    const refs=new Map(),head=JSON.stringify(manifestNode(snapshot.plan,refs))
    checkDir(true)
    const newIds=[]
    try{
      for(const [id,node] of refs){
        if(active.has(id))continue
        const encrypted=await safeStorage.encryptStringAsync(JSON.stringify([id,node.v]))
        const f=await fs.promises.open(file(id),'wx',0o600);newIds.push(id)
        try{await f.writeFile(encrypted);await f.sync()}finally{await f.close()}
      }
      const encrypted=await safeStorage.encryptStringAsync((snapshot.upgrade?HOMES:MAGIC)+head)
      replaceHead(encrypted,true)
      homes=!!snapshot.upgrade
    }catch(e){gc(newIds,active);throw e}
    const previous=active;active=new Set(refs.keys())
    if(sweep){await reap(active);sweep=false}else gc(previous,active)
  }
  return {read,capture,commit}
}
