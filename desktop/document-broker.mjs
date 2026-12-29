import {documentIdOk,documentName,DOCUMENT_LIMITS,validateDocumentTurn} from './document-vault.mjs'
import {imageScope} from './image-broker.mjs'
export const documentScope=imageScope
const refsOf=s=>[...(s.documentDraft||[]),...s.messages.filter(m=>m.role==='user'&&Array.isArray(m.documents)).flatMap(m=>m.documents)]
export async function recoverDocumentScopes(db,vault){
  const known=new Map()
  for(const [owner,bucket] of [[db.profile,db],...Object.entries(db.profiles||{})])for(const s of bucket.sessions||[])known.set(documentScope(owner,s),s)
  const ledger=Array.isArray(db.documentScopeLedger)?db.documentScopeLedger:[],retained=[]
  for(const scope of new Set([...ledger,...known.keys()])){
    if(typeof scope!=='string')continue
    const s=known.get(scope)
    if(s){
      if(refsOf(s).length||ledger.includes(scope))retained.push(scope)
      try{await vault.sweep(scope,refsOf(s))}catch{}
    }else if(ledger.includes(scope)){
      try{await vault.sweep(scope,[])}catch{retained.push(scope)}
    }
  }
  if(JSON.stringify(retained)!==JSON.stringify(ledger)){db.documentScopeLedger=retained;return true}
  return false
}
export function createDocumentBroker({db:readDB,vault,save,notify,unavailable,imagePending=()=>false,reveal}){
  const busy=new Set(),viewing=new Set()
  async function perform(op,sessionId,payload){
    const db=readDB(),s=db.sessions.find(x=>x.id===sessionId)
    if(!db.key||typeof sessionId!=='string'||!s||s.archived||db.projects.some(p=>p.id===s.projectId&&p.archived)||unavailable())throw Error('会话不可用，请重新登录')
    if(op!=='import'&&db.active!==s.id)throw Error('会话已切换')
    const owner=db.profile,scope=documentScope(owner,s),valid=()=>!unavailable()&&db.key&&db.profile===owner&&db.sessions.includes(s)&&!s.archived&&!db.projects.some(p=>p.id===s.projectId&&p.archived)&&documentScope(db.profile,s)===scope
    if(op==='preview'||op==='chunk'||op==='locate'){
      const r=documentIdOk(payload?.id)&&refsOf(s).find(r=>r.id===payload.id)
      if(!r)throw Error('找不到此会话中的文件')
      if(viewing.size>=6)throw Error('文件正在加载，请稍后重试')
      const job={};viewing.add(job)
      try{
        if(op==='locate'){
          if(!r.localReference||typeof reveal!=='function')throw Error('无法定位本地引用')
          const file=await vault.locateReference(scope,r)
          if(!valid()||db.active!==s.id)throw Error('会话已变化')
          reveal(file)
          return {}
        }
        if(op==='chunk'&&(!r.localReference||r.kind!=='text'||!Number.isSafeInteger(payload.offset)||payload.offset<0||payload.offset>=r.rawBytes))throw Error('文件分块无效')
        const p=op==='chunk'?await vault.readChunk(scope,r,payload.offset,4096):await vault.preview(scope,r)
        if(!valid()||db.active!==s.id)throw Error('文件不属于当前会话')
        return p
      }finally{viewing.delete(job);notify()}
    }
    if(busy.has(s)||busy.size>=2||imagePending(s))throw Error('附件正在处理，请稍后重试')
    busy.add(s)
    let before=s.documentDraft||[],created,newDraft
    try{
      if(op==='import'||op==='reference'){
        const raw=(s.imageDraft||[]).reduce((a,r)=>a+r.rawBytes,0)+before.reduce((a,r)=>a+(r.localReference?0:r.rawBytes),0)
        if(before.length+(s.imageDraft?.length||0)>=DOCUMENT_LIMITS.count)throw Error('每条消息最多 20 个附件')
        documentName(payload?.name)
        if(op==='reference'){
          if(!payload||Object.keys(payload).length!==4||Object.keys(payload).some(k=>!['name','size','path','lastModified'].includes(k))||!Number.isSafeInteger(payload.lastModified)||typeof payload.path!=='string'||!Number.isSafeInteger(payload.size)||payload.size<1||payload.size>DOCUMENT_LIMITS.referenceRaw)throw Error('本地文件引用无效')
          created=await vault.importReference(scope,payload)
        }else{
        if(!payload||Object.keys(payload).some(k=>!['name','bytes'].includes(k))||!(payload.bytes instanceof Uint8Array)||!payload.bytes.byteLength||payload.bytes.byteLength>DOCUMENT_LIMITS.raw||raw+payload.bytes.byteLength>DOCUMENT_LIMITS.turnRaw)throw Error('每个文件最多 16 MiB；文件与图片合计 32 MiB；只接受本地文件字节')
        created=await vault.import(scope,payload)
        }
        if(!valid()||op==='reference'&&db.active!==s.id)throw Error('原文件会话已失效，已取消导入')
        before=s.documentDraft||[]
        newDraft=[...before,created]
      }else if(op==='draft'){
        if(!Array.isArray(payload)||payload.length>DOCUMENT_LIMITS.count||payload.some(id=>!documentIdOk(id))||new Set(payload).size!==payload.length)throw Error('文件顺序无效')
        newDraft=payload.map(id=>{const r=before.find(x=>x.id===id);if(!r)throw Error('文件不属于当前草稿');return r})
      }else if(op==='reuse'){
        const m=s.messages.find(x=>x.role==='user'&&x.turnId===payload?.turnId)
        const ref=documentIdOk(payload?.id)&&m?.documents?.find(r=>r.id===payload.id)
        if(!ref)throw Error('历史文件引用无效')
        if(before.some(x=>x.id===ref.id))return {}
        await vault.preview(scope,ref)
        if(!valid()||db.active!==s.id)throw Error('会话已变化')
        before=s.documentDraft||[]
        if(before.some(r=>r.id===ref.id))return {}
        newDraft=[...before,ref]
      }else throw Error('文件操作无效')
      validateDocumentTurn(newDraft,s.imageDraft||[])
      s.documentDraft=newDraft
      if(newDraft.length&&!(db.documentScopeLedger||[]).includes(scope))db.documentScopeLedger=[...(db.documentScopeLedger||[]),scope]
      if(!await save())throw Error('保存文件状态失败，草稿未提交')
      if(!valid())return {}
      if(op==='draft'){
        const keep=new Set(refsOf(s).map(r=>r.id))
        await vault.discard(scope,before.filter(r=>!keep.has(r.id))).catch(()=>{})
      }
      notify();return {}
    }catch(e){
      if(newDraft&&s.documentDraft===newDraft)s.documentDraft=before
      if(created&&!refsOf(s).some(r=>r.id===created.id))await vault.discard(scope,[created]).catch(()=>{})
      throw e
    }finally{busy.delete(s)}
  }
  return {perform,pending:s=>busy.has(s),get mutating(){return busy.size>0},get viewing(){return viewing.size>0}}
}
