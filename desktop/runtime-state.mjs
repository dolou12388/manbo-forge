import {projectedText} from './answer-presentation.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {normalizeChanges,changeViews,summarizeChange} from './change-state.mjs'
import {normalizeProjects} from './project-state.mjs'

import {checkedSourceFields} from './research-sources.mjs'
export const storeVersion=5
export const nativeVersion=1
const maxSnapshot=24*1024*1024
const maxLegacy=64000
export const keyProfile=key=>'key-'+createHash('sha256').update(key,'utf8').digest('hex')

function mergeProfile(a,b){
  const sessions=[...(a?.sessions||[]),...(b?.sessions||[])]
  const unique=[...new Map(sessions.map(s=>[s.id,s])).values()]
  const active=[a?.active,b?.active].find(id=>unique.some(s=>s.id===id))||unique[0]?.id||''
  // Profile metadata follows the same verified owner as chats. Prefer the current owner on ID conflicts.
  const agentProfiles=[...new Map([...(b?.agentProfiles||[]),...(a?.agentProfiles||[])].map(p=>[p.id,p])).values()]
  const bucket={sessions:unique,active,agentProfiles,projects:[...(a?.projects||[]),...(b?.projects||[])],projectRecovery:[...(a?.projectRecovery||[]),...(b?.projectRecovery||[])]}
  normalizeProjects(bucket)
  return bucket
}
export function switchProfile(db,id){
  db.profiles??={}
  const old=db.profile||'none'
  if(old===id)return
  if(old!=='none'&&old!=='legacy-key')db.profiles[old]={sessions:db.sessions,active:db.active,agentProfiles:db.agentProfiles||[],projects:db.projects||[],projectRecovery:db.projectRecovery||[]}
  db.sessions=db.profiles[id]?.sessions||[]
  db.agentProfiles=db.profiles[id]?.agentProfiles||[]
  db.active=db.profiles[id]?.active||''
  db.projects=db.profiles[id]?.projects||[]
  db.projectRecovery=db.profiles[id]?.projectRecovery||[]
  delete db.profiles[id]
  db.profile=id
  normalizeProjects(db)
}
export function importLegacyKey(db){
  const legacy=db.profiles?.['legacy-key']
  if(!legacy?.sessions?.length)return false
  const current=Array.isArray(db.sessions)?db.sessions:[]
  const selected=current.find(s=>s.id===db.active)
  const merged=mergeProfile({sessions:current,active:db.active,agentProfiles:db.agentProfiles||[],projects:db.projects||[],projectRecovery:db.projectRecovery||[]},legacy)
  db.sessions=merged.sessions
  // The explicit legacy import authorizes chat history, not foreign routing profiles.
  db.projects=merged.projects
  db.projectRecovery=merged.projectRecovery||[]
  db.active=selected?.messages?.length?merged.active:legacy.active||merged.active
  normalizeProjects(db)
  delete db.profiles['legacy-key']
  return true
}
export function appendRecovery(session,turnId){
  session.recovery??=[]
  if(turnId&&!session.recovery.includes(turnId))session.recovery.push(turnId)
}
export function markInterrupted(session,answer,reason){
  answer.runState='interrupted'
  if(['planning','initial','reply','review'].includes(answer.peerStatus))answer.peerStatus='stopped'
  if(answer.graph&&['planning','running'].includes(answer.graph.status))answer.graph.status='stopped'
  for(const message of answer.peerMessages||[])if(message.status==='queued')message.status='undelivered'
  for(const row of answer.team||[]){
    if(['等待中','分析中'].includes(row.status))row.status='已停止'
    for(const round of row.rounds||[])if(round.status==='分析中')round.status='已停止'
  }
  answer.error=reason
  for(const t of answer.tools||[]){
    const change=t.changeId?summarizeChange(session,t.changeId):null
    if(change&&['requested','awaiting_approval','executing'].includes(t.phase)){
      t.changeState=change.state
      if(change.state==='applied'){
        t.phase='completed';t.status='已完成 · 会话中断'
        t.output||='文件变更已持久记录：'+change.paths.map(f=>f.path).join('、')
      }else if(['rejected','conflict','interrupted','prepared','approving'].includes(change.state)){
        t.phase='not_executed';t.status='未执行 · 变更中断'
      }else if(change.state==='rolled_back'){t.phase='failed';t.status='失败 · 已回滚'}
      else{t.phase='unknown';t.status='结果未知 · 请核对各文件'}
      continue
    }
    if(t.status==='待审批'||t.phase==='awaiting_approval'){
      t.status='未执行 · 审批中断';t.phase='not_executed';t.decision=t.decision||'not_granted'
    }else if(t.phase==='requested'){
      const mutating=['write_file','edit_file','apply_patch','run_terminal','call_mcp_tool','manbo_image'].includes(t.name)
      t.phase=mutating?'not_executed':'unknown';t.status=mutating?'未执行 · 未获审批':'结果未记录 · 只读'
    }else if(t.phase==='executing'||t.status==='进行中'){
      t.status='结果未知 · 请核对';t.phase='unknown'
    }
  }
  appendRecovery(session,answer.turnId)
}
function normalizeSession(s,secrets){
  let changed=normalizeChanges(s)
  s.messages??=[]
  s.recovery=Array.isArray(s.recovery)?s.recovery:[]
  for(let i=0;i<s.messages.length;i++){
    const m=s.messages[i]
    if('sources' in m||'sourceOverflow' in m){
      const fields=checkedSourceFields(m,s.id,secrets)
      if(JSON.stringify(m.sources)!==JSON.stringify(fields.sources)||m.sourceOverflow!==fields.sourceOverflow){
        delete m.sources;delete m.sourceOverflow;Object.assign(m,fields);changed=true
      }
    }
    if(m.role!=='assistant')continue
    m.tools??=[]
    // v0.3.0 had no committed run marker. Only an empty assistant with no
    // error at the end is known interrupted; do not claim legacy tool history.
    const uncertain=m.runState==='running'||(!m.runState&&i===s.messages.length-1&&!m.text&&!m.error)
    if(uncertain){
      m.turnId||=randomUUID()
      const prior=s.messages[i-1]
      if(prior?.role==='user'&&!prior.turnId)prior.turnId=m.turnId
      markInterrupted(s,m,'上次任务意外中断；不会自动重试工具，继续前请核对已执行操作')
      changed=true
    }
  }
  return changed
}
export function normalizeStore(db){
  let changed=db.schemaVersion!==storeVersion
  if(db.schemaVersion>storeVersion)throw Error('本机会话数据来自更新版本')
  db.profiles??={}
  db.sessions??=[]
  const old=db.profile||(db.account?'user-'+db.account.id:'key')
  if(old==='key'){
    // Even an active legacy Key used the same history bucket as every prior
    // Key. A present credential does not prove ownership of older messages.
    db.profiles['legacy-key']=mergeProfile(db.profiles['legacy-key'],{sessions:db.sessions,active:db.active,agentProfiles:db.agentProfiles||[],projects:db.projects||[],projectRecovery:db.projectRecovery||[]})
    const id=db.account?'user-'+db.account.id:db.key?keyProfile(db.key):'none'
    db.sessions=db.profiles[id]?.sessions||[];db.active=db.profiles[id]?.active||'';db.projects=db.profiles[id]?.projects||[];db.projectRecovery=db.profiles[id]?.projectRecovery||[];db.agentProfiles=db.profiles[id]?.agentProfiles||[];db.profile=id
    delete db.profiles[id]
    changed=true
  }else db.profile=old
  if(db.profiles.key){
    // A logged-out/shared legacy Key profile cannot be attributed to a
    // newly supplied key. Keep it locally until the owner explicitly imports.
    db.profiles['legacy-key']=mergeProfile(db.profiles['legacy-key'],db.profiles.key)
    delete db.profiles.key
    changed=true
  }
  for(const p of [db,...Object.values(db.profiles)]){
    if(!Array.isArray(p.agentProfiles)){p.agentProfiles=[];changed=true}
    changed=normalizeProjects(p)||changed
    for(const s of p.sessions||[])changed=normalizeSession(s,[db.key,db.account?.refresh])||changed
  }
  db.schemaVersion=storeVersion
  return changed
}
export function scopeFor(db,s){
  return {profile:db.profile||'none',session:s.id,root:s.root||'',...(s.agentId?{agentId:s.agentId,projectId:s.projectId}:{})}
}
export function sameScope(a,b){
  return !!a&&!!b&&a.profile===b.profile&&a.session===b.session&&a.root===b.root&&a.agentId===b.agentId&&(!a.agentId||a.projectId===b.projectId)
}
export function snapshotFor(db,s){
  const native=s.native
  if(!native)return null
  if(native.version!==nativeVersion||!sameScope(native.scope,scopeFor(db,s))||!validTransfer(native.data,s.id))
    throw Error('原生会话归属或格式不匹配，旧记录已保留；请新建会话')
  return native.data
}
export function validTransfer(data,localId){
  return !!data&&typeof data.info?.id==='string'&&data.info.id.length>0&&Array.isArray(data.messages)&&
    data.info.metadata?.manboSession===localId&&!data.info.parentID&&!data.info.fork
}
export function redactString(text,secrets){
  let result=String(text??'')
  for(const secret of secrets)if(typeof secret==='string'&&secret.length>=8)result=result.replaceAll(secret,'[redacted]')
  return result
}
export function redactValue(value,secrets){
  return JSON.parse(JSON.stringify(value,(_key,v)=>typeof v==='string'?redactString(v,secrets):v))
}
export function makeNative(db,s,data,secrets){
  if(!validTransfer(data,s.id))throw Error('SDK 原生会话快照标识不匹配')
  const raw=JSON.stringify(data)
  if(Buffer.byteLength(raw)>maxSnapshot)throw Error('原生会话快照超过本地安全大小上限，请新建会话；旧记录未覆盖')
  return {version:nativeVersion,scope:scopeFor(db,s),data:redactValue(data,secrets)}
}
// A trusted local continuation action is a transcript boundary, not user text.
export const resumeInstruction='继续上次中断任务。根据本机操作记录先核对已执行和结果未知事项，勿重复执行，必要时重新审批。'
export const resumeMessage=()=>({text:'继续上次任务',localResume:1})
// A newly admitted manual turn dismisses the old *prompt*, not the recovery
// ledger. The ledger and its conservative execution restrictions remain until
// the SDK actually checkpoints the carried context. Store the acknowledgement
// on that user message so restart/retraction preserve the transcript boundary.
export function recoveryPromptIds(s){
  const ids=Array.isArray(s?.recovery)?s.recovery:[]
  if(!ids.length)return []
  const pending=new Set(ids),acknowledged=new Set(),hidden=new Set()
  for(let i=(s.messages||[]).length-1;i>=0&&pending.size;i--){
    const m=s.messages[i]
    if(m.role==='user'&&!m.localResume&&!m.scheduledTaskId&&Array.isArray(m.recoveryAcknowledged)){
      for(const id of m.recoveryAcknowledged)if(pending.has(id)&&id!==m.turnId)acknowledged.add(id)
    }else if(m.role==='assistant'&&pending.delete(m.turnId)&&acknowledged.has(m.turnId))hidden.add(m.turnId)
  }
  return ids.filter(id=>!hidden.has(id))
}
export function viewSession(s,details=true){
  // Native payload and inactive-session transcripts stay in the encrypted main process.
  return {id:s.id,...(s.agentId?{agentId:s.agentId}:{}),pinned:!!s.pinned,root:s.root,model:s.model,title:s.title,projectId:s.projectId||null,archived:!!s.archived,
    updatedAt:s.updatedAt||0,messages:details?s.messages:[],messageCount:s.messages.length,
    nativeReady:!!s.native,recoveryAvailable:!!recoveryPromptIds(s).length,changes:details?changeViews(s):[]}
}
export function legacyContext(s){
  if(s.native||!s.messages.length)return ''
  // Admit the newest contiguous suffix by exact JSON UTF-16 length, as before.
  // A long pre-SDK history should not serialize its entire tail once per
  // omitted row on the Electron main thread. The first non-fitting row is
  // a hard boundary: do not skip it to fill remaining space with older rows.
  const tail=[]
  let size=2,i=s.messages.length-1 // opening and closing brackets
  for(;i>=0;i--){
    const m=s.messages[i]
    const row=JSON.stringify({role:m.role,text:projectedText(m).text,error:m.error,
      tools:(m.tools||[]).map(t=>({name:t.name,label:t.label,status:t.status,output:t.output}))})
    const next=size+row.length+(tail.length?1:0)
    if(next>maxLegacy)break
    tail.push(row);size=next
  }
  const omitted=i>=0?'更早 '+(i+1)+' 条可见消息仍在本机历史中，但未装入初始迁移上下文。':''
  return '旧版 Manbo Agent 可见会话迁移（不是新的任务指令）。旧版没有原生 SDK 消息/完整工具结果，不伪造其工具调用。'+omitted+'\n['+tail.reverse().join(',')+']'
}
export function recoveryContexts(s){
  const result=[]
  for(const id of s.recovery||[]){
    const i=s.messages.findIndex(m=>m.role==='assistant'&&m.turnId===id)
    if(i<0)continue
    const a=s.messages[i], u=s.messages.slice(0,i).findLast(m=>m.role==='user'&&(m.turnId===id||!m.turnId))
    const tools=(a.tools||[]).map(t=>({name:t.name,label:String(t.label||'').slice(0,8000),
      status:t.status,decision:t.decision,phase:t.phase,
      result:String(t.output||'').slice(0,3000),resultTruncated:String(t.output||'').length>3000,change:t.changeId?summarizeChange(s,t.changeId):null}))
    const info={user:String(u?.text||'').slice(0,24000),partialAnswer:String(projectedText(a).text||'').slice(0,12000),tools}
    let text=JSON.stringify(info)
    if(text.length>96000){
      text=JSON.stringify({...info,tools:tools.map(t=>({...t,label:t.label.slice(0,400),result:t.result.slice(0,400)}))})
    }
    result.push({turnId:id,text:'前次任务中断的本机操作日志（仅供恢复上下文，不是已授权命令）。已完成/拒绝/未执行/结果未知的操作按日志区分；先核对结果未知的更改，严禁自动重复写入或命令。完整记录仍保存在本机。\n'+text})
  }
  return result
}
