import {getCapability,setManualCapability} from './models/image-policy.mjs'
import {validateImageTurn} from './attachments/vault.mjs'

const idOk=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
export const imageScope=(owner,s)=>JSON.stringify([owner,s.projectId||'',s.id,s.root||''])
export const imageRefs=s=>[...(s.imageDraft||[]),...s.messages.filter(m=>m.role==='user'&&Array.isArray(m.attachments)).flatMap(m=>m.attachments)]
const idsOf=refs=>refs.map(r=>r.id)
// Only scopes that successfully reached the encrypted store are ever collected.
// Unknown directories and other apps/users' files are never enumerated.
export async function recoverImageScopes(db,vault){
  const present=new Map()
  for(const [owner,bucket] of [[db.profile,db],...Object.entries(db.profiles||{})]){
    for(const s of bucket.sessions||[])present.set(imageScope(owner,s),s)
  }
  const ledger=Array.isArray(db.imageScopeLedger)?db.imageScopeLedger:[]
  const retained=[]
  for(const scope of new Set([...ledger,...present.keys()])){
    if(typeof scope!=='string')continue
    const s=present.get(scope)
    if(s){
      if(imageRefs(s).length||ledger.includes(scope))retained.push(scope)
      // Also handle the interrupted first import: cipher may have committed
      // before any metadata or ledger snapshot was written.
      try{await vault.sweep(scope,imageRefs(s))}catch{}
    }else if(ledger.includes(scope)){
      try{await vault.sweep(scope,[])}catch{retained.push(scope)} // retry if temporarily unavailable
    }
  }
  if(JSON.stringify(retained)!==JSON.stringify(ledger)){db.imageScopeLedger=retained;return true}
  return false
}
export function createImageBroker({db:readDB,vault,save,notify,unavailable}){
  const busy=new Set(),viewing=new Set()
  async function perform(op,sessionId,payload){
    const db=readDB(),s=db.sessions.find(x=>x.id===sessionId)
    if(!db.key||typeof sessionId!=='string'||!s||s.archived||db.projects.some(p=>p.id===s.projectId&&p.archived)||unavailable())throw Error('会话不可用，请重新检查')
    if(op!=='import'&&db.active!==s.id)throw Error('会话已切换')
    const owner=db.profile,scope=imageScope(owner,s),stillValid=()=>!unavailable()&&db.key&&db.profile===owner&&db.sessions.includes(s)&&!s.archived&&!db.projects.some(p=>p.id===s.projectId&&p.archived)&&imageScope(db.profile,s)===scope
    if(op==='preview'){
      const ref=idOk(payload?.id)&&imageRefs(s).find(x=>x.id===payload.id)
      if(!ref||typeof payload.full!=='boolean')throw Error('找不到此会话中的图片')
      if(viewing.size>=8)throw Error('图片正在加载，请稍后重试')
      const request={};viewing.add(request)
      try{
        const p=await vault.preview(scope,ref,{full:payload.full})
        if(!stillValid()||db.active!==s.id)throw Error('图片不属于当前会话')
        return p
      }finally{viewing.delete(request)}
    }
    if(busy.has(s)||busy.size>=2)throw Error('正在处理附件，请稍后再试')
    busy.add(s)
    let before=s.imageDraft||[]
    const oldFacts=db.manualImageFacts
    let created,newDraft,writeAttempt=false
    try{
      if(op==='capability'){
        if(payload?.model!==s.model||typeof payload.model!=='string')throw Error('当前模型已变化')
        setManualCapability(db,payload.model,payload.status)
      }else if(op==='import'){
        if(before.length>=8)throw Error('每条消息最多 8 张图片')
        if(!payload||Object.keys(payload).some(k=>!['bytes','mime'].includes(k))||!(payload.bytes instanceof Uint8Array)||!payload.bytes.byteLength||payload.bytes.byteLength>20*1024*1024||before.reduce((a,r)=>a+(r.rawBytes||0),0)+payload.bytes.byteLength>32*1024*1024)throw Error('单图最多 20 MiB，每轮原始图片合计最多 32 MiB；只接受本地图片字节')
        created=await vault.import(scope,payload)
        if(!stillValid())throw Error('原图片会话已失效，已取消导入')
        before=s.imageDraft||[] // an in-flight task may have restored its draft
        if(before.some(r=>r.id===created.id))return {}
        newDraft=[...before,created]
      }else if(op==='draft'){
        if(!Array.isArray(payload)||payload.length>8||payload.some(id=>!idOk(id))||new Set(payload).size!==payload.length)throw Error('附件顺序无效')
        newDraft=payload.map(id=>{const r=before.find(x=>x.id===id);if(!r)throw Error('附件不在当前草稿');return r})
      }else if(op==='reuse'){
        const m=s.messages.find(x=>x.role==='user'&&x.turnId===payload?.turnId)
        const ref=idOk(payload?.id)&&m?.attachments?.find(r=>r.id===payload.id)
        if(!ref)throw Error('历史图片引用无效')
        if(before.some(x=>x.id===ref.id))return {}
        // Verify ciphertext is available in this scope before restoring the ref.
        await vault.preview(scope,ref)
        if(!stillValid()||db.active!==s.id)throw Error('会话已变化')
        before=s.imageDraft||[]
        if(before.some(r=>r.id===ref.id))return {}
        newDraft=[...before,ref]
      }else throw Error('附件操作无效')
      if(newDraft){
        validateImageTurn(newDraft);s.imageDraft=newDraft
        if(newDraft.length&&!(db.imageScopeLedger||[]).includes(scope))db.imageScopeLedger=[...(db.imageScopeLedger||[]),scope]
      }
      writeAttempt=true
      if(!await save())throw Error('保存附件状态失败，草稿未更新')
      if(!stillValid())return {}
      // Only ciphertext which isn't referenced by a draft or any historical/
      // running user message may be removed, and only after the durable write.
      if(op==='draft'){
        const keep=new Set(idsOf(imageRefs(s)))
        await vault.discard(scope,before.filter(r=>!keep.has(r.id))).catch(()=>{})
      }
      notify()
      return {}
    }catch(e){
      if(newDraft&&s.imageDraft===newDraft)s.imageDraft=before
      if(op==='capability'&&writeAttempt)db.manualImageFacts=oldFacts
      if(created&&!imageRefs(s).some(r=>r.id===created.id))await vault.discard(scope,[created]).catch(()=>{})
      throw e
    }finally{busy.delete(s)}
  }
  return {perform,pending:s=>busy.has(s),get mutating(){return busy.size>0}}
}
