// Presentation only. A committed model reply is independent of its tool receipts.
// Never infer execution from model prose, stdout or tool arguments.
export function receiptForTool(receipts,tool,originTurnId){
  const kind=tool.name==='run_terminal'?'terminal':tool.name==='manbo_image'?'image':null
  if(!kind||!originTurnId||tool.callId==null)return undefined
  return receipts.find(r=>(r.kind||'image')===kind&&r.originTurnId===originTurnId&&r.toolCallId===tool.callId&&(!tool.backgroundTaskId||r.id===tool.backgroundTaskId))
}

export function toolStatus(t,change){
  if(t.hostIssue==='fullLocalForbidden'&&(!change||change.state==='rejected'))return '未执行 · 完整访问策略禁止'
  return ({undone:'已撤销',undo_unknown:'撤销结果未知',partial:'部分结果未知',unknown:'结果未知',rolled_back:'已回滚',conflict:'未执行 · 冲突',rejected:'未执行 · 已拒绝',interrupted:'未执行 · 中断'}[change?.state]||t.status||({completed:'已完成',requested:'准备中',awaiting_approval:'待审批',executing:'执行中',cancelled:'已停止',failed:'失败',unknown:'结果未知',not_executed:'未执行'}[t.phase])||'状态未记录')
}
export function toolRunning(t,status){
  if(!t.live&&/^(已撤销|已回滚|部分结果未知|撤销结果未知|结果未知|未执行|失败)/.test(status))return false
  return !!t.live||['requested','executing','awaiting_approval'].includes(t.phase)||/进行中|运行中|执行中|待审批|正在应用|正在回滚|申请中|准备中/.test(status)
}
export function criticalKind(t,status){
  if(status==='已撤销')return ''
  if(t.phase==='unknown'||/未知|未记录|请核对/.test(status))return '结果未知'
  if(t.decision==='denied'&&t.phase==='not_executed')return '已拒绝'
  if(status==='未执行 · 已拒绝'||t.phase==='not_executed'&&/拒绝/.test(status))return '已拒绝'
  if(status==='已回滚')return '已回滚'
  if(t.name==='git_diff'&&t.phase==='failed'&&t.hostIssue==='gitNoRepository')return '无 Git 仓库'
  if(/冲突/.test(status))return '冲突'
  if(/超时/.test(status))return '超时'
  if(t.phase==='cancelled'||/中断|停止|终止/.test(status))return '中断'
  if(t.phase==='failed'||/失败|未成功|未启动/.test(status))return '失败'
  if(t.phase==='not_executed'||/未执行|拒绝|未获审批/.test(status))return '未执行'
  if(/回滚/.test(status)&&!toolRunning(t,status))return '已回滚'
  return ''
}

export function operationState(t,m,changes=[],receipts=[],working=false){
  const receipt=receiptForTool(receipts,t,m.turnId)
  // The exact approval remains in the audit. A matching host receipt owns
  // the live status and bounded terminal log, not the stale SDK tool result.
  let row=receipt?{...t,durationMs:undefined,...(receipt.kind==='terminal'?{output:undefined}:{}),live:false,phase:receipt.phase,status:({running:'执行中',completed:'已完成',failed:'失败',unknown:'结果未知',cancelled:'已停止'})[receipt.phase]||'结果未知'}:t
  const change=t.changeId&&changes.find(c=>c.id===t.changeId)
  let status=toolStatus(row,change)
  if(!working&&!receipt&&toolRunning(row,status)&&m.runState!=='running'){
    row={...row,phase:'unknown',status:'结果未知',live:false};status=row.status
  }
  if(t.backgroundTaskId&&!receipt&&!working&&t.phase==='completed'){
    row={...t,phase:'unknown',status:'结果未知',live:false};status=row.status
  }
  return {t:row,status,receipt,critical:criticalKind(row,status),running:receipt?receipt.phase==='running':toolRunning(row,status)}
}

