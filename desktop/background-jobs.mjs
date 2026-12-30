// Host-owned journal; no renderer/model supplies identity, pricing, paths, bytes or owners.
// Synchronous claims precede every await. Durable writes precede external work and summary.
import {randomUUID} from 'node:crypto'
const id=()=>randomUUID(),cap=256,terminal=new Set(['completed','failed','cancelled','unknown'])
// Volatile publication barriers are never serialized. In-flight saves may
// contain the final state (for crash safety); it is not yet a user-visible fact.
export const waitingControls=new WeakSet()
export const publishingImages=new WeakSet(),movingTasks=new WeakSet(),publishingSummaries=new WeakSet()
export const hiddenStudioVersion=(s,version)=>!!s?.backgroundRuns?.some(r=>publishingImages.has(r)&&r.artifactVersion===version)
export function committedBackgroundView(s,view){
  if(!view.messages?.length||!s.backgroundRuns?.some(r=>publishingImages.has(r)||publishingSummaries.has(r)))return view
  return {...view,messages:view.messages.map(m=>{
    if(m.backgroundTeamId&&s.backgroundRuns.some(r=>r.id===m.backgroundTeamId&&publishingImages.has(r))){
      return {...m,team:m.team.map(({result,thinking,...member})=>({...member,status:'待保存'}))}
    }
    if(m.researchTaskId&&s.backgroundRuns.some(r=>r.id===m.researchTaskId&&publishingImages.has(r))){
      const {sources,sourceOverflow,...view}=m
      return {...view,text:''}
    }
    const r=s.backgroundRuns.find(r=>m.role==='assistant'&&((publishingImages.has(r)&&!r.source&&m.turnId===r.originTurnId)||(publishingSummaries.has(r)&&m.turnId===r.summaryTurnId)))
    if(!r)return m
    if(publishingSummaries.has(r))return {...m,runState:'running'}
    return {...m,tools:m.tools.map(t=>t.callId!==r.toolCallId?t:{...t,phase:'executing',status:'保存中',studioImageVersion:undefined})}
  })}
}
const rows=s=>Array.isArray(s.backgroundRuns)?s.backgroundRuns:[]
const groups=db=>[db,...Object.values(db.profiles||{})].flatMap(x=>x.sessions||[])
const fail=m=>{throw Error(m)}
export function reserveBackground(db,s,{originTurnId,toolCallId,scope,model,label,source=null,kind='image',referenceDigest='',promptDigest='',referenceVersion='',at=Date.now()}){
  const direct=kind==='research'||kind==='team'
  if(!db.sessions.includes(s)||!scope||!db.profile||!s.id||!['image','terminal','research','team'].includes(kind)||!originTurnId||!Number.isSafeInteger(toolCallId)||!model||(direct?source!=='user':!['model',null].includes(source)))fail('任务范围不可用')
  const all=groups(db),live=(q)=>rows(q).filter(r=>r.phase==='running')
  if(kind==='team'&&all.some(q=>live(q).some(r=>r.kind==='team')))fail('已有后台分工正在运行，请等待完成或停止后再试')
  if(kind==='research'){
    const active=all.flatMap(live).filter(r=>r.kind==='research')
    if(active.length>=3||active.some(r=>r.sessionId===s.id&&r.promptDigest===promptDigest))fail('相同检索正在运行或已达到 3 个并发检索上限')
  }
  if(rows(s).some(r=>r.originTurnId===originTurnId&&(r.toolCallId===toolCallId||(kind==='image'&&r.kind!=='terminal')))||live(s).length>=3||all.reduce((a,q)=>a+live(q).length,0)>=6)fail('本轮已提交或后台任务已满，未再次提交')
  if(rows(s).length>=cap){
    const drop=rows(s).findIndex(r=>terminal.has(r.phase)&&(!r.eventState||['delivered','failed','unknown','cancelled'].includes(r.eventState))&&!r.unread&&!r.artifactVersion)
    if(drop<0)fail('后台记录已达上限，请先整理历史会话')
    s.backgroundRuns.splice(drop,1)
  }
  const row={kind,id:id(),runId:id(),originTurnId,toolCallId,sessionId:s.id,scope,profile:db.profile,projectId:s.projectId||'',root:s.root||'',model,label,source,startedAt:at,phase:'running',submitted:false,referenceDigest,referenceVersion,promptDigest}
  ;(s.backgroundRuns??=[]).push(row);return row
}
// Short foreground PowerShell and snapshot verification keep their original
// executor. Until a real process enters background wait this view is transient:
// fast commands consume no durable background quota and evict no history.
const shortViews=new WeakMap()
export const liveShortTerminal=(s,row)=>shortViews.get(s)?.has(row)===true
export function observeShortTerminal(db,s,metadata){
  const row={...metadata,kind:'terminal',id:id(),runId:id(),profile:db.profile,sessionId:s.id,projectId:s.projectId||'',root:s.root||'',phase:'running',submitted:true,source:null,startedAt:Date.now()}
  let views=shortViews.get(s);if(!views)shortViews.set(s,views=new Set());views.add(row)
  return {row,retain(){
    if(!views.has(row))return true
    try{
      const reserved=reserveBackground(db,s,{...metadata,kind:'terminal'})
      s.backgroundRuns[s.backgroundRuns.indexOf(reserved)]=row
      views.delete(row);return true
    }catch{return false} // journal of the original approved tool is still authoritative
  },close(){views.delete(row)}}
}
export function transferBackground(row,at=Date.now()){
  if(row.phase!=='running'||row.source||!row.submitted||row.suggestionClosed||!row.suggestedAt||at>row.suggestedAt+120000)return false
  row.source='system_suggestion';row.suggestionClosed=true;return true
}
export function finishBackground(row,phase,detail,{version='',unread=false,at=Date.now()}={}){
  if(!terminal.has(phase)||row.phase!=='running')return false
  row.phase=phase;row.detail=detail;row.finishedAt=at;row.unread=!!(row.source&&unread);row.suggestionClosed=true
  if(version)row.artifactVersion=version
  if(row.kind!=='research'&&row.kind!=='team'&&row.source&&(phase==='completed'||row.kind==='terminal'&&phase==='failed'&&Number.isInteger(row.exitCode))){row.eventId=id();row.eventState='pending'}
  return true
}
export function summaryReady(db,s,ownsWriter){
  if(!db.key||!db.sessions.includes(s)||s.archived||s.retractJournal||s.recovery?.length||db.projects?.some(p=>p.id===s.projectId&&p.archived)||ownsWriter)return null
  return rows(s).filter(r=>r.eventState==='pending'&&(r.phase==='completed'||r.kind==='terminal'&&r.phase==='failed'&&Number.isInteger(r.exitCode))&&['model','system_suggestion'].includes(r.source)&&r.profile===db.profile&&r.sessionId===s.id&&r.projectId===(s.projectId||'')&&r.root===(s.root||'')&&s.messages.some(m=>m.role==='assistant'&&m.turnId===r.originTurnId&&(m.runState==='succeeded'||(r.manualSummary===true&&m.runState!=='running')))).sort((a,b)=>a.finishedAt-b.finishedAt||a.eventId.localeCompare(b.eventId))[0]||null
}
export function recoverBackground(db){
  let changed=false
  for(const s of groups(db))for(const r of rows(s)){
    if(r.kind==='team'&&r.phase==='running'){
      const answer=s.messages?.find(m=>m.role==='assistant'&&m.backgroundTeamId===r.id&&m.turnId===r.originTurnId)
      for(const member of answer?.team||[]){
        if(member.status==='待保存')member.status='未保存'
        else if(['等待中','分析中'].includes(member.status))member.status='已停止'
      }
      finishBackground(r,r.submitted?'unknown':'cancelled',r.submitted?'客户端退出，分工结果待确认，可能已产生用量，不会重试。':'未提交分工。')
      changed=true
      continue
    }
    if(r.kind==='research'&&r.phase==='running'){
      finishBackground(r,'cancelled','客户端已退出，检索已中断，不会自动重试。')
      changed=true
      continue
    }
    if(r.phase==='running'){finishBackground(r,r.submitted?'unknown':'cancelled',r.kind==='terminal'?(r.submitted?'客户端在终端结算前退出；请核对命令副作用，不会再次执行。':'命令未启动，已取消。'):r.submitted?'请求已提交，结果待确认；可能已计费，不会重试。':'未提交，已取消。');changed=true}
    if(r.eventState==='dispatching'){
      const proof=s.messages.some(m=>m.role==='assistant'&&m.backgroundEventId===r.eventId&&m.turnId===r.summaryTurnId&&m.runState==='succeeded')
      r.eventState=proof?'delivered':'unknown'
      if(!proof){
        s.messages=s.messages.filter(m=>!(m.role==='assistant'&&m.backgroundEventId===r.eventId&&m.turnId===r.summaryTurnId))
        if(s.recovery?.includes(r.summaryTurnId))s.recovery=s.recovery.filter(id=>id!==r.summaryTurnId)
      }
      changed=true
    }
  }
  return changed
}
export function publicBackground(db){
  const backgroundTasks=[],backgroundSuggestions=[],studioTaskReceipts=[],terminalTaskReceipts=[]
  if(db.key)for(const s of db.sessions)for(const r of [...rows(s),...(shortViews.get(s)||[])]){
    if(!r||r.profile!==db.profile||r.sessionId!==s.id||s.archived||db.projects?.some(p=>p.id===s.projectId&&p.archived))continue
    const {id,sessionId,originTurnId,toolCallId,label,startedAt}=r,base={kind:r.kind==='team'?'team':r.kind==='research'?'research':r.kind==='terminal'?'terminal':'image',id,sessionId,originTurnId,toolCallId,label,startedAt}
    const {phase,source,finishedAt,eventState,unread,detail,submitted}=r
    const safeSource=movingTasks.has(r)?null:source
    const current=publishingImages.has(r)?{...base,source:safeSource,phase:'running',submitted:!!submitted,unread:false}:{...base,phase,source:safeSource,finishedAt,eventState:publishingSummaries.has(r)?'dispatching':eventState,unread,submitted:!!submitted,detail:db.active===s.id?detail:undefined}
    const waits=r.kind==='terminal'&&!safeSource&&originExists(s,r)&&r.waitMode==='background'
    if(r.kind==='terminal'&&(r.projectId!==(s.projectId||'')||r.root!==(s.root||'')))continue
    if(waits)current.waitMode='background'
    if(r.kind==='terminal'&&!safeSource&&r.phase==='running'&&waitingControls.has(r)&&!publishingImages.has(r)&&db.active===s.id)current.canSetWait=true
    if(r.kind!=='research'&&r.kind!=='team'&&s.id===db.active&&originExists(s,r)){
      if(r.kind==='terminal')terminalTaskReceipts.push({...current,taskId:id,runId:r.runId,exitCode:publishingImages.has(r)?null:r.exitCode??null,truncated:!!r.truncated,output:typeof r.output==='string'?r.output.slice(-16000):''})
      else studioTaskReceipts.push(current)
    }
    if(safeSource||waits)backgroundTasks.push(current)
    if(!safeSource&&r.suggestedAt&&!r.suggestionClosed&&r.phase==='running'&&s.id===db.active)backgroundSuggestions.push(base)
  }
  return {backgroundTasks,backgroundSuggestions,studioTaskReceipts,terminalTaskReceipts}
}
// This is a bounded, read-only projection of main's own journal. The payload
// deliberately omits prompts, models, credentials, project paths, pixel data,
// provider bodies and free-form errors. Native history still contains the
// original receipt, so current status must take precedence over it.
function originExists(s,r){
  return s.messages?.some(a=>a.role==='assistant'&&a.turnId===r.originTurnId&&a.tools?.some(t=>t.callId===r.toolCallId&&t.name===(r.kind==='terminal'?'run_terminal':'manbo_image')&&t.decision==='allowed'))
}
export function studioContext(db,s,at=Date.now()){
  if(!db.key||!db.sessions.includes(s)||s.archived||s.retractJournal||db.projects?.some(p=>p.id===s.projectId&&p.archived))return []
  const recent=rows(s).filter(r=>r.kind!=='team'&&r.kind!=='research'&&r.kind!=='terminal'&&r.profile===db.profile&&r.sessionId===s.id&&r.projectId===(s.projectId||'')&&r.root===(s.root||'')&&originExists(s,r)).slice(-16)
  return recent.map(r=>{
    const committing=publishingImages.has(r),phase=committing?'running':r.phase
    const artifactSaved=phase==='completed'&&!!s.studioImages?.some(v=>v.versionId===r.artifactVersion&&v.turnId===r.originTurnId&&v.callId===r.toolCallId)
    return {originTurnId:r.originTurnId,taskId:r.id,phase:!artifactSaved&&phase==='completed'?'unknown':phase,submitted:!!r.submitted,artifactSaved,execution:r.source&&!movingTasks.has(r)?'background':'foreground',elapsedSeconds:Math.max(0,Math.floor(((phase==='running'?at:r.finishedAt||at)-r.startedAt)/1000)),...(r.reasonCode?{reasonCode:r.reasonCode}:{})}
  })
}
// Device refresh is a continuation of the exact previously validated grant,
// not a login/revocation bypass and not an account-wide reusable grant.
// Caller obtains next only from the existing refresh exchange under prior
// refresh secret; this module records no keys or tokens.
export function planStudioCredentialRotation(db,prior,next,scopeOf,liveAllowed){
  if(!prior||db.key!==prior.key||db.account!==prior.account||db.profile!==prior.profile||
    !prior.account||!next?.account||prior.account.id!==next.account.id||db.profile!=='user-'+prior.account.id||
    typeof prior.key!=='string'||!prior.key.startsWith('mba_')||typeof next.key!=='string'||!next.key.startsWith('mba_')||
    typeof scopeOf!=='function'||typeof liveAllowed!=='function')throw Error('设备授权刷新归属不匹配')
  const candidates=[]
  if(db.key!==next.key)for(const s of db.sessions){
    const before=scopeOf(s)
    if(!before)continue
    for(const r of rows(s)){
      if(r.kind==='team'||r.kind==='research'||(!r.source&&r.kind!=='terminal')||r.profile!==db.profile||r.sessionId!==s.id||r.projectId!==(s.projectId||'')||r.root!==(s.root||'')||r.scope!==before||!originExists(s,r))continue
      const active=r.phase==='running'&&r.submitted&&liveAllowed(r)
      const stored=(r.kind==='terminal'?['completed','failed'].includes(r.phase)&&Number.isInteger(r.exitCode):r.phase==='completed')&&['pending','failed','dispatching'].includes(r.eventState)&&(r.kind==='terminal'||!!s.studioImages?.some(v=>v.turnId===r.originTurnId&&v.callId===r.toolCallId&&v.versionId===r.artifactVersion))
      if(active||stored)candidates.push({s,r,before})
    }
  }
  // This callback runs synchronously immediately after installing next in db.
  // No network sends are made here; original in-flight transport stays owned
  // by its original captured key. No fresh login or arbitrary db change can
  // reuse this one-shot migration.
  let used=false
  return ()=>{
    if(used||db.key!==next.key||db.account!==next.account||db.profile!==prior.profile)throw Error('设备授权刷新未安全结算')
    used=true
    for(const {s,r,before} of candidates)if(db.sessions.includes(s)&&rows(s).includes(r)&&r.scope===before&&originExists(s,r)){
      const after=scopeOf(s)
      // Key is the only permitted change. The caller computes both via
      // full physical owner/project/session validation; compare every other
      // tuple field as a defense against stale workspace rebinding.
      let x,y
      try{x=JSON.parse(before);y=JSON.parse(after)}catch{continue}
      if(!Array.isArray(x)||!Array.isArray(y)||x.length!==6||y.length!==6||x.some((v,i)=>i!==2&&v!==y[i]))continue
      r.scope=after
    }
  }
}

export function studioReservations(db,s,exclude){
  const all=groups(db),reserved=(q)=>rows(q).filter(r=>r.kind!=='team'&&r.kind!=='research'&&r.kind!=='terminal'&&r!==exclude&&r.phase==='running').length
  return {session:reserved(s),global:all.reduce((sum,q)=>sum+reserved(q),0)}
}

// A closed set of host facts. Never project commands, stdout, error text,
// model-supplied fields or workspace paths into automatic SDK continuations.
export function terminalContext(db,s){
  if(!db.key||!db.sessions.includes(s)||s.archived||s.retractJournal||db.projects?.some(p=>p.id===s.projectId&&p.archived))return []
  return rows(s).filter(r=>r.kind==='terminal'&&r.source&&r.profile===db.profile&&r.sessionId===s.id&&r.projectId===(s.projectId||'')&&r.root===(s.root||'')&&originExists(s,r)).slice(-12).map(r=>({taskId:r.id,originTurnId:r.originTurnId,phase:publishingImages.has(r)?'running':r.phase,exitCode:publishingImages.has(r)?null:r.exitCode??null,truncated:!!r.truncated}))
}
