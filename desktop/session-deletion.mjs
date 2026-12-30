// Explicit permanent deletion of local session records only. No paths are
// accepted from the renderer. A durable metadata commit is always required
// before reclaiming the corresponding private attachment scopes.
import {createHash,randomUUID} from 'node:crypto'
import {projectFor} from './project-state.mjs'
import {imageScope} from './image-broker.mjs'
const has=(o,k)=>Object.hasOwn(o,k)
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const forbidden=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const idOk=x=>typeof x==='string'&&x.length>0&&x.length<=128&&x.trim()===x&&!forbidden.test(x)&&!['__proto__','prototype','constructor'].includes(x)
const ownerOk=x=>typeof x==='string'&&/^(?:key-[a-f0-9]{64}|user-[1-9]\d{0,15})$/.test(x)
const stale=()=>{throw Error('会话或定时任务已变化，请刷新并重新确认删除')}
function currentOwner(db){
  if(typeof db?.key!=='string'||!db.key||!ownerOk(db.profile))return null
  if(db.account&&(!Number.isSafeInteger(db.account.id)||db.account.id<=0))return null
  const own=db.account?'user-'+db.account.id:'key-'+createHash('sha256').update(db.key,'utf8').digest('hex')
  if(db.profile!==own)return null
  // Do not delete from an ambiguous duplicate active profile copy.
  if(object(db.profiles)&&has(db.profiles,own))return null
  return own
}
function list(db){
  if(!Array.isArray(db.sessions))return null
  const ids=new Set()
  for(const s of db.sessions){
    if(!object(s)||!idOk(s.id)||ids.has(s.id))return null
    ids.add(s.id)
  }
  return db.sessions
}
function pending(s){
  if(s.retractJournal)return true
  if(s.contextCompaction?.outcome==='running')return true
  if(s.messages!==undefined&&!Array.isArray(s.messages)||s.changes!==undefined&&!Array.isArray(s.changes))return true
  if((s.messages||[]).some(m=>!object(m)||m.role==='assistant'&&(m.runState==='running'||
      m.tools!==undefined&&!Array.isArray(m.tools)||(m.tools||[]).some(t=>!object(t)||['requested','executing','awaiting_approval'].includes(t.phase)||['待审批','进行中'].includes(t.status)))))return true
  return (s.changes||[]).some(x=>!object(x)||['prepared','approving','applying','rolling_back'].includes(x.state)||!!x.undoPending)
}
function planRows(db,owner){
  if(db.schedules===undefined||db.schedules===null)return []
  if(!object(db.schedules))return null
  if(!has(db.schedules,owner))return []
  return Array.isArray(db.schedules[owner])?db.schedules[owner]:null
}
function revision(db,owner,all,schedules){
  // Metadata snapshot only; never hash/copy transcript bodies, memory content,
  // model credentials, file bytes, tool arguments or native messages.
  const shape=[owner,db.active,all.map(s=>[s.id,s.title,s.projectId,s.root,s.model,s.archived===true,s.updatedAt,Array.isArray(s.messages)?s.messages.length:null,Array.isArray(s.messages)?s.messages.at(-1)?.turnId:null,Array.isArray(s.messages)?s.messages.at(-1)?.runState:null,
    (Array.isArray(s.imageDraft)?s.imageDraft.map(x=>x?.id):null),(Array.isArray(s.documentDraft)?s.documentDraft.map(x=>x?.id):null),s.recovery?.length,s.changes?.length,pending(s)]),
    (db.projects||[]).map(p=>[p?.id,p?.root,p?.archived===true,p?.name]),schedules.map(r=>[r?.id,r?.sessionId,r?.revision,r?.enabled,r?.runCount]),
    object(db.projectMemory?.[owner])?Object.entries(db.projectMemory[owner]).map(([p,b])=>[p,b?.revision]):[]]
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex')
}
function unavailable(reason='请登录有效账号后管理会话'){
  return {available:false,revision:null,archivedIds:[],archivedCount:0,blockedIds:[],busy:true,blockedReason:reason,pendingCleanupCount:0}
}
export function sessionDeletionView(db,{busy=false,blockedReason=''}={}){
  const owner=currentOwner(db),all=list(db)
  if(!owner||!all)return unavailable()
  const schedules=planRows(db,owner)
  if(!schedules||!Array.isArray(db.projects))return unavailable('会话或计划数据异常，无法安全删除')
  // A malformed schedule with an ambiguous target may hide an association.
  if(schedules.some(x=>!object(x)||!idOk(x.sessionId)||!idOk(x.id)||!Array.isArray(x.history)||x.history.some(h=>!object(h)||typeof h.outcome!=='string')))return unavailable('定时任务记录异常，无法安全确认会话归属')
  const running=all.filter(pending).map(s=>s.id),known=new Set(all.map(s=>s.id))
  const linked=schedules.map(r=>r.sessionId).filter(x=>known.has(x))
  const scheduledRunning=schedules.some(r=>Array.isArray(r.history)&&r.history.some(h=>h?.outcome==='running'))
  const archivedIds=all.filter(s=>s.archived===true).map(s=>s.id)
  const isBusy=!!busy||running.length>0||scheduledRunning
  const cleanup=[...cleanupRows(db).values()].filter(x=>scopeParts(x.scope)?.owner===owner).length
  return {available:true,revision:revision(db,owner,all,schedules),archivedIds,archivedCount:archivedIds.length,blockedIds:[...new Set([...running,...linked])],
    busy:isBusy,blockedReason:isBusy?(blockedReason||'请先停止正在运行或等待审批的任务，再删除会话'):'',pendingCleanupCount:cleanup}
}
function checkedIntent(db,action,value,options){
  const view=sessionDeletionView(db,options),owner=currentOwner(db)
  if(!view.available||view.busy)throw Error(view.blockedReason||'当前不能安全删除会话')
  if(!object(value)||typeof value.revision!=='string'||value.revision!==view.revision)stale()
  let ids
  if(action==='deleteSession'){
    if(Object.keys(value).some(k=>!['scope','id','count','revision'].includes(k))||value.scope!=='session'||value.count!==1||!idOk(value.id))throw Error('单条会话删除确认无效')
    ids=[value.id]
  }else if(action==='deleteArchivedSessions'){
    if(Object.keys(value).some(k=>!['scope','ids','count','revision'].includes(k))||value.scope!=='archived'||!Array.isArray(value.ids)||!Number.isSafeInteger(value.count)||value.count<=0||value.count!==value.ids.length||value.count!==view.archivedCount||value.ids.some(x=>!idOk(x))||new Set(value.ids).size!==value.ids.length)stale()
    const expected=new Set(view.archivedIds)
    if(value.ids.some(x=>!expected.has(x)))stale()
    ids=value.ids
  }else throw Error('未知会话删除操作')
  const target=new Set(ids),selected=db.sessions.filter(s=>target.has(s.id))
  if(selected.length!==ids.length)stale()
  if(db.agentHomes?.some(a=>a.owner===owner&&target.has(a.homeId)))throw Error('不能单独删除成员主会话')
  if(ids.some(x=>view.blockedIds.includes(x)))throw Error('所选会话仍有关联定时任务或未结算操作，请先停止并移除相关计划')
  return {owner,selected,ids}
}
function scopeParts(scope){
  if(typeof scope!=='string'||scope.length>8192)return null
  try{
    const row=JSON.parse(scope)
    if(!Array.isArray(row)||row.length!==4||!ownerOk(row[0])||!(row[1]===''||idOk(row[1]))||!idOk(row[2])||
      typeof row[3]!=='string'||row[3].length>4096||forbidden.test(row[3])||JSON.stringify(row)!==scope)return null
    return {owner:row[0],projectId:row[1],id:row[2],root:row[3]}
  }catch{return null}
}
function cleanupRows(db){
  const out=new Map()
  for(const row of Array.isArray(db.sessionDeletionCleanup)?db.sessionDeletionCleanup:[]){
    if(!object(row)||row.v!==1||!scopeParts(row.scope)||typeof row.image!=='boolean'||typeof row.document!=='boolean'||!row.image&&!row.document)continue
    const old=out.get(row.scope)
    out.set(row.scope,{v:1,scope:row.scope,image:row.image||!!old?.image,document:row.document||!!old?.document})
  }
  return out
}
function liveScopes(db){
  const set=new Set()
  if(db.profiles!==undefined&&!object(db.profiles))return null
  for(const [owner,bucket] of [[db.profile,db],...Object.entries(db.profiles||{})]){
    if(!ownerOk(owner))continue // legacy namespaces cannot equal a valid retirement owner
    if(!Array.isArray(bucket?.sessions))return null
    for(const s of bucket.sessions){
      if(!idOk(s?.id))return null
      const scope=imageScope(owner,s)
      if(!scopeParts(scope))return null
      set.add(scope)
    }
  }
  return set
}
function fallback(db,beforeActive,now){
  if(db.sessions.some(s=>s.id===db.active))return
  const remaining=db.sessions.filter(s=>{
    if(s.archived===true)return false
    if(!s.root)return !s.projectId
    const p=projectFor(db,s)
    return !!p&&p.archived!==true
  })
  let best=null
  for(const s of remaining)if(!best||(Number(s.updatedAt)||0)>(Number(best.updatedAt)||0))best=s
  if(best){db.active=best.id;return}
  const prior=beforeActive?.model,model=Array.isArray(db.models)?db.models.includes(prior)?prior:db.models[0]||'':''
  const s={id:randomUUID(),root:'',projectId:null,archived:false,createdAt:now,updatedAt:now,model,title:'新会话',messages:[],recovery:[],changes:[],localEvents:[]}
  db.sessions=[s,...db.sessions];db.active=s.id
}
const snap=(db,fields)=>Object.fromEntries(fields.map(k=>[k,{exists:has(db,k),value:db[k]}]))
function restore(db,before){for(const [k,row] of Object.entries(before)){if(row.exists)db[k]=row.value;else delete db[k]}}
const ledgers=['sessionDeletionCleanup','imageScopeLedger','documentScopeLedger']
// This can run during startup after reading already committed encrypted
// tombstones. An active or inactive session sharing a scope always wins; never
// purge it. Unknown directory content is retained for later/manual inspection.
export async function reclaimDeletedSessionScopes(db,imageVault,documentVault,{onlyScopes}={}){
  const before=JSON.stringify(ledgers.map(k=>db[k])),rows=cleanupRows(db),live=liveScopes(db)
  const selected=onlyScopes?new Set(onlyScopes):null
  for(const [scope,row] of rows){
    if(!live||selected&&!selected.has(scope)||live.has(scope))continue
    if(row.image)try{if(await imageVault.purgeDeletedScope(scope)){row.image=false;db.imageScopeLedger=(Array.isArray(db.imageScopeLedger)?db.imageScopeLedger:[]).filter(k=>k!==scope)}}catch{}
    if(row.document)try{if(await documentVault.purgeDeletedScope(scope)){row.document=false;db.documentScopeLedger=(Array.isArray(db.documentScopeLedger)?db.documentScopeLedger:[]).filter(k=>k!==scope)}}catch{}
    if(!row.image&&!row.document)rows.delete(scope)
  }
  db.sessionDeletionCleanup=[...rows.values()]
  return {changed:before!==JSON.stringify(ledgers.map(k=>db[k])),pending:[...rows.values()].filter(r=>!selected||selected.has(r.scope)).length}
}
export async function deleteSessionsLocally({db,action,value,save,imageVault,documentVault,now=Date.now(),busy=false,blockedReason=''}){
  if(typeof save!=='function'||!Number.isSafeInteger(now)||now<0)throw Error('会话删除参数无效')
  const {owner,selected,ids}=checkedIntent(db,action,value,{busy,blockedReason})
  const currentScopes=selected.map(s=>imageScope(owner,s))
  if(currentScopes.some(s=>!scopeParts(s))||new Set(currentScopes).size!==currentScopes.length)throw Error('会话附件归属无法安全确认')
  // The same session may have once belonged to another root before its
  // empty draft was cleared. Retire only exact older owner/session scopes
  // authenticated by our existing ledgers. Never derive or enumerate unknown
  // directories, and reclaimDeletedSessionScopes still checks every live scope.
  const targets=new Set(ids),retired=new Map(currentScopes.map(scope=>[scope,{v:1,scope,image:true,document:true}]))
  for(const [field,kind] of [['imageScopeLedger','image'],['documentScopeLedger','document']]){
    for(const scope of Array.isArray(db[field])?db[field]:[]){
      const parts=scopeParts(scope)
      if(!parts||parts.owner!==owner||!targets.has(parts.id))continue
      const task=retired.get(scope)||{v:1,scope,image:false,document:false}
      task[kind]=true;retired.set(scope,task)
    }
  }
  const scopes=[...retired.keys()]

  const beforeActive=db.sessions.find(s=>s.id===db.active),previousActive=db.active
  // The transaction candidate is detached from live application state. The
  // caller serializes it through the same encrypted durable writer while
  // holding the deletion lock; no renderer sees phantom deletion on failure.
  const candidate={...db},unique=new Set(ids),pendingRows=cleanupRows(db)
  for(const [scope,row] of retired){
    const prior=pendingRows.get(scope)
    pendingRows.set(scope,{v:1,scope,image:row.image||!!prior?.image,document:row.document||!!prior?.document})
  }
  candidate.sessionDeletionCleanup=[...pendingRows.values()]
  candidate.sessions=db.sessions.filter(s=>!unique.has(s.id))
  fallback(candidate,beforeActive,now)
  try{if(await save(true,candidate)!==true)throw Error()}
  catch{throw Error('会话删除保存失败，原会话及附件已保留')}
  db.sessions=candidate.sessions;db.active=candidate.active;db.sessionDeletionCleanup=candidate.sessionDeletionCleanup
  // Metadata commit is the point of no return. Failure after this point
  // MUST NOT resurrect deleted sessions or pretend deletion didn't happen.
  const pendingBefore=snap(db,ledgers)
  let cleanupPending=scopes.length
  try{
    const cleanup=await reclaimDeletedSessionScopes(db,imageVault,documentVault,{onlyScopes:scopes})
    cleanupPending=cleanup.pending
    if(cleanup.changed&&await save(true)!==true){restore(db,pendingBefore);cleanupPending=scopes.length}
  }catch{restore(db,pendingBefore);cleanupPending=scopes.length}
  return {ids:[...ids],count:ids.length,active:db.active,activeChanged:db.active!==previousActive,cleanupPending}
}