export const taskLabels=Object.freeze({
  succeeded:'已完成',verifiedEdit:'修改已写入 · 验证命令通过',failed:'失败',interrupted:'已中断',stopped:'已停止',
  denied:'已拒绝',unconfirmed:'结果待核对',skipped:'未执行',mixed:'部分操作未完成',
  toolFailed:'操作失败',background:'后台进行中',rolledBack:'已回滚'
})

const issueCodes=Object.freeze({'已拒绝':'denied','未执行':'skipped','冲突':'skipped','中断':'stopped','已回滚':'rolledBack'})

const writes=new Set(['write_file','edit_file','apply_patch'])
const localContext=new Set(['list_files','read_file','read_document','search_files','project_instructions'])
const norm=value=>typeof value==='string'?value.replaceAll('\\','/').replace(/^\.\//,'').toLowerCase():''
const escapeRE=value=>value.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&')
const askedFor=(text,literal)=>new RegExp('(?:^|[^\\w./-])'+escapeRE(literal)+'(?=$|[^\\w./-]|\\.(?:\\s|$))','i').test(text)
function changePaths(t,changes){
  const c=t.changeId&&changes.find(row=>row.id===t.changeId)
  return c?.state==='applied'&&c.kind!=='undo'&&c.files?.length&&c.files.every(f=>f.state==='applied'&&typeof f.path==='string')?c.files.map(f=>norm(f.path)):null
}
// This is a descriptive status, never authority to execute. Require the
// originating plain-text user turn, named target(s), a committed edit and a
// matching check completed after the last edit. Only a positive host no-repo
// diagnostic qualifies; don't accept model prose, stdout or generic failures.
function verifiedEdits(rows,m,changes,request){
  if(request?.role!=='user'||!m.turnId||request.turnId!==m.turnId||typeof request.text!=='string'||request.text.length>32000||
     request.replyRef||request.references?.length||request.attachments?.length||request.documents?.length||m.team?.length||m.scheduledTaskId||m.backgroundEventId)return false
  const text=norm(request.text)
  if(!/(只改|修复|修改|改写|更新|编辑|新增|创建|写入|新建|实现|\b(?:fix|edit|change|update|create|implement|rewrite)\b)/i.test(text)||
     /(?:\bgit\b|git_diff|\bdiffs?\b|\bpatch(?:es)?\b|差异|对比|比对|补丁|版本控制|暂存|工作树|变更清单|改动清单|更改清单|比较改动|审查改动|revision control|working tree|staged changes|show (?:the )?changes)/i.test(text))return false
  let lastWrite=-1,firstWrite=-1
  for(const [i,row] of rows.entries())if(writes.has(row.t.name)){
    if(row.critical||row.running||row.status!=='已完成')return false
    const paths=changePaths(row.t,changes)
    if(!paths||!paths.every(p=>p&&p.length<=512&&askedFor(text,p)))return false
    if(firstWrite<0)firstWrite=i
    lastWrite=i
  }
  if(lastWrite<0)return false
  const checks=new Set()
  const checkedCommand=row=>{
    const t=row.t,cmd=t.args?.command
    if(t.name!=='run_terminal'||t.backgroundTaskId||row.receipt||t.args?.cwd&&t.args.cwd!=='.'||
       typeof cmd!=='string'||cmd.length>240||!/^[a-zA-Z0-9_./\\-]+(?: +[a-zA-Z0-9_./\\-]+)+$/.test(cmd))return ''
    const name=norm(cmd)
    // Reject partial command matches (extra arguments / shell operators) and
    // negated checks. This is scoped display evidence, not an argv parser.
    const match=new RegExp('(?:运行|执行|跑一下|验证命令[为是：:]?|(?:\\brun|\\bexecute)\\s+)\\s*[\x60“"]?'+escapeRE(name)+'[\x60”"]?\\s*(?=$|[，。！？、,!?\\n]|\\.(?:\\s|$))','i').exec(text)
    return match&&!/(?:不(?:要|再|用|必|应)?|勿|禁止|don't|do not|never|without)\s*$/i.test(text.slice(0,match.index))?name:''
  }
  for(let i=lastWrite+1;i<rows.length;i++){
    const row=rows[i]
    if(!row.critical&&!row.running&&row.t.phase==='completed'&&row.status==='已完成'){
      const cmd=checkedCommand(row);if(cmd)checks.add(cmd)
    }
  }
  if(!checks.size)return false
  return rows.every((row,i)=>{
    if(row.running)return false
    if(!row.critical)return true
    if(row.critical==='无 Git 仓库')return true
    // A nonzero pre-edit check can be superseded only by the very same
    // requested check on the final edit. Both receipts stay in the transcript.
    return i<firstWrite&&row.critical==='失败'&&row.t.phase==='completed'&&row.status==='未成功'&&checks.has(checkedCommand(row))
  })
}

function deniedWriteOnly(rows,changes){
  const targets=new Set()
  let denied=false
  for(const {t,critical} of rows){
    if(critical!=='已拒绝')continue
    if(!writes.has(t.name))return false
    denied=true
    const c=t.changeId&&changes.find(r=>r.id===t.changeId)
    for(const f of c?.files||[])if(typeof f?.path==='string')targets.add(norm(f.path))
    if(typeof t.args?.path==='string')targets.add(norm(t.args.path))
    for(const f of Array.isArray(t.args?.edits)?t.args.edits:[])if(typeof f?.path==='string')targets.add(norm(f.path))
  }
  return denied&&rows.every(({t,critical,running,status})=>{
    if(critical==='已拒绝')return true
    if(critical||running||status==='已撤销'||t.phase!=='completed'||!localContext.has(t.name))return false
    const p=norm(t.args?.path)
    if(t.name==='project_instructions')return t.args?.source==='task-admission'||p==='.'||targets.has(p)
    if(t.name==='read_file'||t.name==='read_document')return targets.has(p)
    // Listing a target's directory is preparatory, unlike a separate write,
    // terminal command or read of another file.
    if(t.name==='list_files')return p==='.'||!p||[...targets].some(f=>f.startsWith(p+'/'))
    return t.args?.mode==='name'&&targets.has(norm(t.args?.query))
  })
}

export function taskOutcome(m,changes=[],receipts=[],request){
  const run=m.scheduleOutcome||m.runState
  if(run!=='succeeded')return run
  const detached=m.researchTaskId||m.backgroundTeamId
  if(detached){
    const kind=m.researchTaskId?'research':'team'
    const row=receipts.find(r=>r.id===detached&&r.kind===kind&&r.originTurnId===m.turnId)
    if(row?.phase!=='completed')return ({running:'background',cancelled:'stopped',failed:'toolFailed'})[row?.phase]||'unconfirmed'
  }
  const issues=new Set(),rows=[]
  let done=false,pending=false
  for(const t of Array.isArray(m.tools)?m.tools:[]){
    if(!t)return 'unconfirmed'
    const row=operationState(t,m,changes,receipts)
    const {critical,running,status,receipt}=row
    rows.push(row)
    if(critical==='结果未知'||(!receipt&&running))return 'unconfirmed'
    if(critical){
      issues.add(issueCodes[critical]||'toolFailed')
    }else if(running)pending=true
    else if(status!=='已撤销')done=true
  }
  for(const member of Array.isArray(m.team)?m.team:[]){
    if(!member)return 'unconfirmed'
    if(member.status==='已完成')done=true
    else if(['失败','预算已达','未保存'].includes(member.status))issues.add('toolFailed')
    else if(member.status==='已停止')issues.add('stopped')
  }
  if(issues.size){
    if(!pending&&!m.team?.length&&!detached){
      if(issues.size===1&&issues.has('denied')&&deniedWriteOnly(rows,changes))return 'denied'
      if(issues.size===1&&issues.has('toolFailed')&&verifiedEdits(rows,m,changes,request))return 'verifiedEdit'
    }
    return done||pending||issues.size>1?'mixed':issues.values().next().value
  }
  return pending?'background':'succeeded'
}
