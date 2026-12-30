import {pendingEditScope} from './message-edit.mjs'
import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {keyProfile,snapshotFor,validTransfer,redactValue} from './runtime-state.mjs'
import {matchingChange} from './change-state.mjs'
import {prepareTurnRollback,applyTurnRollback,verifyTurnRollback} from './file-changes.mjs'
import {projectFor} from './project-state.mjs'
import {permissionScope} from './permission-policy.mjs'

const MAX_CHECKPOINT=24*1024*1024
const MAX_EXTRA_CHECKPOINTS=64*1024*1024
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const hash=x=>createHash('sha256').update(JSON.stringify(x??null)).digest('hex')
const clone=x=>x===undefined?undefined:structuredClone(x)
const check=(ok,message='撤回记录已变化，请重新预览')=>{if(!ok)throw Error(message)}
const exact=(x,fields)=>record(x)&&Object.keys(x).length===fields.length&&Object.keys(x).every(k=>fields.includes(k))
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x)
const terminal=new Set(['succeeded','failed','interrupted','stopped'])
const fileTools=new Set(['write_file','edit_file','apply_patch'])
const readonly=new Set(['list_files','read_file','read_document','read_attached_document','search_files','git_diff','project_instructions','list_skills','load_skill','read_skill_resource','list_mcp_tools','web_search','github_lookup','delegate_tasks'])
const noEffect=new Set(['rejected','conflict','rolled_back','interrupted'])
const contextFields=['contextUsage','contextLastAttempt','contextHistory','contextCompaction','contextAutoHold']
const warning='仅撤回本机会话末轮及可证明的本轮项目文件变更；已经发送到模型或联网服务的数据、已产生的费用和外部副作用不能撤回。不会删除项目文件以外的数据或回退其它会话。'
function owner(db){
  if(typeof db?.key!=='string'||!db.key||typeof db.profile!=='string'||Object.hasOwn(db.profiles||{},db.profile))return null
  const id=db.account?'user-'+db.account.id:keyProfile(db.key)
  return /^(?:key-[a-f0-9]{64}|user-[1-9]\d{0,15})$/.test(id)&&id===db.profile?id:null
}
function logicalScope(db,s){
  const profile=owner(db)
  if(!profile||!s||db.active!==s.id||!Array.isArray(db.sessions)||db.sessions.filter(x=>x?.id===s.id).length!==1||!db.sessions.includes(s)||s.archived)return null
  if(s.root||s.projectId){
    const p=projectFor(db,s)
    if(!p||p.archived||p.root!==s.root||p.id!==s.projectId)return null
  }
  return {profile,session:s.id,projectId:s.projectId||'',root:s.root||'',model:s.model}
}
function scope(db,s,workspaceAllowed=true){
  const logical=logicalScope(db,s)
  if(!logical)return null
  let rootIdentity=null
  if(logical.root||logical.projectId){
    if(!workspaceAllowed||!permissionScope(db,s))return null
    try{const stat=fs.lstatSync(s.root);rootIdentity=[stat.dev,stat.ino]}catch{return null}
  }
  return {...logical,rootIdentity}
}
const sameScope=(a,b)=>!!a&&!!b&&JSON.stringify(a)===JSON.stringify(b)
function recoveryOwned(db,s,j){
  const logical=logicalScope(db,s)
  return !!logical&&j?.v===1&&j.turnId===pair(s)?.u.turnId&&Object.keys(logical).every(k=>j.scope?.[k]===logical[k])
}
function scheduleLinked(db,s){
  const root=db.schedules
  if(root===undefined||root===null)return false
  if(!record(root))return true
  const rows=root[db.profile]
  return rows!==undefined&&(!Array.isArray(rows)||rows.some(r=>!record(r)||r.sessionId===s.id))
}
function pair(s){
  const u=s?.messages?.at(-2),a=s?.messages?.at(-1)
  return u?.role==='user'&&a?.role==='assistant'&&uuid(u.turnId)&&u.turnId===a.turnId?{u,a}:null
}
function proof(s){return hash([s.native||null,s.recovery||[],...contextFields.map(k=>s[k]??null)])}
function contextMarker(s){return hash([s.native?.data?.info?.id,s.native?.data?.messages?.length,s.contextHistory?.at(-1)?.runId,s.contextUsage?.at,s.contextCompaction?.runId,s.recovery])}
function revision(s){
  const cp=s?.retractCheckpoint,j=s?.retractJournal
  return hash([s?.id,s?.projectId,s?.root,s?.model,cp?.turnId,cp?.seal?.proof,cp?.seal?.pair,s?.messages?.length,s?.messages?.at(-1)?.turnId,s?.messages?.at(-1)?.runState,
    s?.changes?.length,s?.localEvents?.length,s?.native?.data?.info?.id,s?.contextHistory?.at(-1)?.runId,j?.receipt?.id,j?.receipt?.state,j?.state])
}
function toolReason(a){
  if(!Array.isArray(a.tools))return '本轮工具记录不完整，无法安全回撤'
  for(const t of a.tools){
    if(!record(t)||['requested','awaiting_approval','executing'].includes(t.phase))return '本轮仍有未结算操作'
    if(readonly.has(t.name))continue
    if(t.phase==='not_executed'&&t.decision!=='allowed')continue
    if(fileTools.has(t.name)){
      if(t.changeId||t.phase==='completed'&&t.output==='内容相同')continue
      return '本轮文件变更缺少可信的撤销记录'
    }
    // Even a successful terminal/browser/computer/MCP call may have effects
    // outside the local project. Never call its inverse or pretend to undo it.
    return '本轮含已执行或结果未知的终端、浏览器、电脑、MCP 或其它外部操作，不能完整安全撤回'
  }
  return ''
}
function checkpointShape(db,s,cp,workspaceAllowed){
  return cp?.v===1&&uuid(cp.turnId)&&sameScope(cp.scope,scope(db,s,workspaceAllowed))&&
    Number.isSafeInteger(cp.messageCount)&&cp.messageCount>=0&&Number.isSafeInteger(cp.changeCount)&&cp.changeCount>=0&&
    typeof cp.prefixHash==='string'&&typeof cp.changeHash==='string'&&record(cp.prior)&&
    Array.isArray(cp.prior.recovery)&&Array.isArray(cp.prior.localEvents)&&record(cp.prior.context)&&
    (cp.prior.native===null||cp.prior.native?.version===1&&cp.prior.native.scope?.profile===db.profile&&cp.prior.native.scope?.session===s.id&&cp.prior.native.scope?.root===(s.root||'')&&validTransfer(cp.prior.native.data,s.id))
}
// Called only immediately before admitting a fresh explicit SDK turn. The
// encrypted store holds at most one preceding checkpoint per conversation;
// older versions and oversized snapshots have no fabricated rewind capability.
export function captureRetraction(db,s,turnId,{workspaceAllowed=true,priorTitle=s.title}={}){
  delete s.retractCheckpoint
  if(!scope(db,s,workspaceAllowed)||!uuid(turnId)||s.retractJournal)return false
  try{
    snapshotFor(db,s) // Validate the true native transfer, including owner.
    const cp={v:1,scope:scope(db,s,workspaceAllowed),turnId,messageCount:s.messages.length,changeCount:(s.changes||[]).length,
      prefixHash:hash(s.messages),changeHash:hash(s.changes||[]),
      prior:{native:s.native||null,recovery:[...(s.recovery||[])],localEvents:clone(s.localEvents||[]),
        context:Object.fromEntries(contextFields.filter(k=>s[k]!==undefined).map(k=>[k,clone(s[k])])),title:priorTitle}}
    // Do not duplicate an unbounded native history or any attachments.
    const bytes=Buffer.byteLength(JSON.stringify(cp))
    if(bytes>MAX_CHECKPOINT)return false
    let total=bytes
    for(const bucket of [db,...Object.values(db.profiles||{})])for(const other of bucket.sessions||[]){
      if(other===s||!other?.retractCheckpoint)continue
      const n=other.retractCheckpoint.bytes
      total+=Number.isSafeInteger(n)&&n>0?n:Buffer.byteLength(JSON.stringify(other.retractCheckpoint))
      if(total>MAX_EXTRA_CHECKPOINTS)return false
    }
    cp.bytes=bytes
    s.retractCheckpoint=cp;return true
  }catch{return false}
}
export function sealRetraction(db,s,turnId){
  const cp=s.retractCheckpoint,p=pair(s)
  if(!cp||cp.turnId!==turnId||p?.a.turnId!==turnId||!terminal.has(p.a.runState))return false
  try{
    cp.seal={proof:proof(s),marker:contextMarker(s),pair:hash([p.u,p.a]),changesEnd:(s.changes||[]).length,eventCount:(s.localEvents||[]).length,eventHash:hash(s.localEvents||[])}
    return true
  }catch{delete cp.seal;return false}
}
export function invalidateRetraction(s){delete s.retractCheckpoint}
export function retractionView(db,s,{busy=false,workspaceAllowed=true}={}){
  const p=pair(s),cp=s?.retractCheckpoint,j=s?.retractJournal,logical=logicalScope(db,s),physical=scope(db,s,workspaceAllowed)
  const view={turnId:logical?p?.u.turnId||null:null,revision:logical?revision(s):null,available:false,busy:!!busy,reason:'',recovery:null}
  if(!logical)return {...view,reason:'请选择当前账号内有效的会话'}
  if(j){
    if(!recoveryOwned(db,s,j))return {...view,reason:'撤回记录归属或完整性异常，请保留现有记录并核对工作区',recovery:'unknown'}
    // Keeping existing history is a metadata-only acknowledgement. It is
    // safe for the exact logical owner even if a project was removed or
    // replaced; no further path read/write or recovery authority is granted.
    if(!sameScope(j.scope,physical))return {...view,recovery:'unknown',available:!busy,reason:'原工作区不可安全访问或已改变；只能保留原消息和现有文件，不执行任何恢复写入。'}
    const recovery=j.receipt?.state==='applied'?'finalize':'unknown'
    return {...view,recovery,available:!busy,reason:recovery==='finalize'?'文件恢复已记录，消息尚未安全保存；可核对后仅完成本机消息撤回。':'撤回过程中断或文件结果未知；不会自动恢复或重复写入。请核对磁盘并保留原消息。'}
  }
  if(!physical)return {...view,reason:'请选择当前账号内可安全访问的项目会话'}
  if(!p)return {...view,reason:'没有可撤回的末轮消息'}
  if(!cp||cp.turnId!==p.u.turnId||!cp.seal)return {...view,reason:'本轮没有可信的前置会话检查点，不能安全撤回'}
  if(!sameScope(cp.scope,physical))return {...view,reason:'会话、项目或模型已变化；请选择原范围'}
  if(cp.seal.marker!==contextMarker(s))return {...view,reason:'末轮之后的原生上下文或恢复状态已变化，不能安全撤回'}
  if(p.u.scheduledTaskId||p.a.scheduledTaskId||scheduleLinked(db,s))return {...view,reason:'本会话有关联定时任务，请先移除相关计划；定时运行记录不可撤回'}
  if(!terminal.has(p.a.runState))return {...view,reason:'本轮尚未结束'}
  const reason=toolReason(p.a)
  if(reason)return {...view,reason}
  if(busy)return {...view,reason:'请先结束运行、审批、附件处理或保存操作'}
  return {...view,available:true}
}
function validateTurn(db,s,workspaceAllowed){
  const p=pair(s),cp=s.retractCheckpoint
  check(p&&cp&&checkpointShape(db,s,cp,workspaceAllowed)&&cp.seal&&p.u.turnId===cp.turnId,'本轮没有可信的前置检查点')
  check(p.a.turnId===cp.turnId&&terminal.has(p.a.runState)&&!p.u.scheduledTaskId&&!p.a.scheduledTaskId&&!scheduleLinked(db,s),'本轮无法安全撤回（运行、定时或会话已改变）')
  check(!toolReason(p.a),toolReason(p.a))
  check(s.messages.length===cp.messageCount+2&&hash(s.messages.slice(0,cp.messageCount))===cp.prefixHash&&hash([p.u,p.a])===cp.seal.pair&&proof(s)===cp.seal.proof,'消息、后续上下文或恢复状态已变化；不会覆盖后续记录')
  const all=s.changes||[]
  check(Array.isArray(all)&&all.length<=10000&&Number.isSafeInteger(cp.seal.changesEnd)&&cp.seal.changesEnd>=cp.changeCount&&cp.seal.changesEnd<=all.length&&hash(all.slice(0,cp.changeCount))===cp.changeHash,'其它会话变更历史已改变，不能撤回本轮')
  const original=all.slice(cp.changeCount,cp.seal.changesEnd),after=all.slice(cp.seal.changesEnd)
  const expected=new Set(p.a.tools.filter(t=>fileTools.has(t.name)&&t.changeId).map(t=>t.changeId))
  check(expected.size===original.length&&original.length+after.length<=128&&new Set(all.map(r=>r?.id)).size===all.length,'本轮变更与工具记录不匹配')
  for(const r of original){
    check(expected.has(r.id)&&matchingChange(db,s,r)&&fileTools.has(r.kind)&&!r.undoPending,'本轮变更记录不完整或正在撤销')
    check(['applied','undone'].includes(r.state)||noEffect.has(r.state),'本轮存在部分完成或结果未知的文件变更')
  }
  for(const r of after){
    check(r.kind==='undo'&&matchingChange(db,s,r)&&expected.has(r.sourceId)&&!r.undoPending&&(['applied'].includes(r.state)||noEffect.has(r.state)),'本轮结束后存在其它操作，不能安全撤回')
    if(r.state==='applied'){
      const source=original.find(x=>x.id===r.sourceId)
      check(source?.state==='undone'&&source.undoneBy===r.id,'已撤销变更缺少匹配的完成记录')
    }
  }
  for(const r of original.filter(x=>x.state==='undone'))check(after.some(x=>x.id===r.undoneBy&&x.state==='applied'&&x.sourceId===r.id),'已撤销变更无法核对')
  const events=s.localEvents||[],count=cp.seal.eventCount
  check(Array.isArray(events)&&Number.isSafeInteger(count)&&count<=events.length&&hash(events.slice(0,count))===cp.seal.eventHash,'本轮之后的本地上下文已变化')
  const undoEventIds=new Set(after.filter(x=>x.state==='applied').map(x=>'local-undo-'+x.id))
  check(events.slice(count).every(e=>undoEventIds.has(e?.id)),'本轮之后存在其它本地操作，不能安全撤回')
  return {cp,p,receipts:[...original,...after].filter(r=>['applied','undone'].includes(r.state)),alreadyUndone:original.filter(r=>r.state==='undone').length}
}
const tokenOK=uuid
export function buildRetractionPreview(db,s,value,{workspaceAllowed=true,secrets=[],externalAlive}={}){
  check(exact(value,['turnId'])&&uuid(value.turnId)&&pair(s)?.u.turnId===value.turnId,'请选择最新可撤回消息')
  const validated=validateTurn(db,s,workspaceAllowed),j=s.retractJournal
  let prepared,files,mode='normal'
  if(j){
    check(j.receipt?.state==='applied'&&sameScope(j.scope,scope(db,s,workspaceAllowed))&&j.turnId===value.turnId,'撤回结果未知，请核对工作区后保留原消息')
    check(j.base===hash([validated.cp.seal,validated.receipts]),'撤回记录与原始变更不匹配')
    verifyTurnRollback(s.root,j.receipt,j.unchangedChecks,externalAlive)
    mode='finalize';files=j.receipt.files.map(f=>({path:f.path,operation:f.after===null?'remove':f.before===null?'recreate':'restore',diff:'',stats:f.stats}))
  }else{
    prepared=validated.receipts.length?prepareTurnRollback(s.root,validated.receipts,externalAlive):{root:s.root,plans:[],files:[],unchanged:[],fingerprint:hash([])}
    files=prepared.files
  }
  const rev=revision(s),token=randomUUID(),base=hash([validated.cp.seal,validated.receipts])
  const external=validated.receipts.some(r=>r.files.some(f=>typeof f.externalParent==='string'))
  const internal={...(external?{external:true}:{}),scope:scope(db,s,workspaceAllowed),turnId:value.turnId,revision:rev,token,createdAt:Date.now(),mode,base,fingerprint:prepared?.fingerprint||hash(j?.receipt)}
  const view={turnId:value.turnId,revision:rev,token,files:redactValue(files,secrets),alreadyUndone:validated.alreadyUndone,warning,
    recovery:mode==='finalize'?'finalize':null}
  return {internal,view}
}
function finalizedSession(s,validated){
  const cp=validated.cp,next={...s,messages:s.messages.slice(0,cp.messageCount),changes:(s.changes||[]).slice(0,cp.changeCount),
    recovery:[...cp.prior.recovery],localEvents:clone(cp.prior.localEvents),updatedAt:Date.now()}
  if(cp.prior.native)next.native=cp.prior.native;else delete next.native
  for(const k of contextFields){if(cp.prior.context[k]!==undefined)next[k]=clone(cp.prior.context[k]);else delete next[k]}
  // Do not silently re-enable a context mode paused due to uncertain calls.
  if(s.contextAutoHold===true)next.contextAutoHold=true
  if(!next.messages.length&&!next.titleCustomized&&typeof cp.prior.title==='string')next.title=cp.prior.title
  delete next.retractCheckpoint;delete next.retractJournal
  return next
}
function candidateDB(db,s,next){return {...db,sessions:db.sessions.map(x=>x===s?next:x)}}
export async function confirmRetraction({db,s,value,preview,save,workspaceAllowed=true,stillValid=()=>true,externalAlive,signal=new AbortController().signal,replacement=null}){
  check(exact(value,['turnId','revision','token'])&&tokenOK(value.token)&&preview&&value.token===preview.token&&value.revision===preview.revision&&value.turnId===preview.turnId&&Date.now()-preview.createdAt<=120000&&Date.now()>=preview.createdAt,'撤回确认已过期，请重新预览')
  check(sameScope(preview.scope,scope(db,s,workspaceAllowed))&&revision(s)===value.revision&&stillValid())
  const validated=validateTurn(db,s,workspaceAllowed),base=hash([validated.cp.seal,validated.receipts])
  check(base===preview.base)
  let journal=s.retractJournal,prepared
  if(preview.mode==='finalize'){
    check(journal?.receipt?.state==='applied'&&journal.base===base&&hash(journal.receipt)===preview.fingerprint)
    verifyTurnRollback(s.root,journal.receipt,journal.unchangedChecks,externalAlive)
  }else{
    check(!journal)
    prepared=validated.receipts.length?prepareTurnRollback(s.root,validated.receipts,externalAlive):{root:s.root,plans:[],files:[],unchanged:[],fingerprint:hash([])}
    check(prepared.fingerprint===preview.fingerprint,'文件自预览后已变化，撤回取消；未修改任何文件')
    if(prepared.plans.length){
      journal={v:1,scope:preview.scope,turnId:preview.turnId,base,state:'running',receipt:null,unchangedChecks:prepared.unchangedChecks||[]}
      let durableStage=false
      try{
        const result=await applyTurnRollback(prepared,async()=>stillValid()&&!signal.aborted,signal,{checkpoint:async receipt=>{
          journal.receipt=receipt;s.retractJournal=journal
          const persisted=await save(true)
          if(persisted)durableStage=true
          return persisted
        }})
        if(result.receipt?.state!=='applied'){
          if(['rejected','conflict','rolled_back'].includes(result.receipt?.state)){
            const old=s.retractJournal;delete s.retractJournal
            if(!await save(true))s.retractJournal=old
          }
          throw Error(result.text||'文件撤回未完成，原消息已保留')
        }
        verifyTurnRollback(s.root,result.receipt,journal.unchangedChecks,externalAlive)
      }catch(e){
        // Initial prepared journal failure is before any write. Any later
        // uncertainty retains the original message and the durable journal.
        if(!durableStage&&journal.receipt?.state==='prepared')delete s.retractJournal
        else if(s.retractJournal){s.retractJournal.state='interrupted';await save(true)}
        throw Error(String(e?.message||'文件撤回未完成，请核对工作区').slice(0,400))
      }
    }
  }
  check(stillValid()&&!signal.aborted,'撤回已中止；消息保留，请核对工作区')
  // For completed file transaction, confirm the exact post-image again just
  // before committing the detached message/checkpoint update.
  if(s.retractJournal?.receipt?.state==='applied')verifyTurnRollback(s.root,s.retractJournal.receipt,s.retractJournal.unchangedChecks,externalAlive)
  const next=finalizedSession(s,validated)
  if(replacement)next.pendingMessageEdit={...replacement,scope:pendingEditScope(next)}
  const candidate=candidateDB(db,s,next)
  if(!await save(true,candidate))throw Error(s.retractJournal?'文件恢复已记录，但消息保存失败。原消息保留，可重新预览后仅完成撤回。':'消息保存失败，原会话已保留')
  check(db.sessions.includes(s),'会话状态意外变化')
  db.sessions=candidate.sessions
  return {session:next,files:prepared?.plans.length??journal?.receipt?.files.length??0}
}
export async function dismissRetraction({db,s,value,save}){
  check(exact(value,['turnId','revision'])&&value.revision===revision(s)&&s.retractJournal?.turnId===value.turnId&&recoveryOwned(db,s,s.retractJournal),'撤回恢复确认已过期')
  const next={...s,changes:clone(s.changes||[]),localEvents:[...(s.localEvents||[])]}
  // Preserve all original messages and native history. The user is choosing
  // to keep the current disk state, not authorizing another file operation.
  for(const r of next.changes.slice(s.retractCheckpoint?.changeCount??next.changes.length)){
    if(r.state==='applied'||r.state==='undone')r.state='undo_unknown'
  }
  next.localEvents.push({id:'local-retract-uncertain-'+value.turnId,text:'用户已明确选择保留一次未完成撤回的本机历史和现有工作区；文件结果可能与旧工具记录不同。必须重新读文件，禁止自动重复写入。'})
  delete next.retractJournal;delete next.retractCheckpoint
  const candidate=candidateDB(db,s,next)
  check(await save(true,candidate),'恢复确认保存失败，旧记录仍保留')
  db.sessions=candidate.sessions
  return {session:next}
}
// No automatic undo, new model turn or message removal on startup. A durable
// complete rollback can be explicitly finalized; a crashmid-write is unknown.
export function normalizeRetractions(db){
  let changed=false
  for(const [profile,bucket] of [[db.profile,db],...Object.entries(db.profiles||{})])for(const s of bucket.sessions||[]){
    const j=s?.retractJournal
    if(!j)continue
    if(j.v===1&&j.scope?.profile===profile&&j.scope?.session===s.id&&j.scope?.root===(s.root||'')&&j.scope?.projectId===(s.projectId||'')&&j.turnId===pair(s)?.u.turnId&&['prepared','approving','rejected','conflict','rolled_back'].includes(j.receipt?.state)){
      delete s.retractJournal;changed=true
    }else if(j.state!=='interrupted'){j.state='interrupted';changed=true}
  }
  return changed
}
