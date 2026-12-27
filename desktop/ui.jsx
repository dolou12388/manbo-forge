import {SnapshotComposer} from './snapshot-dialog.jsx'
import {ScanLine} from 'lucide-react'
import {FORGE_NAME,Mark,Brand,ForgeLoginArt} from './forge-brand.jsx'
import {HistoryImages,ImageDraft,ImageLightbox,ImagePicker,useImageComposer} from './image-composer.jsx'
import {imageSendIssue} from './image-input.mjs'
import {AttachmentNotice,DocumentDraft,DocumentPicker,DocumentPreview,HistoryDocuments,useDocumentComposer} from './document-composer.jsx'
import {documentSendIssue,isImageFile,planAttachments} from './document-input.mjs'
import {useAttachmentDrop} from './attachment-drop.jsx'
import {useReferenceDraft,usePromptPicker,PromptPicker,ReferenceDraftChips,HistoryReferences} from './composer-reference-picker.jsx'
import {directCommand,referenceSendIssue} from './prompt-references.mjs'
import {editMode} from './message-edit.mjs'
import {useReplyDraft,replySendIssue,ReplyDraft,HistoryReply,MessageActions,RetractionDialog,MessageEditor,PendingMessageEdit} from './reply-ui.jsx'
import {sourceCitations} from './research-citations.mjs'
import {SourceList,turnSources} from './research-sources.jsx'
import {BrowserDock} from './interaction-panel.jsx'
import {ArtifactDock,StudioImageCard} from './artifact-ui.jsx'
import {teamIssue,eligibleAgents} from './agent-roster.jsx'
import {teamMode,selectTeamMode,teamConfigured} from './team-draft.mjs'
import {Library,PermanentDeleteDialog} from './library.jsx'
import {sessionDeletionPlan,pruneSessionMap} from './session-delete-ui.mjs'
import {BackgroundSuggestion,BackgroundCard,BackgroundShelf,BackgroundManagerRow,backgroundRows,activeBackground,studioReceiptRows,receiptForTool} from './background-view.jsx'
import {TaskCenter,TaskLinks,TeamProgress} from './tasks.jsx'
import {SettingsPage,freshTeam} from './settings.jsx'
import {TaskProgressNotices} from './task-notices.jsx'
import {ContextMeter} from './context-ui.jsx'
import {MemoryRefs} from './project-memory.jsx'
import {UsageHeatmap} from './usage-heatmap.jsx'
import {engines} from './search-engines.mjs'
import {AccountMenu,RailResize} from './account-menu.jsx'
import {Settings,Users,Pin,Monitor,Globe2,GitBranch,PanelRight} from 'lucide-react'
import {McpPanel} from './mcp-panel.jsx'
import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {Plus,MessageSquare,FolderOpen,ExternalLink,ArrowUp,Square,ChevronDown,Check,Terminal,FilePenLine,Paperclip,
  X,ShieldCheck,RefreshCw,LogOut,KeyRound,Eye,EyeOff,ArrowRight,PanelLeft,Search,BookOpen,CodeXml,Files,Folder,ChevronRight,LoaderCircle,MoreHorizontal,FolderPlus,Archive,ArchiveRestore,Pencil,MessagesSquare,ShieldAlert,CheckCircle2,AlertCircle,Clock3,Puzzle,RotateCcw,Trash2} from 'lucide-react'

const api=window.manbo
function Login({run,local,device,warning}){
  const [key,set]=useState(''),[show,reveal]=useState(false),[loading,wait]=useState(false)
  const [manual,mode]=useState(false)
  async function login(value){wait(true);await run('login',value);wait(false)}
  return <div className="login"><aside><ForgeLoginArt/><Brand/></aside><section>
    <form onSubmit={e=>{e.preventDefault();if(manual&&key.trim()&&!loading)login(key)}}>
      <h1>{device?'在浏览器中确认':'登录 '+FORGE_NAME}</h1>
      {warning&&<p className="error">{warning}</p>}
      {device?<><p>在 manbo.cloud 输入设备代码，仅限本人使用，10 分钟内有效。</p>
        <div className="paircode">{device.code}</div>
        <button type="button" className="primary" onClick={()=>run('reopen')}>重新打开浏览器<ArrowRight/></button>
        <button type="button" className="local" onClick={()=>run('cancelLogin')}>取消授权</button>
        <small><LoaderCircle className="spin"/>等待授权</small></>:!manual?<><p>连接 ManboAPI，使用你的模型与额度</p>
        <button type="button" id="browser" className="primary" disabled={loading} onClick={async()=>{wait(true);await run('browser');wait(false)}}>{loading?'正在连接…':'使用 ManboAPI 账号登录'}<ArrowRight/></button>
        <button type="button" className="local" disabled={loading} id="manual" onClick={()=>mode(true)}><KeyRound/>使用 API Key</button>
        <small><ShieldCheck/>在系统浏览器中完成账号授权</small></>:<>
      <label htmlFor="key">API Key</label>
      <div className="key"><KeyRound/><input id="key" type={show?'text':'password'} autoComplete="off" placeholder="sk-…" value={key} onChange={e=>set(e.target.value)} />
        <button type="button" title={show?'隐藏':'显示'} onClick={()=>reveal(!show)}>{show?<EyeOff/>:<Eye/>}</button></div>
      <button className="primary" disabled={!key.trim()||loading}>{loading?'正在验证…':'登录'}<ArrowRight/></button>
      {local&&<button className="local envlogin" type="button" disabled={loading} onClick={()=>login(null)}>使用本机环境变量中的 ManboAPI 密钥</button>}
      <button type="button" className="back" disabled={loading} onClick={()=>mode(false)}>返回账号登录</button>
      <small><ShieldCheck/>密钥由 Windows 加密保存在本机</small>
      </>}
    </form>
  </section></div>
}
function Models({state,s,run,open,onToggle,onClose}){
  const [q,set]=useState('')
  return <div className="models" data-composer-menu="model">
    <button id="model" aria-expanded={open} disabled={!!state.busy} onClick={()=>{onToggle();set('')}}><span className="dot"/><span className="model-label">{s.model||'暂无可用模型'}</span><ChevronDown className="tiny"/></button>
    {open&&<div className="menu"><div><Search/><input autoFocus placeholder="搜索模型" value={q} onChange={e=>set(e.target.value)}/><button title="刷新模型" disabled={!!state.tasks.length} onClick={()=>run('refresh')}><RefreshCw/></button></div>
      <section>{state.models.filter(m=>m.toLowerCase().includes(q.toLowerCase())).map(m=><button key={m} onClick={()=>{run('model',m);onClose()}}>{m}{s.model===m&&<Check/>}</button>)}</section>
    </div>}
  </div>
}
function Approval({a,run,permission,later,inline=false,origin}){
  const image=a.kind==='image_studio',file=a.kind==='file',interactive=a.kind==='browser'||a.kind==='computer'
  return <div className={inline?"browser-review":"shade"}><article role={inline?"region":"dialog"} aria-label={inline?"浏览器审批":undefined} aria-modal={inline?undefined:true}>
    <h2>{image?<Paperclip/>:file?<FilePenLine/>:a.kind==='browser'?<Globe2/>:a.kind==='computer'?<Monitor/>:<Terminal/>}{image?(a.title==='编辑图片'?'批准编辑图片？':'批准生成图片？'):file?(a.transaction?.undo?'批准撤销文件变更？':a.delete?'批准删除文件？':a.create?'批准创建文件？':'批准修改文件？'):a.kind==='research'?'允许联网查询？':a.kind==='mcp'?'批准 MCP 调用？':a.kind==='browser'?'允许本次浏览器操作？':a.kind==='computer'?'允许本次窗口操作？':'批准执行命令？'}</h2>
    {(image||a.kind==='shell')&&origin&&<p className="bg-approval-origin">{origin}</p>}
    {a.policyReason&&<p className="approval-policy"><ShieldAlert/>{a.policyReason}</p>}
    {!a.scheduled&&a.permissionMode!==permission?.mode&&<p className="transaction-note">权限已切换；本次待审批操作仍需明确确认。</p>}
{a.transaction&&<p className="transaction-note">第 {a.transaction.index} / {a.transaction.total} 个文件 · 全部批准且内容未变化后才执行；任一拒绝则不写入。</p>}
    {!image&&!interactive&&<div className="path">{a.root}</div>}
    <b>{a.title}</b>
    <pre>{String(a.detail||'').split('\n').map((line,i)=><div key={i} className={file&&line.startsWith('+')?'plus':file&&line.startsWith('-')?'minus':''}>{line||' '}</div>)}</pre>
    {interactive&&<div className="shell-risk"><small>{a.readOrigin?'授权范围':'仅此操作有效'}</small><p>{a.risk||'读取的内容可能发送给当前模型。未批准的操作不会执行。'}</p></div>}
    {image&&<div className="shell-risk"><small>发送至 {a.cwd||'ManboAPI'}</small><p>{a.risk||'提交后可能计费。'}</p></div>}
    {!image&&!file&&!interactive&&<div className="shell-risk"><small>{a.kind==='research'?'请求地址':a.kind==='mcp'?'服务目标':'工作目录'}：{a.cwd||a.root} · 超时：{a.timeoutSeconds||60} 秒</small><p>{a.risk||'命令以当前 Windows 用户身份执行，可访问工作空间外的文件和网络。'}</p></div>}
    <footer>{inline||a.scheduled?null:permission?.mode==='full'?<button id="approval-default" onClick={()=>run('permission','default')}>切回默认权限</button>:permission?.available&&<button id="approval-full" onClick={()=>run('permission','full')}>开启完整访问</button>}{later&&<button id="later" onClick={later}>稍后处理</button>}<button id="stop-task" onClick={()=>run('stopTask',{id:a.sessionId,runId:a.runId})}>停止整个任务</button><button id="deny" autoFocus={!inline} onClick={()=>run('approve',{id:a.id,allow:false})}>拒绝</button>
      {a.readOrigin&&<button id="allow-site-read" onClick={()=>run('approve',{id:a.id,allow:true,siteRead:true})}>本次任务允许读取此网站</button>}
      <button id="allow" className="primary"  onClick={()=>run('approve',{id:a.id,allow:true})}>仅允许本次</button></footer>
  </article></div>
}
const interactionLabels={browser_open:'打开网页',browser_read:'读取网页',browser_follow:'访问链接',browser_screenshot:'截取网页画面',browser_click_at:'按坐标点击网页',browser_request_takeover:'请求手动接管',browser_click:'点击网页控件',browser_type:'向网页输入',browser_select:'选择网页选项',browser_scroll:'滚动网页',browser_key:'网页按键',browser_back:'网页后退',browser_forward:'网页前进',browser_reload:'刷新网页',browser_tab:'管理浏览器标签页',browser_tabs:'列出浏览器标签页',browser_new_tab:'新建浏览器标签页',browser_switch_tab:'切换浏览器标签页',browser_close_tab:'关闭浏览器标签页',computer_observe:'读取窗口控件',computer_click:'点击窗口控件',computer_type:'向窗口输入',computer_scroll:'滚动窗口'}
const labels={...interactionLabels,github_lookup:'GitHub 检索',web_search:'网页搜索',delegate_tasks:'分配子任务',delegate_graph:'依赖调度',list_mcp_tools:'MCP 目录',call_mcp_tool:'MCP 调用',list_files:'列出目录',read_file:'读取',search_files:'搜索',write_file:'写入',edit_file:'精准编辑',apply_patch:'多文件补丁',git_diff:'Git Diff',run_terminal:'终端',list_skills:'列出技能',load_skill:'加载技能',read_skill_resource:'读取技能资源',project_instructions:'项目指令'}
function Wallet({state,run,close}){
  const [pending,wait]=useState(false),[failed,fail]=useState(false)
  const {account,bill}=state
  const wrongScope=!!bill?.usage&&bill.usage.scope!==(account?'account':'key')
  async function refresh(){wait(true);fail(!await run('billing'));wait(false)}
  useEffect(()=>{refresh()},[])
  return <div className="shade"><article className="wallet" role="dialog" aria-modal="true">
    <h2>{account||'API Key'}<button title="刷新账单" disabled={pending} onClick={refresh}><RefreshCw className={pending?'spin':''}/></button>
      <button title="关闭" onClick={close}><X/></button></h2>
    {failed||wrongScope?<><p className="error">{wrongScope?'账单与当前登录方式不一致，请刷新。':'账单暂不可用，请刷新重试。'}</p><UsageHeatmap account={account} unavailable/></>:!bill?<UsageHeatmap account={account} loading/>:<>
      <section><div>{account?'账户余额':'密钥剩余额度'}<b>{bill.balance}</b></div><div>{account?'账户累计用量':'密钥累计用量'}<b>{bill.used}</b></div></section>
      <UsageHeatmap bill={bill} account={account}/>
      <strong>{account?'账户近期消费':'此密钥近期消费'}</strong>
      <div className="ledger">{!bill.items.length?<p>暂无消费记录</p>:<table><thead><tr><th>时间</th><th>模型</th><th>输入 / 输出 Token</th><th>消费</th></tr></thead>
      <tbody>{bill.items.map((row,i)=><tr key={i}><td>{Number.isFinite(row.time)&&row.time>0?new Date(row.time).toLocaleString('zh-CN',{hour12:false}):'—'}</td><td>{row.model}</td><td>{row.input??'—'} / {row.output??'—'}</td><td>{row.price}</td></tr>)}</tbody></table>}</div></>}
    {state.legacyAvailable&&<button type="button" onClick={()=>run('importLegacy')}>导入旧版 API Key 会话</button>}
    <footer><small>{account?'授权自动刷新 · 退出将撤销此设备授权':'API Key 仅显示密钥用量'}</small>
    <button disabled={pending} onClick={()=>run('logout')}><LogOut/>{account?'退出登录':'退出并切换登录方式'}</button></footer>
  </article></div>
}
function toolStatus(t,change){
  return ({undone:'已撤销',undo_unknown:'撤销结果未知',partial:'部分结果未知',unknown:'结果未知',rolled_back:'已回滚',conflict:'未执行 · 冲突',rejected:'未执行 · 已拒绝',interrupted:'未执行 · 中断'}[change?.state]||t.status||'已完成')
}
function toolRunning(t,status){
  if(!t.live&&/^(已撤销|已回滚|部分结果未知|撤销结果未知|结果未知|未执行|失败)/.test(status))return false
  return !!t.live||['requested','executing','awaiting_approval'].includes(t.phase)||/进行中|运行中|执行中|待审批|正在应用|正在回滚|申请中|准备中/.test(status)
}
function criticalKind(t,status){
  if(status==='已撤销')return ''
  if(status==='已回滚')return '已回滚'
  if(/冲突/.test(status))return '冲突'
  if(t.phase==='unknown'||/未知|未记录|请核对/.test(status))return '结果未知'
  if(/超时/.test(status))return '超时'
  if(/中断|停止|终止/.test(status))return '中断'
  if(t.phase==='failed'||/失败|未成功|未启动/.test(status))return '失败'
  if(t.phase==='not_executed'||/未执行|拒绝|未获审批/.test(status))return '未执行'
  if(/回滚/.test(status)&&!toolRunning(t,status))return '已回滚'
  return ''
}
function ToolEvent({t,changes,locked,run,detailKey,view,setView,compact=false}){
  const change=changes.find(c=>c.id===t.changeId)
  const status=toolStatus(t,change)
  const critical=criticalKind(t,status),running=toolRunning(t,status)
  const Icon=running?LoaderCircle:critical?AlertCircle:CheckCircle2
  const approvals=t.approvals||[]
  const interaction=typeof t.name==='string'&&/^(browser|computer)_/.test(t.name)
  const toolName=t.name==='manbo_image'?'图像':labels[t.name]||(interaction?(t.name.startsWith('browser_')?'浏览器操作':'窗口操作'):t.name)
  const auto=!interaction&&approvals.some(x=>x.method==='full'&&x.decision==='allowed')
  const mixed=approvals.some(x=>x.method==='manual')
  const expanded=view[detailKey]??!!t.live
  return <details className={'tool-event'+(critical?' uncertain':'')} data-operation-tool={detailKey} open={expanded}>
    <summary onClick={e=>{if(e.defaultPrevented)return;e.preventDefault();setView(detailKey,!expanded)}}><ChevronRight className="detail-chevron"/><span className="tool-name">{toolName}</span>{!interaction&&<code title={String(t.label||'')}>{String(t.label||'')}</code>}{auto&&<span className="auto-badge" title={mixed?'部分项目内操作自动批准，其他操作经确认':'按当前会话权限自动批准'}>{mixed?'部分自动':'自动批准'}</span>}<span className={'tool-status'+(running?' running':'')} title={status} aria-label={status}><Icon className={running?'spin':''} aria-hidden="true"/>{status!=='已完成'&&status}</span>
      {change?.undoable&&<button className="undo-action" data-undo={change.id} disabled={locked} title="审阅并撤销这项变更" onClick={e=>{e.preventDefault();e.stopPropagation();run('undo',change.id)}}>撤销</button>}</summary>
    {expanded&&<>
      {approvals.some(x=>x.method==='site_read'&&x.decision==='allowed')&&<div className="tool-grant-note"><ShieldCheck/>已按本轮网站读取授权执行。</div>}
      {auto&&<div className="tool-grant-note"><ShieldCheck/>已按本次会话的完整访问权限允许常规项目操作。</div>}
      {change&&<div className="change-files">{change.files.map(f=><div key={f.path}><code>{f.path}</code><small>{change.state==='undone'?'已撤销':({planned:'计划',approved:'已批准',writing:'写入中',applied:'已写入',not_applied:'未执行',rolled_back:'已回滚',unknown:'结果未知',rolling_back:'回滚中'}[f.state]||f.state)}</small></div>)}</div>}
      {interaction?<div className="tool-details"><small>操作摘要</small><p>{toolName} · {status}</p></div>:<div className="tool-details">{(t.output||t.live)&&<><small>{t.live?'实时输出':'结果'}</small><pre className={t.live?'terminal-live-output':undefined}>{t.output||'正在等待输出…'}</pre></>}{t.args&&(!compact||!t.live||view[detailKey]!==undefined)&&<><small>调用参数</small><pre>{JSON.stringify(t.args,null,2)}</pre></>}{!t.args&&!t.output&&!t.live&&<pre>{String(t.label||'')}</pre>}</div>}
    </>}
  </details>
}
function OperationGroup({m,items,working,changes,locked,run,turnKey,view,setView,receipts=[]}){
  const groupKey=turnKey+':group',expanded=view[groupKey]??false
  const rows=items.map((t,i)=>{
    const receipt=receiptForTool(receipts,t,m.turnId)
    // The exact approval remains in the audit. A matching host receipt owns
    // the live status and bounded terminal log, not the stale SDK tool result.
    const row=receipt?{...t,...(receipt.kind==='terminal'?{output:undefined}:{}),live:false,phase:receipt.phase,status:({running:'执行中',completed:'已完成',failed:'失败',unknown:'结果未知',cancelled:'已停止'})[receipt.phase]||'结果未知'}:t
    const status=toolStatus(row,changes.find(c=>c.id===t.changeId))
    return {t:row,i,status,receipt,critical:criticalKind(row,status),running:receipt?receipt.phase==='running':toolRunning(row,status),detailKey:turnKey+':tool:'+i+':'+(t.callId||'')}
  })
  const critical=rows.filter(r=>r.critical),active=rows.filter(r=>r.running)
  const kinds=[...new Set(critical.map(r=>r.critical))]
  const isWorking=working&&m.runState!=='interrupted'&&m.runState!=='failed'
  const unsettled=isWorking?[]:active.filter(r=>!r.critical&&!r.receipt)
  if(unsettled.length)kinds.push('状态未确认')
  const turnIssue=m.runState==='interrupted'?'会话中断':m.runState==='failed'?'会话失败':''
  if(turnIssue&&!kinds.includes(turnIssue))kinds.push(turnIssue)
  const current=rows.filter(r=>r.t.live&&!r.receipt).at(-1)||active.filter(r=>!r.receipt).at(-1)
  const latestCritical=critical.filter(r=>r.i!==current?.i&&!r.receipt).at(-1)
  const preview=isWorking?[current,latestCritical].filter(Boolean).sort((a,b)=>a.i-b.i):[]
  const renderRow=(r,compact=false)=><ToolEvent key={r.detailKey} t={r.t} changes={changes} locked={locked} run={run} detailKey={r.detailKey} view={view} setView={setView} compact={compact}/>
  const attentionCount=critical.length+unsettled.length
  const attention=!!(attentionCount||turnIssue)
  const skillUses=[...new Map((m.skillUses||[]).filter(x=>x?.id&&['manual','model'].includes(x.method)).map(x=>[x.id,x])).values()]
  return <div className={'operation-group'+(attention?' has-critical':'')+(isWorking?' is-working':'')} data-turn-key={turnKey}>
    <button className="operation-toggle" aria-expanded={expanded} data-operation-turn={turnKey} onClick={()=>setView(groupKey,!expanded)}>
      <ChevronRight className={expanded?'expanded':''}/><span className="operation-count">操作记录 · {items.length} 项</span>
      {(isWorking||attention)&&<span className="operation-label">{isWorking?'处理中':'已结束'}</span>}
      {!!skillUses.length&&<span className="operation-skills" title={skillUses.map(x=>(x.source==='project'?'项目 · ':'全局 · ')+(x.name||x.id)).join('；')}><Puzzle/>已加载 {skillUses.length} 项技能</span>}
      {attention&&<span className="operation-critical" title={critical.map(r=>r.status).join('；')+(turnIssue?'；'+turnIssue:'')}><AlertCircle/>{attentionCount>0?attentionCount+' 项需注意 · ':''}{kinds.join(' / ')}</span>}
      {!attention&&(isWorking?<LoaderCircle className="spin operation-icon" aria-label="处理中"/>:active.some(r=>r.receipt)?null:<CheckCircle2 className="operation-icon" role="img" aria-label="已完成"><title>已完成</title></CheckCircle2>)}
    </button>
    {expanded?<div className="operation-list">{rows.map(r=>renderRow(r,false))}</div>:preview.length>0?<div className="operation-preview">{preview.map(r=>renderRow(r,true))}</div>:null}
  </div>
}
function ChangeSummary({items,changes,run,turnKey,setView}){
  const applied=items.map((t,i)=>({t,i,c:changes.find(c=>c.id===t.changeId&&c.undoable)})).filter(r=>r.c)
  if(!applied.length)return null
  function reveal({t,i}){
    setView(turnKey+':group',true)
    setView(turnKey+':tool:'+i+':'+(t.callId||''),true)
    requestAnimationFrame(()=>document.querySelector('[data-undo="'+CSS.escape(t.changeId)+'"]')?.scrollIntoView({block:'center'}))
  }
  return <div className="file-report">{applied.map(row=><div key={row.c.id}>
    <div><Files/>已编辑 {row.c.files.length} 个文件<button onClick={()=>run('undo',row.c.id)}>撤销</button><button onClick={()=>reveal(row)}>查看记录</button></div>
    {row.c.files.map(f=><div key={f.path}><span>{f.path}</span>{f.stats&&<small><b>+{f.stats.added}</b> −{f.stats.removed}</small>}</div>)}
  </div>)}</div>
}
function Message({m,working,changes,locked,run,turnKey,sessionId,view,setView,onBrowserLink,browserLinkAllowed,onCandidate,draftLength,reuseImage,previewImage,reuseDocument,previewDocument,attachmentBlocked,failedImageTurn,restoreImageText,messageIndex,replyTarget,onReply,jumpReply,canReselect,retraction,onRetract,latestGraph,editor,onEdit,editBlocked,studioImages,onEditStudio,studioEditBlocked,backgroundItems=[],suggestions=[]}){
  const sourceDetails=useRef(null)
  const sources=turnSources(m,sessionId)
  function showCitation(id){
    const details=sourceDetails.current
    const card=details?.querySelector('[data-source="'+CSS.escape(id)+'"]')
    if(!card)return
    details.open=true
    card.focus({preventScroll:true})
    card.scrollIntoView({block:'nearest'})
  }
  if(m.role==='user'&&m.localResume===1)return <div className="resume-marker" data-message-index={messageIndex} tabIndex={-1}>
    <span>继续上次任务</span><MessageActions message={m} index={messageIndex} retraction={retraction} onRetract={onRetract} locked={locked}/>
  </div>
  if(m.role==='user')return <div className="user-wrap" data-message-index={messageIndex} tabIndex={-1}>{editor?<MessageEditor {...editor}/>:<div className="user"><HistoryReply value={m.reply} jump={jumpReply} reselect={onReply} canReselect={canReselect}/>{m.text}{!!m.attachments?.length&&<HistoryImages refs={m.attachments} sessionId={sessionId} turnId={m.turnId} reuse={reuseImage} preview={previewImage} blocked={attachmentBlocked}/>}
    {!!m.documents?.length&&<HistoryDocuments refs={m.documents} sessionId={sessionId} turnId={m.turnId} reuse={reuseDocument} preview={previewDocument} blocked={attachmentBlocked}/>}
    <HistoryReferences refs={m.references}/>

    {failedImageTurn&&m.text&&<button type="button" className="mf-restore-text" disabled={!!draftLength} title={draftLength?'已有未发送文字，不会覆盖。':'复制本轮文字到当前草稿，不会发送。'} onClick={()=>restoreImageText(m.text)}><RotateCcw/>恢复本轮文字</button>}</div>}{!editor&&<MessageActions message={m} index={messageIndex} target={replyTarget} onReply={onReply} retraction={retraction} onRetract={onRetract} locked={locked} onEdit={onEdit} editBlocked={editBlocked}/>}</div>
  const items=m.tools||[]
  return <section className="answer" data-run={m.turnId} data-message-index={messageIndex} tabIndex={-1}><div className="author"><Mark/><strong>{FORGE_NAME}</strong><small>{m.model}</small>{m.scheduledTaskId&&<small title="此轮由定时任务触发">定时任务</small>}{m.contextCompaction?.outcome==='succeeded'&&<small title={m.contextCompaction.reason==='auto'?'自动上下文压缩记录':'手动上下文压缩记录'}>上下文已压缩</small>}{!!m.elapsed&&<small>用时 {m.elapsed} 秒</small>}</div>
    <TeamProgress answer={m} researchSources={sources} live={working} model={m.model} rows={m.team} stop={index=>run('stopAssistant',{turnId:m.turnId,index})} retryGraph={latestGraph&&!locked&&!draftLength?()=>run('graphResume',{turnId:m.turnId}):null}/>
    {!!items.length&&<OperationGroup receipts={backgroundItems} m={m} items={items} working={working} changes={changes} locked={locked} run={run} turnKey={turnKey} view={view} setView={setView}/>}
    {suggestions.map(t=><BackgroundSuggestion key={t.id} item={t} run={run}/>)}
    {!backgroundItems.length&&!!studioImages?.length&&<div className="studio-chat-images">{studioImages.map(item=><StudioImageCard key={item.versionId} sessionId={sessionId} item={item} onEdit={onEditStudio} locked={locked||studioEditBlocked}/>)}</div>}
    {m.plain&&<div className="search-output">{m.text}</div>}
    {!m.plain&&m.text&&<div className="message-text"><Markdown remarkPlugins={[gfm]} rehypePlugins={[[sourceCitations,sources]]} components={{img:()=>null,span:({node,children})=>{const id=node?.properties?.['data-source-citation'],source=sources.find(s=>s.id===id);return source?<button type="button" className="source-citation" aria-label={'查看来源 '+id+'：'+source.title} title={'查看本轮来源 '+id+'：'+source.title} onClick={()=>showCitation(id)}>{children}</button>:<span>{children}</span>},a:({href,children})=>{let url=null;try{const parsed=new URL(href);if(['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)url=parsed.href}catch{}return url&&onBrowserLink?<button type="button" className="message-browser-link" title={browserLinkAllowed?'在内置浏览器中打开 '+url:'浏览器不可用或当前任务正在控制浏览器'} disabled={!browserLinkAllowed} onClick={()=>onBrowserLink(url)}>{children}</button>:<span>{children}</span>}}}>{m.text}</Markdown></div>}
    {backgroundItems.map(t=><BackgroundCard key={t.id} task={t} run={run}/>)}
    {!!backgroundItems.length&&!!studioImages?.length&&<div className="studio-chat-images">{studioImages.map(item=><StudioImageCard key={item.versionId} sessionId={sessionId} item={item} onEdit={onEditStudio} locked={locked||studioEditBlocked}/>)}</div>}
    <SourceList detailsRef={sourceDetails} sources={sources} overflow={m.sourceOverflow} onBrowserLink={onBrowserLink} linkAllowed={browserLinkAllowed} onCandidate={onCandidate} draftLength={draftLength}/>
    <MemoryRefs refs={m.memoryRefs}/>
    {!locked&&<ChangeSummary items={items} changes={changes} run={run} turnKey={turnKey} setView={setView}/>}
    {working&&<div className="working"><LoaderCircle className="spin"/><span>正在处理</span></div>}
    {m.error&&<p className="message-error"><AlertCircle/>{studioImages?.length?'图片已保存；后续对话未完成。'+m.error:m.error}</p>}
    <MessageActions message={m} index={messageIndex} target={replyTarget} onReply={onReply} retraction={retraction} onRetract={onRetract} locked={locked}/>
  </section>
}

function WorkspaceInspector({state,run,close}){
  const [tab,setTab]=useState('search'),[mode,setMode]=useState('text'),[query,setQuery]=useState(''),[scope,setScope]=useState('.'),[sensitive,setSensitive]=useState(false),[staged,setStaged]=useState(false),[pending,wait]=useState(false)
  const text=state.inspection?.kind===tab?state.inspection.text:''
  async function inspect(){
    if(pending)return
    wait(true)
    try{await run(tab==='search'?'workspaceSearch':'workspaceGit',tab==='search'?{query,mode,path:scope,caseSensitive:sensitive,maxResults:80}:{path:scope,staged})}
    finally{wait(false)}
  }
  return <div className="shade"><article className="workspace-panel" role="dialog" aria-modal="true" aria-label="工作区">
    <h2>工作区<button title="关闭" onClick={close}><X/></button></h2>
    <div className="inspect-tabs"><button id="inspect-search" className={tab==='search'?'selected':''} onClick={()=>setTab('search')} disabled={pending}>搜索</button><button id="inspect-git" className={tab==='git'?'selected':''} onClick={()=>setTab('git')} disabled={pending}>Git Diff</button></div>
    <label>目录 <input aria-label="相对目录" value={scope} onChange={e=>setScope(e.target.value)} placeholder="."/></label>
    {tab==='search'?<div className="inspect-controls"><select aria-label="搜索模式" value={mode} onChange={e=>setMode(e.target.value)}><option value="name">文件名</option><option value="text">全文</option><option value="regex">正则</option></select><input id="inspect-query" placeholder="搜索内容" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&query.trim())inspect()}}/><label><input type="checkbox" checked={sensitive} onChange={e=>setSensitive(e.target.checked)}/>区分大小写</label></div>:
    <label><input type="checkbox" checked={staged} onChange={e=>setStaged(e.target.checked)}/>查看暂存区差异</label>}
    <button id="inspect-run" className="primary" disabled={pending||(tab==='search'&&!query.trim())} onClick={inspect}>{pending?'正在读取…':tab==='search'?'搜索':'查看差异'}</button>
    <pre id="inspect-result">{text||'搜索或查看本地差异，不消耗模型额度。'}</pre>
  </article></div>
}

function SkillsManager({state,run,close}){
  const [pending,setPending]=useState(''),[query,setQuery]=useState('')
  const data=state.skills
  const items=data?.items||[],issues=data?.issues||[],instructions=data?.projectInstructions||[],instructionIssues=data?.instructionIssues||[]
  const locked=!!state.busy||!!pending
  const q=query.trim().toLocaleLowerCase()
  const filtered=items.filter(s=>!q||String(s.name||'').toLocaleLowerCase().includes(q)||String(s.description||'').toLocaleLowerCase().includes(q))
  const selectedCount=items.filter(s=>s.selected).length
  const projectVisible=!!data?.projectDirectory||!!state.permission?.root||items.some(s=>s.source==='project')||issues.some(i=>i.source==='project')||instructions.length>0||instructionIssues.length>0
  async function act(type,value,key){
    if(locked)return
    setPending(key)
    try{await run(type,value)}finally{setPending('')}
  }
  useEffect(()=>{
    const esc=e=>{if(e.key==='Escape')close()}
    document.addEventListener('keydown',esc)
    return()=>document.removeEventListener('keydown',esc)
  },[])
  function renderSkillRow(skill){
    const unavailable=skill.available===false||!!skill.shadowed
    return <div className={'skill-row'+(unavailable?' skill-unavailable':'')} data-skill-id={skill.id} key={skill.id}>
      <div className="skill-info"><div className="skill-name"><strong>{skill.name||skill.id}</strong>
        {skill.shadowed?<span className="skill-tag" title="项目中同名技能优先">项目同名覆盖</span>:skill.available===false?<span className="skill-tag skill-warning">不可用</span>:skill.loaded?<span className="skill-tag skill-loaded" title={skill.loadedMethod==="manual"?"最近任务中用户选择后实际加载":skill.loadedMethod==="model"?"最近任务中模型实际加载":"最近任务中实际加载"}><CheckCircle2/>最近已加载</span>:null}
      </div>{skill.description&&<p>{skill.description}</p>}</div>
      <div className="skill-actions">
        <button className={'skill-select'+(skill.selected?' active':'')} data-skill-select={skill.id} aria-pressed={!!skill.selected} title={skill.selected?'取消下次使用':'选择供下一次任务使用'} disabled={locked||(!skill.selected&&(unavailable||!skill.enabled))} onClick={()=>act('skillSelect',{id:skill.id,selected:!skill.selected},'select:'+skill.id)}>{skill.selected?<Check/>:<Plus/>}{skill.selected?'下次已选':'下次使用'}</button>
        <button className={'skill-enable'+(skill.enabled&&!unavailable?' active':'')} data-skill-enable={skill.id} aria-pressed={!!skill.enabled} title={unavailable?'当前技能未生效':skill.enabled?'停用该技能':'启用该技能'} disabled={locked||unavailable} onClick={()=>act('skillEnable',{id:skill.id,enabled:!skill.enabled},'enable:'+skill.id)}>{!unavailable&&<span className="skill-switch" aria-hidden="true"/>}{unavailable?'未生效':skill.enabled?'已启用':'已停用'}</button>
      </div>
    </div>
  }
  function renderSection(source,title,directory){
    const list=filtered.filter(s=>s.source===source)
    return <section className="skill-section" data-skill-source={source}>
      <div className="skill-section-header"><h3>{title}<span>{list.length}</span></h3><button className="folder-link" data-skill-open-folder={source} disabled={locked||!directory} title={directory||'当前没有技能目录'} onClick={()=>act('openSkillsFolder',source,'folder:'+source)}><FolderOpen/>打开目录</button></div>
      {list.length?<div className="skill-list">{list.map(renderSkillRow)}</div>:<p className="skill-empty">{q?'没有匹配的技能':source==='project'?'当前项目还没有可列出的技能。':'暂无全局技能。'}</p>}
    </section>
  }
  return <div className="shade"><article id="skills-manage" className="skills-manager" role="dialog" aria-modal="true" aria-labelledby="skills-title">
    <div className="skills-header"><div><h2 id="skills-title"><Puzzle/>技能与项目指令</h2><p>仅本会话生效{projectVisible?' · 项目同名技能优先':''}</p></div><div className="skills-header-actions">
      <button id="skills-refresh" className="icon-btn" aria-label="刷新技能列表" title="刷新技能列表" disabled={locked} onClick={()=>act('skillsRefresh',undefined,'refresh')}><RefreshCw className={pending==='refresh'?'spin':''}/></button><button id="skills-close" className="icon-btn" aria-label="关闭" title="关闭" onClick={close}><X/></button>
    </div></div>
    <div className="skills-toolbar"><div className="skills-search"><Search/><input id="skills-search" aria-label="搜索技能" placeholder="搜索技能" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button className="icon-btn" title="清除搜索" aria-label="清除搜索" onClick={()=>setQuery('')}><X/></button>}</div>{selectedCount>0&&<span className="skills-selected-count"><CheckCircle2/>{selectedCount} 项已选用于下次任务</span>}</div>
    <div className="skills-content">
      {!data&&<p className="skill-empty" role="status">暂无技能信息，可点击刷新。</p>}
      {projectVisible&&renderSection("project","项目技能",data?.projectDirectory)}
      {renderSection("global","全局技能",data?.globalDirectory)}
      {projectVisible&&<section id="skills-instructions" className="skill-section skill-instructions"><div className="skill-section-header"><h3>项目指令<span>{instructions.length}</span></h3><FilePenLine/></div>
        {instructions.length?<div className="instruction-list">{instructions.map((item,i)=><div className="instruction-row" key={item.relative+':'+i}><FilePenLine/><code title={item.relative}>{item.relative}</code><small>{item.scope==='.'?'项目根目录':item.scope||'项目'}</small></div>)}</div>:<p className="skill-empty">当前没有可列出的项目指令。</p>}
      </section>}
      {(issues.length>0||instructionIssues.length>0)&&<details id="skills-issues" className="skills-issues"><summary><AlertCircle/><span>{issues.length+instructionIssues.length} 项发现问题</span><ChevronRight/></summary><div>
        {issues.map((i,n)=><div key={'skill'+n}><strong>{i.source==='project'?'项目技能':'全局技能'}{i.name?' · '+i.name:''}</strong><p>{i.message}</p></div>)}
        {instructionIssues.map((i,n)=><div key={'instruction'+n}><strong>{i.relative||'项目指令'}{i.scope?' · '+i.scope:''}</strong><p>{i.message}</p></div>)}
      </div></details>}
    </div>
    <div className="skills-footer"><ShieldCheck/><p>技能和指令内容可能发送给模型，不自动执行脚本。读取本地说明不会改变当前权限。</p></div>
  </article></div>
}
function SkillSelection({skills,locked,onOpen}){
  const selected=(skills?.items||[]).filter(s=>s.selected)
  if(!selected.length)return null
  const names=selected.map(s=>s.name||s.id)
  return <div className="skill-selection-wrap"><button id="skills-selection" className="skill-selection" onClick={onOpen} disabled={locked} title={'下次任务：'+names.join('、')}><Puzzle/><span>{names[0]}{names.length>1?' +'+(names.length-1):''}</span><small>下次使用</small><ChevronDown/></button></div>
}

function RenameDialog({target,run,close}){
  const [value,setValue]=useState(target.name),[saving,setSaving]=useState(false)
  const max=target.kind==='project'?80:120
  async function submit(e){
    e.preventDefault()
    if(saving||!value.trim())return
    setSaving(true)
    const ok=await run(target.kind==='project'?'renameProject':'renameSession',target.kind==='project'?{id:target.id,name:value.trim()}:{id:target.id,title:value.trim()})
    setSaving(false)
    if(ok)close()
  }
  return <div className="shade"><article className="rename-dialog" role="dialog" aria-modal="true"><h2>{target.kind==='project'?'重命名项目':'重命名会话'}</h2>
    <form onSubmit={submit}><label htmlFor="rename-input">名称</label><input id="rename-input" autoFocus value={value} maxLength={max} onChange={e=>setValue(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')close()}}/>
      <footer><button type="button" onClick={close}>取消</button><button id="rename-save" type="submit" className="primary" disabled={!value.trim()||saving}>{saving?'保存中…':'保存'}</button></footer>
    </form></article></div>
}
function ContextMenu({target,run,rename,remove,deleteReason,close}){
  const project=target.kind==='project'
  return <div className="side-context" role="menu" aria-label={project?'项目操作':'会话操作'} style={{left:target.x,top:target.y}}>
    {!target.archived&&<button data-action="rename" role="menuitem" onClick={()=>{rename(target);close()}}><Pencil/>重命名</button>}
    {!project&&!target.archived&&<button data-action="pin" role="menuitem" onClick={()=>{run('pinSession',target.id);close()}}><Pin/>{target.pinned?'取消置顶':'置顶'}</button>}
    <button data-action={target.archived?'restore':'archive'} role="menuitem" onClick={()=>{run(project?'archiveProject':'archiveSession',{id:target.id,archived:!target.archived});close()}}>
      {target.archived?<ArchiveRestore/>:<Archive/>}{target.archived?'恢复':'归档'}
    </button>
    {!project&&<button data-action="delete" role="menuitem" className="context-danger" disabled={!!deleteReason} title={deleteReason||'永久删除会话'} onClick={()=>{remove(target);close()}}><Trash2/>删除</button>}
  </div>
}
function Sidebar({state,s,run,locked,onRename,onDelete,navigate,onClose,openTasks,view,showLibrary,localDeleteBusy}){
  const [menu,setMenu]=useState(null)
  useEffect(()=>{
    function outside(e){if(e.key==='Escape'||(!e.key&&!e.target.closest('.side-context')&&!e.target.closest('.context-trigger')))setMenu(null)}
    function close(){setMenu(null)}
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',outside);window.addEventListener('resize',close)
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',outside);window.removeEventListener('resize',close)}
  },[])
  useEffect(()=>{setMenu(null)},[s.id,locked])
  const q=''
  const projects=state.projects||[],sessions=state.sessions||[]
  const matches=(t)=>!q||String(t.title||'').toLocaleLowerCase().includes(q)
  const projectMatches=(p)=>!q||String(p.name||'').toLocaleLowerCase().includes(q)||String(p.root||'').toLocaleLowerCase().includes(q)
  const projectMap=new Map(projects.map(p=>[p.id,p]))
  const activeProjects=projects.filter(p=>!p.archived)
  const general=sessions.filter(x=>(!x.projectId||x.automatic)&&!x.pinned&&!x.archived&&matches(x))
  function showMenu(kind,item,name,e){
    const rect=e.currentTarget.getBoundingClientRect()
    setMenu(prev=>prev?.kind===kind&&prev.id===item.id?null:{kind,id:item.id,name,pinned:item.pinned,archived:!!item.archived,x:Math.max(8,rect.right-142),y:Math.max(44,Math.min(rect.bottom+3,window.innerHeight-(kind==='session'?(item.archived?92:172):(item.archived?54:102))))})
  }
  function MenuButton({kind,item,name}){
    const isProject=kind==='project'
    return <button className="context-trigger icon-btn" aria-label={name+'的操作'} aria-expanded={menu?.kind===kind&&menu.id===item.id}
      {...(isProject?{'data-project-menu':item.id}:{'data-session-menu':item.id})} disabled={locked} title="更多操作" onClick={e=>showMenu(kind,item,name,e)}><MoreHorizontal/></button>
  }
  function ChatRow({chat,indent=false,archived=false}){
    const current=chat.id===s.id&&!archived&&!view
    return <div className={'nav-row chat-row'+(indent?' indent':'')+(current?' active':'')+(archived?' archived-row':'')}>
      <button data-session-select={chat.id} className="nav-label" aria-current={current?'page':undefined} disabled={archived} onClick={()=>run('select',chat.id)} title={chat.title}>
        {indent?<span className="chat-indicator"/>:<MessageSquare/>}<span>{chat.title||'新会话'}</span>{!current&&backgroundRows(state).some(t=>t.sessionId===chat.id&&t.unread)&&<i className="bg-unread" role="img" aria-label="有未读后台结果" title="有未读后台结果"/>}{state.tasks.some(t=>t.id===chat.id)&&(state.tasks.some(t=>t.id===chat.id&&t.approvalId)?<ShieldAlert className="task-alert"/>:<LoaderCircle className="spin active-spinner"/>)}</button>
      <MenuButton kind="session" item={chat} name={chat.title||'新会话'}/>
    </div>
  }
  return <aside className="side" aria-label="项目与会话">
    <div className="side-brand"><Brand/><button id="close-sidebar" className="icon-btn close-sidebar" aria-label="关闭侧栏" title="关闭侧栏" onClick={onClose}><X/></button></div>
    <div className="side-actions"><button id="new" className="new-thread" onClick={()=>run('new')}><Plus/>新建对话</button></div>
    <div className="side-top-destinations">
      <button id="library-open" className={'side-destination'+(view==='search'?' selected':'')} onClick={()=>showLibrary('search')}><Search/>搜索<kbd>Ctrl K</kbd></button>
      <TaskLinks state={state} open={openTasks}/>
    </div>
    {state.legacyAvailable&&<button id="import-legacy" className="legacy-import" disabled={locked} onClick={()=>run('importLegacy')}>导入旧版会话记录</button>}
    <nav className="side-nav" onScroll={()=>setMenu(null)}>
      {sessions.some(c=>c.pinned&&!c.archived&&!projectMap.get(c.projectId)?.archived&&matches(c))&&<>
        <div className="nav-heading">置顶</div>
        {sessions.filter(c=>c.pinned&&!c.archived&&!projectMap.get(c.projectId)?.archived&&matches(c)).map(c=><ChatRow key={c.id} chat={c}/>)}
      </>}
      <div className="nav-heading"><span>项目</span><button id="add-project" className="icon-btn" disabled={locked} title="添加项目" aria-label="添加项目" onClick={()=>run('addProject')}><FolderPlus/></button></div>
      {!activeProjects.length&&!q&&<button className="empty-project" disabled={locked} onClick={()=>run('addProject')}><FolderOpen/>打开一个本地文件夹</button>}
      {activeProjects.map(p=>{
        const chats=sessions.filter(x=>x.projectId===p.id&&!x.archived)
        const filtered=projectMatches(p)?chats:chats.filter(matches)
        if(q&&!projectMatches(p)&&!filtered.length)return null
        const expanded=q?true:!p.collapsed
        return <div className="project-group" key={p.id}>
          <div className={'nav-row project-row'+(s.projectId===p.id?' active-project':'')}>
            <button className="nav-label project-toggle" data-project-toggle={p.id} aria-expanded={expanded} title={p.root} disabled={!!q} onClick={()=>!q&&run('toggleProject',p.id)}>
              <ChevronRight className={expanded?'expanded':''}/><Folder/><span>{p.name||'项目'}</span></button>
            <button className="icon-btn project-new" data-project-new={p.id} aria-label={'在'+p.name+'中新建会话'} title="在此项目中新建会话" onClick={()=>{run('projectNew',p.id)}}><Plus/></button>
            <MenuButton kind="project" item={p} name={p.name}/>
          </div>
          {expanded&&<div className="project-chats">{filtered.length?filtered.filter(chat=>!chat.pinned||!matches(chat)).map(chat=><ChatRow key={chat.id} chat={chat} indent/>):<div className="empty-chat">暂无会话</div>}</div>}
        </div>
      })}
      <div className="nav-heading chats-heading"><span>独立对话</span><button id="new-chat" className="icon-btn" aria-label="新建独立聊天" title="在默认目录中新建独立聊天" onClick={()=>{run('newChat')}}><Plus/></button></div>
      {general.map(chat=><ChatRow key={chat.id} chat={chat}/>)}
      {q&&!general.length&&!activeProjects.some(p=>projectMatches(p)||sessions.some(c=>c.projectId===p.id&&!c.archived&&matches(c)))&&<p className="search-empty">没有匹配的项目或会话</p>}
    </nav>
    <RailResize/>
    {menu&&<ContextMenu target={menu} run={run} rename={onRename} remove={onDelete} deleteReason={localDeleteBusy?'请等待正在提交的任务或附件处理完成。':sessionDeletionPlan(state,{id:menu.id}).reason} close={()=>setMenu(null)}/>}
    <AccountMenu state={state} locked={!!state.tasks.length} navigate={navigate} run={run}/>
  </aside>
}
function Permissions({state,s,project,run,open,onToggle,onClose}){
  const full=state.permission?.mode==='full'
  const override=state.permission?.overrideMode||'inherit'
  const configuredFull=(state.permission?.configuredMode||state.permission?.mode)==='full'
  const pendingFull=configuredFull&&!full
  const rootless=s.pendingDirectory||!s.root&&!s.projectId
  // A rootless conversation displays its saved preference so users can
  // configure it before choosing a project. A bound project displays its
  // actual scoped grant, including when recovery has revoked that grant.
  const displayFull=rootless?configuredFull:full
  const pendingReason=s.pendingDirectory?'首次使用时创建独立目录':s.recoveryAvailable?'恢复期间实际使用默认权限':!s.root||!s.projectId?'未连接项目，实际使用默认权限':'工作区授权暂不可用，实际使用默认权限'
  const scope=state.permission?.projectName||project?.name||''
  // The conversation surface is keyed by session; this control remounts on
  // navigation. Avoid a post-mount effect that could dismiss a user's first
  // fast click before the permission menu becomes visible.
  async function choose(mode){onClose();await run('permission',mode)}
  const source=override==='inherit'?'全局默认':'当前对话配置'
  return <div className="permission-picker" data-composer-menu="permission">
    <button id="permission" className={'permission-button'+(full?' elevated':rootless&&pendingFull?' permission-configured':'')} aria-expanded={open} title={(displayFull?'完整访问权限':'默认权限')+' · '+source+(pendingFull?' · 已设置完整访问；'+pendingReason:'')} onClick={onToggle}>
      {displayFull?<ShieldAlert/>:<ShieldCheck/>}<span>{displayFull?'完整访问权限':'默认权限'}</span><ChevronDown className="tiny"/>
    </button>
    {open&&<div className="permission-menu" role="menu" aria-label="执行权限"><div className="permission-heading">本对话权限</div>
      <button id="permission-default" role="menuitemradio" aria-checked={!displayFull} className={!displayFull?'chosen':''} onClick={()=>choose('default')}><ShieldCheck/><span><strong>默认权限</strong><small>写入和终端命令需确认</small></span>{!displayFull&&<Check/>}</button>
      <button id="permission-full" role="menuitemradio" aria-checked={displayFull} className={displayFull?'chosen':''} disabled={state.permission?.configAvailable===false||!!s.recoveryAvailable||!!state.stopping} title={s.recoveryAvailable?'请先以默认权限核对中断任务':state.permission?.configAvailable===false?'当前工作区授权不可验证':undefined} onClick={()=>choose('full')}><ShieldAlert/><span><strong>完整访问权限</strong><small>{!s.root||!s.projectId?'连接有效项目后减少常规审批':'自动批准常规文件变更和开发命令'}</small></span>{displayFull&&<Check/>}</button>
      <p>{scope?'范围：'+scope+(pendingFull?' · '+pendingReason:''):pendingFull?pendingReason:'未连接项目，无工作区授权'}<br/>待审批请求不会自动授权；删除、撤销、MCP、浏览器、电脑及高风险操作仍需批准。</p>
    </div>}
  </div>
}

const TEAM_LABELS={off:'不协同',auto:'自动协同',manual:'手动协同'}
function TeamPicker({state,activeMode,chooseMode,openSettings,open,onToggle,onClose}){
  const locked=!!state.busy,configured=activeMode!=='off'
  function choose(mode){
    if(locked||mode!=='off'&&!state.models.length)return
    onClose();chooseMode(mode)
  }
  return <div className="team-picker" data-composer-menu="team">
    <button type="button" id="team-mode" className={'mode-select'+(configured?' team-selected':'')} aria-label={'协同模式：'+TEAM_LABELS[activeMode]} aria-expanded={open} aria-haspopup="menu" title={TEAM_LABELS[activeMode]+(configured?' · 额外计费':'')} disabled={locked} onClick={onToggle}>
      <Users/><span>{TEAM_LABELS[activeMode]}</span><ChevronDown className="tiny"/>
    </button>
    {open&&!locked&&<div className="team-menu" role="menu" aria-label="协同模式">
      {['off','auto','manual'].map(mode=><button type="button" key={mode} id={'team-quick-'+mode} role="menuitemradio" aria-checked={mode===activeMode} className={mode===activeMode?'chosen':''} disabled={mode!=='off'&&!state.models.length} onClick={()=>choose(mode)}>
        {mode==='off'?<MessageSquare/>:mode==='auto'?<GitBranch/>:<Users/>}<span><strong>{TEAM_LABELS[mode]}</strong></span>{mode===activeMode&&<Check/>}
      </button>)}
      <div className="team-menu-divider"/>
      <button type="button" id="team-quick-settings" role="menuitem" onClick={()=>{onClose();openSettings()}}><Settings/><span>协同设置</span></button>
    </div>}
  </div>
}
// A single open menu state for the three adjacent controls. Keyboard and
// mouse interactions cannot leave multiple overlapping composer popovers.
function ComposerTools({state,s,project,run,activeMode,chooseMode,openSettings,openContext}){
  const [menu,setMenu]=useState(null),root=useRef()
  useEffect(()=>{
    if(!menu)return
    const trigger=menu==='model'?'#model':menu==='permission'?'#permission':'#team-mode'
    const pointer=e=>{
      if(!root.current?.querySelector('[data-composer-menu="'+menu+'"]')?.contains(e.target))setMenu(null)
    }
    const key=e=>{if(e.key==='Escape'){e.preventDefault();setMenu(null);root.current?.querySelector(trigger)?.focus({preventScroll:true})}}
    document.addEventListener('pointerdown',pointer,true)
    document.addEventListener('keydown',key)
    return()=>{document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('keydown',key)}
  },[menu])
  useEffect(()=>{if(state.busy&&(menu==='team'||menu==='model'))setMenu(null)},[state.busy,menu])
  const control=key=>({open:menu===key,onToggle:()=>setMenu(current=>current===key?null:key),onClose:()=>setMenu(current=>current===key?null:current)})
  return <div className="composer-tools" ref={root}>
    <TeamPicker state={state} activeMode={activeMode} chooseMode={chooseMode} openSettings={openSettings} {...control('team')}/>
    <Models state={state} s={s} run={run} {...control('model')}/>
    <Permissions state={state} s={s} project={project} run={run} {...control('permission')}/>
    <ContextMeter context={state.context} model={s.model} onOpen={()=>{setMenu(null);openContext()}}/>
  </div>
}
function TeamConfigDialog({mode,close,configure}){
  const ref=useRef()
  useEffect(()=>{const d=ref.current;d.showModal();return()=>d.close()},[])
  return <dialog ref={ref} className="team-config-dialog" aria-labelledby="team-config-title" onCancel={e=>{e.preventDefault();close()}} onClick={e=>{
    if(e.target!==ref.current)return
    const rect=ref.current.getBoundingClientRect()
    if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)close()
  }}>
    <h2 id="team-config-title">{TEAM_LABELS[mode]}尚未配置</h2>
    <p>是否前往配置？</p>
    <footer><button type="button" id="team-config-cancel" autoFocus onClick={close}>取消</button><button type="button" id="team-config-go" className="primary" onClick={configure}>前往配置</button></footer>
  </dialog>
}

function Desktop({state,run}){
  const [page,setPage]=useState(null),[teamStore,setTeamStore]=useState(()=>({id:null,value:freshTeam()})),[workspacePanel,setWorkspace]=useState(false),[rename,renameTarget]=useState(null),[deletion,setDeletion]=useState(null)
  const [collapsed,collapse]=useState(window.innerWidth<820),[drafts,setDrafts]=useState({}),[viewportWidth,setViewportWidth]=useState(window.innerWidth)
  const narrow=viewportWidth<820
  const [operationView,setOperationView]=useState({})
  const setView=(key,open)=>setOperationView(previous=>previous[key]===open?previous:{...previous,[key]:open})
  const s=state.sessions.find(x=>x.id===state.active)
  const validSessions=new Set(state.sessions.map(x=>x.id))
  const validSessionsRef=useRef(validSessions);validSessionsRef.current=validSessions
  const validSessionKey=JSON.stringify([...validSessions].sort())
  const team=teamStore.id===s?.id?teamStore.value:freshTeam()
  function setTeam(next){
    const owner=s?.id
    if(!owner||currentSession.current!==owner)return
    setTeamStore(previous=>{
      if(currentSession.current!==owner)return previous
      const current=previous.id===owner?previous.value:freshTeam()
      return {id:owner,value:typeof next==='function'?next(current):next}
    })
  }
  const [teamConfig,setTeamConfig]=useState(null)
  const locked=!!state.busy
  const [taskTab,setTaskTab]=useState(null)
  const [view,setDestination]=useState(null),[focusKey,focusSearch]=useState(0),[feedback,setFeedback]=useState(null)
  const [manualBrowser,setManualBrowser]=useState(false),[lightbox,setLightbox]=useState(null)
  const mediaScope=s?JSON.stringify([state.rendererScope,s.id,s.projectId||'',s.root||'',s.model||'',state.mediaRevision||0]):''
  const mediaRef=useRef(mediaScope);mediaRef.current=mediaScope
  const [snapshotOwner,setSnapshotOwner]=useState(null)
  const snapshotOpen=!!mediaScope&&snapshotOwner===mediaScope&&!state.busy&&!state.approval&&!page&&!view&&!taskTab&&!workspacePanel
  useEffect(()=>{setSnapshotOwner(null)},[mediaScope])
  const [artifactOwner,setArtifactOwner]=useState(null),artifactButton=useRef(null)
  const refs=state.imageDraft||[],docRefs=state.documentDraft||[]
  const documents=useDocumentComposer(s?.id,docRefs,validSessions),images=useImageComposer(s?.id,refs,ingestMixed,validSessions)
  const intakeLocks=useRef(new Set()),[intaking,setIntaking]=useState({})
  const intakeWorking=!!intaking[s?.id],attachmentWorking=intakeWorking||images.view.working||documents.view.working
  async function ingestMixed(files){
    const id=s?.id
    if(!id||!files.length||intakeLocks.current.has(id)||images.isBusy()||documents.isBusy()||sendLocks.current.has(id))return false
    let plan
    try{plan=planAttachments(files,refs,docRefs)}catch(e){
      const target=files.every(isImageFile)?images:documents;target.fail(e.message);return false
    }
    intakeLocks.current.add(id);setIntaking(prev=>({...prev,[id]:true}))
    try{
      // Both categories have passed preflight before reading any bytes. A parser
      // failure leaves already accepted refs and a visible note, never auto-sends.
      if(plan.images.length&&!await images.ingest(plan.images))return false
      if(plan.documents.length&&!await documents.ingest(plan.documents))return false
      return true
    }finally{intakeLocks.current.delete(id);if(validSessionsRef.current.has(id))setIntaking(prev=>({...prev,[id]:false}))}
  }
  const [documentPreview,setDocumentPreview]=useState(null)
  const visibleDocument=documentPreview&&documentPreview.sessionId===s?.id&&!state.approval?documentPreview:null
  const visibleImage=lightbox&&lightbox.sessionId===s?.id&&!state.approval?lightbox:null
  const currentSession=useRef();currentSession.current=s?.id
  const visibleTeamConfig=teamConfig?.sessionId===s?.id&&!state.approval?teamConfig:null
  const visibleDelete=deletion&&!state.approval?deletion:null
  const [retractOpen,openRetraction]=useState(null)
  const [editDrafts,setEditDrafts]=useState({})
  const editDraft=s&&editDrafts[s.id]
  const visibleRetract=retractOpen?.sessionId===s?.id&&!state.approval?retractOpen:null
  function previewImage(ref,index){const id=s?.id;suspendNative(()=>{if(currentSession.current===id)setLightbox({sessionId:id,ref,index})})}
  function previewDocument(ref,index){const id=s?.id;suspendNative(()=>{if(currentSession.current===id)setDocumentPreview({sessionId:id,ref,index})})}
  useEffect(()=>{setLightbox(null);setDocumentPreview(null);setTeamConfig(previous=>previous?.sessionId===s?.id&&!state.approval?previous:null)},[s?.id,state.approval?.id])
  const browser=state.interaction?.browser, browserAllowed=browser?.allowed??browser?.enabled??false
  function suspendNative(fn){
    if(browser?.embedded&&browser.open&&browser.visible!==false){
      api.invoke('interactionBrowserViewport',{visible:false},state.active).then(fn,fn)
    }else fn()
  }
  function navigate(next){if(next!==null)suspendNative(()=>setPage(next));else setPage(null)}
  function openTeamSettings(){
    const id=s?.id
    suspendNative(()=>{if(id&&currentSession.current===id)setPage('team')})
  }
  function chooseTeamMode(mode){
    if(!s||locked)return
    const candidate=selectTeamMode(team,mode,state)
    if(mode==='off'||teamConfigured(candidate,state)){setTeam(candidate);return}
    const id=s.id
    suspendNative(()=>{if(currentSession.current===id)setTeamConfig({sessionId:id,mode})})
  }
  function configureTeam(){
    if(!visibleTeamConfig||locked)return
    setTeam(t=>selectTeamMode(t,visibleTeamConfig.mode,state))
    setTeamConfig(null);openTeamSettings()
  }
  function setWorkspacePanel(next){if(next)suspendNative(()=>setWorkspace(next));else setWorkspace(false)}
  function setRename(next){if(next)suspendNative(()=>renameTarget(next));else renameTarget(null)}
  function requestDelete(next){
    const owner=s?.id
    if(next){
      if(sendLocks.current.size||intakeLocks.current.size||attachmentWorking)return
      suspendNative(()=>{if(currentSession.current===owner&&validSessionsRef.current.has(next.id))setDeletion(next)})
    }else setDeletion(null)
  }
  useEffect(()=>{if(state.approval)setDeletion(null)},[state.approval?.id])
  function openTasks(next){if(next)suspendNative(()=>setTaskTab(next));else setTaskTab(null)}
  function showLibrary(mode){suspendNative(()=>{if(mode==='archive'){setPage('archive');setFeedback(null);return}setDestination(mode);focusSearch(n=>n+1);setFeedback(null);if(narrow)collapse(true)})}
  async function showBrowser(){
    if(!browserAllowed){navigate('interaction');return}
    setArtifactOwner(null)
    setPage(null);setDestination(null);if(!browser?.open)setManualBrowser(true)
    if(browser?.open&&browser.visible===false)await run('interactionBrowser',{action:'focus'})
  }
  async function hideBrowser(){
    if(browser?.open){if(!await run('interactionBrowser',{action:'hide'}))return}
    setManualBrowser(false)
  }
  const canNavigateBrowser=!!browserAllowed&&(!state.busy||!!browser?.takeover)&&!state.approval
  async function browserLink(url){
    if(!canNavigateBrowser)return
    if(await run('interactionBrowser',{action:browser?.open?'newTab':'open',url})){setArtifactOwner(null);setDestination(null)}
  }
  useEffect(()=>{setManualBrowser(false)},[state.active,browserAllowed])
  useEffect(()=>{if(browser?.open)setManualBrowser(false)},[browser?.open])

  function conversation(){setDestination(null);if(narrow)collapse(true);requestAnimationFrame(()=>input.current?.focus())}
  async function navRun(type,value,onError){
    const ok=await run(type,value,onError)
    if(ok&&['new','newChat','projectNew','select','addProject'].includes(type))conversation()
    if(ok&&['archiveProject','archiveSession'].includes(type)&&value.archived)setFeedback({text:type==='archiveProject'?'项目已移至归档':'对话已移至归档',link:true})
    if(ok&&type==='deleteSession'){if(value.id===s?.id)conversation();setFeedback({text:'会话已永久删除',link:false})}
    return ok
  }
  useEffect(()=>{if(!feedback)return;const timer=setTimeout(()=>setFeedback(null),6500);return()=>clearTimeout(timer)},[feedback])
  useEffect(()=>{const shortcut=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!page&&!taskTab&&!workspacePanel&&!rename&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract&&!state.approval){e.preventDefault();showLibrary('search')}}
    window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut)
  },[page,taskTab,workspacePanel,rename,visibleTeamConfig,visibleDelete,visibleRetract,state.approval,narrow])
  useEffect(()=>{
    const key=e=>{if(e.ctrlKey&&e.key===','&&!taskTab&&!rename&&!workspacePanel&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract){e.preventDefault();navigate(p=>p||'general')}}
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[locked,rename,workspacePanel,taskTab,visibleTeamConfig,visibleDelete,visibleRetract])
  const [deferred,defer]=useState(null)
  const running=state.busy===s?.id
  const pending=state.tasks.filter(t=>t.approvalId)
  const nextTask=pending.find(t=>t.id!==s?.id)||state.tasks.find(t=>t.id!==s?.id)
  const background=!!nextTask
  async function visit(t){
    if(t.id!==state.active&&!await run('select',t.id))return
    openTasks(null);defer(null);navigate(null);setWorkspacePanel(false);conversation()
    if(!t.approvalId)requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const target=feed.current?.querySelector('[data-run="'+CSS.escape(t.runId)+'"]')
      if(target)target.scrollIntoView({block:'center'})
    }))
    if(narrow)collapse(true)
  }
  const original=state.awaiting?state.tasks.find(t=>t.id===state.active):nextTask
  const reviewing=!!state.approval&&state.approval.id!==deferred&&!view&&!taskTab&&!page&&!workspacePanel&&!rename
  const inlineReview=reviewing&&browser?.embedded&&state.approval.kind==='browser'
  const approvalChat=reviewing&&state.sessions.find(chat=>chat.id===state.approval?.sessionId)
  const approvalOrigin=approvalChat?((state.projects||[]).find(p=>p.id===approvalChat.projectId)?.name||'独立聊天')+' · '+(approvalChat.title||'新会话'):null
  const review=reviewing?<Approval origin={approvalOrigin} key={state.approval.id} inline={inlineReview} later={()=>defer(state.approval.id)} a={state.approval} run={run} permission={state.permission}/>:null
  const showDock=!snapshotOpen&&!!browserAllowed&&!!browser?.embedded&&(browser.open?browser.visible!==false:manualBrowser)&&!view&&!taskTab&&!page&&!workspacePanel&&!rename&&!visibleImage&&!visibleDocument&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract&&(!reviewing||inlineReview)
  const artifactScope=s?JSON.stringify([s.id,s.projectId||'',s.root||'']):null
  const showArtifacts=!snapshotOpen&&!!api.artifacts&&!!artifactScope&&artifactOwner===artifactScope&&!showDock&&!view&&!taskTab&&!page&&!workspacePanel&&!rename&&!visibleImage&&!visibleDocument&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract&&!state.approval
  useEffect(()=>{setArtifactOwner(null)},[artifactScope])
  function closeArtifacts(){setArtifactOwner(null);requestAnimationFrame(()=>artifactButton.current?.focus({preventScroll:true}))}
  function editStudioImage(ref){
    if(locked||s.recoveryAvailable||!state.imageStudio?.enabled||!/^I-[a-f0-9]{16}$/.test(ref))return
    draft((drafts[s.id]?drafts[s.id]+'\n':'')+'编辑图片 '+ref+'：');setArtifactOwner(null);requestAnimationFrame(()=>document.querySelector('textarea')?.focus())
  }
  async function toggleArtifacts(){
    if(showArtifacts){closeArtifacts();return}
    const id=s?.id
    if(browser?.embedded&&browser.open&&browser.visible!==false&&!await run('interactionBrowser',{action:'hide'}))return
    if(!id||currentSession.current!==id)return
    setManualBrowser(false);setArtifactOwner(artifactScope)
    requestAnimationFrame(()=>document.getElementById('artifact-close')?.focus({preventScroll:true}))
  }
  useEffect(()=>{if((showDock||showArtifacts)&&viewportWidth<1240)collapse(true)},[showDock,showArtifacts,viewportWidth])
  const drop=useAttachmentDrop({sessionId:s?.id,enabled:!!s&&!snapshotOpen&&!view&&!page&&!taskTab&&!workspacePanel&&!rename&&!visibleImage&&!visibleDocument&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract&&!reviewing&&!state.awaiting&&!attachmentWorking&&!(narrow&&!collapsed)&&!(showDock&&viewportWidth<1000),onFiles:ingestMixed})
  const modelReady=!!s?.model&&state.models.includes(s.model)
  const text=s?drafts[s.id]||'':''
  const version=useRef(new Map()),sendLocks=useRef(new Set())
  const draft=v=>{if(s){version.current.set(s.id,(version.current.get(s.id)||0)+1);setDrafts(d=>({...d,[s.id]:v}))}}
  const input=useRef(),feed=useRef(),follow=useRef(true)
  const referenceDraft=useReferenceDraft(state,s)
  const replyDraft=useReplyDraft(state,s)
  const picker=usePromptPicker({state,session:s,text,input,draft,referenceDraft,enabled:!!s&&!snapshotOpen&&!view&&!page&&!taskTab&&!workspacePanel&&!rename&&!visibleImage&&!visibleDocument&&!visibleTeamConfig&&!visibleDelete&&!visibleRetract&&!state.approval&&!(narrow&&!collapsed)&&!(showDock&&viewportWidth<1000)})
  function selectReply(index){if(replyDraft.choose(index))input.current?.focus()}
  function jumpReply(index){
    if(!Number.isSafeInteger(index)||index<0)return
    const target=feed.current?.querySelector('[data-message-index="'+index+'"]')
    if(target){follow.current=false;target.scrollIntoView({block:'center'});target.focus({preventScroll:true})}
  }
  const canEdit=!!s&&!locked&&modelReady&&!state.messageRetraction?.busy&&!state.pendingMessageEdit&&!attachmentWorking&&!sendLocks.current.has(s.id)
  function patchEdit(id,patch){setEditDrafts(prev=>prev[id]?{...prev,[id]:{...prev[id],...patch}}:prev)}
  function clearEdit(id){setEditDrafts(prev=>{const next={...prev};delete next[id];return next})}
  function selectEdit(index){
    if(!canEdit||editDraft)return
    const m=s.messages?.[index],target=state.replyTargets?.[index],mode=editMode(s.messages,index,state.messageRetraction)
    if(!target||!mode)return
    const text=String(m.text||'')
    setEditDrafts(prev=>({...prev,[s.id]:{index,token:target.token,turnId:m.turnId,mode,original:text,text,pending:false,error:''}}))
  }
  const staleEdit=!!editDraft&&(state.replyTargets?.[editDraft.index]?.token!==editDraft.token||(!state.messageRetraction?.busy&&editMode(s.messages,editDraft.index,state.messageRetraction)!==editDraft.mode))
  async function submitEdit(asNew=false){
    const id=s?.id,d=editDraft
    if(!canEdit||!d||d.pending||staleEdit||!d.text.trim()||d.text.trim()===d.original.trim()||sendLocks.current.has(id))return
    if(d.mode==='replace'&&!asNew){
      openRetraction({sessionId:id,turnId:d.turnId,edit:{text:d.text,sourceToken:d.token}})
      await run('retractPreview',{turnId:d.turnId},message=>patchEdit(id,{error:message}))
    }else{
      sendLocks.current.add(id);patchEdit(id,{pending:true,error:''})
      try{if(await run('editAppend',{sourceToken:d.token,text:d.text},message=>patchEdit(id,{error:message})))clearEdit(id)}
      finally{sendLocks.current.delete(id);patchEdit(id,{pending:false})}
    }
  }
  async function requestRetraction(turnId){
    const row=state.messageRetraction
    if(!s||row?.turnId!==turnId||(!row.available&&!row.recovery))return
    openRetraction({sessionId:s.id,turnId})
    if(row.recovery!=='unknown')await run('retractPreview',{turnId})
  }
  useEffect(()=>{if(retractOpen&&retractOpen.sessionId!==s?.id)openRetraction(null)},[s?.id,retractOpen?.sessionId])
  function restoreImageText(value){
    if(!s||currentSession.current!==s.id||text||typeof value!=='string'||!value||value.length>24000)return
    version.current.set(s.id,(version.current.get(s.id)||0)+1)
    setDrafts(previous=>(previous[s.id]||'')===''?{...previous,[s.id]:value}:previous)
    input.current?.focus()
  }
  function candidateDraft(fullName){
    if(!s)return
    version.current.set(s.id,(version.current.get(s.id)||0)+1)
    setDrafts(previous=>{
      const current=previous[s.id]||''
      const next=current?current+'\n'+fullName:'/github '+fullName
      return next.length>24000?previous:{...previous,[s.id]:next}
    })
    input.current?.focus()
    requestAnimationFrame(()=>{const el=input.current;if(el&&document.activeElement===el)el.setSelectionRange(el.value.length,el.value.length)})
  }
  useEffect(()=>{const resize=()=>setViewportWidth(window.innerWidth);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize)},[])
  useEffect(()=>{follow.current=true;input.current?.focus();setWorkspacePanel(false);navigate(null);setTeamStore(previous=>previous.id===s?.id?previous:{id:s?.id,value:freshTeam()});setRename(null);if(narrow)collapse(true)},[s?.id])
  useEffect(()=>{if(narrow)collapse(true)},[narrow])
  useEffect(()=>{if(follow.current&&feed.current)feed.current.scrollTop=feed.current.scrollHeight},[state])
  const command=directCommand(text)
  const [failedSearch,setFailedSearch]=useState(null)
  useEffect(()=>{
    // Deletion must also forget renderer-only drafts and pending UI state
    // belonging to removed IDs. Keep every other extant conversation intact.
    const current=validSessionsRef.current
    setDrafts(previous=>pruneSessionMap(previous,current))
    setOperationView(previous=>pruneSessionMap(previous,current,true))
    setIntaking(previous=>pruneSessionMap(previous,current))
    for(const id of version.current.keys())if(!current.has(id))version.current.delete(id)
    for(const keys of [sendLocks.current,intakeLocks.current])for(const id of keys)if(!current.has(id))keys.delete(id)
    setFailedSearch(previous=>previous&&!current.has(previous.id)?null:previous)
    setLightbox(previous=>previous&&!current.has(previous.sessionId)?null:previous)
    setDocumentPreview(previous=>previous&&!current.has(previous.sessionId)?null:previous)
    setTeamConfig(previous=>previous&&!current.has(previous.sessionId)?null:previous)
    images.prune(current);documents.prune(current)
  },[validSessionKey])
  const override=command&&Object.hasOwn(engines,command[1].toLowerCase())?command[1].toLowerCase():undefined
  const graphTurn=team.auto&&team.route==='graph'
  const graphProblem=graphTurn&&(refs.length||docRefs.length||referenceDraft.entries.length||replyDraft.target||command)?'依赖调度仅用于普通文字回合，请移除附件、引用或关闭协同。':''
  const teamProblem=graphProblem||teamIssue(team,state)
  const rosterTurn=team.auto&&team.route==='roster'
  const rosterLimit=Math.min(team.limit,eligibleAgents(state).length)
  const peerTurn=rosterTurn&&team.peerCollaboration
  const imageIssue=imageSendIssue({count:refs.length,command,capability:state.imageCapability?.status,working:images.view.working,failed:images.view.failed})
  const documentIssue=documentSendIssue({count:docRefs.length,command,working:attachmentWorking,failed:documents.view.failed})
  const refIssue=referenceSendIssue(referenceDraft.entries,command,team.enabled||team.auto)
  const replyIssue=replySendIssue(replyDraft.target,command,team.enabled||team.auto)
  const queueReady=running&&state.backgroundQueueEligible===true&&!state.backgroundUserWaiting&&modelReady&&!!text.trim()&&!text.trimStart().startsWith('/')&&!command&&!refs.length&&!docRefs.length&&!referenceDraft.entries.length&&!replyDraft.target&&!team.enabled&&!team.auto&&!picker.open&&!attachmentWorking&&!imageIssue&&!documentIssue&&!refIssue&&!replyIssue&&!teamProblem&&!visibleRetract&&!state.pendingMessageEdit&&!editDraft?.pending&&!state.awaiting&&!state.approval
  async function send(){
    const id=s?.id,stamp=version.current.get(id)||0
    if(!id||(locked&&!queueReady)||state.backgroundUserWaiting||visibleRetract||state.pendingMessageEdit||editDraft?.pending||picker.open||intakeLocks.current.has(id)||images.isBusy()||documents.isBusy()||imageIssue||documentIssue||refIssue||replyIssue||graphProblem||sendLocks.current.has(id))return
    sendLocks.current.add(id)
    const clearSentText=()=>{if(validSessionsRef.current.has(id)&&(version.current.get(id)||0)===stamp)setDrafts(previous=>(previous[id]||'')===text?{...previous,[id]:''}:previous)}
    try{
    if(queueReady){
      // This is a normal, user-submitted message. The main process alone
      // owns the waiting slot and may reject it if the active turn changed.
      follow.current=true
      if(await run('send',text))clearSentText()
      return
    }
    if(command){
      if(!command[2])return
      const params={name:command[1].toLowerCase()==='github'?'github_lookup':'web_search',query:command[2],engine:override||state.searchEngine}
      setFailedSearch(null)
      if(await run('lookup',params))clearSentText()
      else if(params.name==='web_search'&&validSessionsRef.current.has(id))setFailedSearch({params,text,id:s.id})
      return
    }
    if(modelReady&&(text.trim()||refs.length||docRefs.length)&&!teamProblem){
      follow.current=true
      const tasks=team.tasks.map(row=>row.agentId?{agentId:row.agentId,task:row.task}:{model:row.model||s.model,task:row.task})
      const referenceTokens=referenceDraft.entries.map(ref=>ref.token),referenceScope=referenceDraft.binding
      const replyToken=replyDraft.target?.token,replyScope=replyDraft.binding
      const attachments={...(refs.length?{attachmentIds:refs.map(ref=>ref.id)}:{}),...(docRefs.length?{documentIds:docRefs.map(ref=>ref.id)}:{}),...(referenceTokens.length?{referenceTokens}:{}),...(replyToken?{replyToken}:{})}
      const failed=message=>{
        if(refs.length)images.notice(message||'图片发送失败，草稿已保留。')
        if(docRefs.length)documents.notice(message||'文件发送失败，草稿已保留。')
        if(referenceTokens.length)referenceDraft.fail(message||'引用发送失败，请检查选择。')
        if(replyToken)replyDraft.fail(replyScope,replyToken,message||'回复发送失败，请重新检查引用。')
      }
      if(await (team.auto?run('autoSend',graphTurn?{text,limit:team.limit,mode:'graph',budget:team.budget||128000}:rosterTurn?{text,...attachments,limit:team.limit,mode:'roster',...(peerTurn?{peerCollaboration:true}:{})}:{text,...attachments,limit:team.limit,model:team.model||s.model},failed):team.enabled?run('teamSend',{tasks,text,...attachments},failed):run('send',refs.length||docRefs.length||referenceTokens.length||replyToken?{text,...attachments}:text,failed))){
        clearSentText()
        if(referenceTokens.length)referenceDraft.consume(referenceScope,referenceTokens)
        if(replyToken)replyDraft.consume(replyScope,replyToken)
        if(currentSession.current===id)setTeam(t=>({...t,enabled:false,auto:false,peerCollaboration:false}))
      }
    }
    }finally{sendLocks.current.delete(id)}
  }
  if(!s)return <div className="loading-view"><LoaderCircle className="spin"/>正在加载会话…</div>
  const project=(state.projects||[]).find(p=>p.id===s.projectId)
  const localDeleteBusy=attachmentWorking||Object.values(intaking).some(Boolean)||sendLocks.current.size>0
  const deletionState=localDeleteBusy&&state.sessionDeletion?{...state,sessionDeletion:{...state.sessionDeletion,busy:true,blockedReason:'请等待正在提交的任务或附件处理完成。'}}:state
  const messages=s.messages||[]
  const activeBackgroundTasks=activeBackground(state),sessionBackground=backgroundRows(state).filter(t=>t.sessionId===s.id),sessionSuggestions=(state.backgroundSuggestions||[]).filter(t=>t.sessionId===s.id),sessionReceipts=studioReceiptRows(state,s.id)
  const runningAnswer=running&&!state.localBusy?messages.findLast(m=>m.role==='assistant'&&m.turnId===state.tasks.find(t=>t.id===s.id)?.runId):null
  const activeTeamMode=running?(runningAnswer?.autoLimit?'auto':runningAnswer?.team?'manual':'off'):teamMode(team)
  const full=state.permission?.mode==='full'
  return <div className={'app'+(collapsed?' sidebar-collapsed':'')+(narrow?' narrow':'')+(showDock?' browser-docked':'')+(showArtifacts?' af-docked':'')}>
    {!collapsed&&<Sidebar openTasks={openTasks} view={view} showLibrary={showLibrary} state={state} s={s} run={navRun} locked={locked} onRename={setRename} onDelete={requestDelete} localDeleteBusy={localDeleteBusy} navigate={navigate} onClose={()=>collapse(true)}/>}
    {!collapsed&&narrow&&<button className="rail-scrim" aria-label="关闭侧栏" onClick={()=>collapse(true)}/>}
    <main className={view?'show-library':!messages.length?'new-conversation':'reading-conversation'}>
      {view?<Library mode={view} state={state} run={run} focusKey={focusKey} back={conversation} toggle={()=>collapse(!collapsed)} pick={id=>navRun('select',id)} notice={text=>setFeedback({text})}/>:<>
      <header className="main-header"><button className="icon-btn sidebar-toggle" aria-label="切换侧栏" title="切换侧栏" onClick={()=>collapse(!collapsed)}><PanelLeft/></button>
        <div className="breadcrumb"><span className="context-name">{project?<Folder/>:<MessagesSquare/>}{project?.name||'聊天'}</span><ChevronRight className="crumb-divider"/><strong title={s.title}>{s.title||'新会话'}</strong></div>
        <div className="header-tools"><button type="button" id="interaction-shortcut" className={"workspace-link ix-shortcut"+(state.interaction?.computer?.target?" ix-active":"")} aria-label="浏览器与电脑" title="浏览器与电脑" onClick={()=>navigate('interaction')}><Monitor/></button>{browser?.embedded&&<button type="button" id="browser-shortcut" className={'workspace-link ix-shortcut'+(browser.open?' ix-active':'')} aria-label={showDock?'收起浏览器':browser.open?'显示浏览器':'打开浏览器'} title={showDock?'收起浏览器（保留标签）':browser.open?'显示浏览器 · '+(browser.origin||'已打开'):'打开浏览器'} aria-expanded={showDock} onClick={showDock?hideBrowser:showBrowser}><Globe2/>{browser.open&&<span>浏览器</span>}</button>}{collapsed&&<button id="task-manager" className="workspace-link" aria-label="任务管理器" onClick={()=>openTasks('active')}><Clock3/>{state.tasks.length+activeBackgroundTasks.length||''}</button>}{collapsed&&<button id="settings-open" className="workspace-link" aria-label="设置" title="设置" onClick={()=>navigate('general')}><Settings/></button>}
        {api.artifacts&&<button type="button" id="artifact-toggle" ref={artifactButton} className="workspace-link" aria-label="成果面板" title="成果面板" aria-expanded={showArtifacts} aria-controls={showArtifacts?'artifact-dock':undefined} onClick={toggleArtifacts}><PanelRight/><span>成果</span></button>}
        {s.root&&<button id="workspace-inspect" className="workspace-link" title="在工作区中搜索、查看 Git Diff" onClick={()=>setWorkspacePanel(true)}><Files/><span>工作区</span></button>}</div>
      </header>
      {(background||state.awaiting)&&!reviewing&&<div className="job-strip" role="status">
        <span>{pending.length?pending.length+' 项待审批':state.tasks.length+' 个会话运行中'} · {original?.title}</span>
        <button id="return-job" onClick={()=>visit(original)}>{original?.approvalId?'查看审批':'返回任务'}</button>
        <button onClick={()=>openTasks(pending.length?'pending':'active')}>管理任务</button>
      </div>}
      {state.warning&&<div className="top-warning"><AlertCircle/>{state.warning}</div>}
      <div className={'conversation-stage'+(drop.over?' mf-drop-active':'')} key={s.id} data-drop-session={s.id} {...drop.props}>
        {drop.over&&<div className="mf-drop-overlay" role="status"><Paperclip/>松开添加附件</div>}
        <section className="feed" ref={feed} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<90}}>
        {!messages.length?<div className="welcome"><h1>{project?'在'+project.name+'中开始':'有什么想一起做的？'}</h1>
          {s.root&&<div className="welcome-suggestions">{[[BookOpen,'了解项目','请阅读当前工作空间，概括项目结构、技术栈和启动方式。'],[CodeXml,'审查代码','请审查项目中潜在的问题，按严重程度列出文件位置和建议。'],[Files,'整理文档','请阅读项目文档，提出整理方案，先不要改动文件。']].map(([Icon,label,prompt])=>
            <button key={label} onClick={()=>{draft(prompt);input.current?.focus()}}><Icon/>{label}<ArrowRight/></button>)}</div>}
        </div>:<div className="thread">{messages.map((m,i)=>{
          const failed=m.role==='user'&&!!(m.attachments?.length||m.documents?.length||m.references?.length||m.reply)&&messages[i+1]?.role==='assistant'&&messages[i+1].turnId===m.turnId&&['failed','interrupted'].includes(messages[i+1].runState)
          return <Message backgroundItems={m.role==='assistant'?sessionReceipts.filter(t=>t.originTurnId===m.turnId):[]} suggestions={m.role==='assistant'?sessionSuggestions.filter(t=>t.originTurnId===m.turnId):[]} key={s.id+':'+(m.id||i)} m={m} studioImages={m.role==='assistant'?(state.studioArtifacts||[]).filter(x=>x.turnId===m.turnId):[]} onEditStudio={editStudioImage} studioEditBlocked={s.recoveryAvailable||!state.imageStudio?.enabled} working={running&&!state.localBusy&&i===messages.length-1} changes={s.changes||[]} locked={locked} run={run} turnKey={s.id+':'+(m.turnId||m.id||i)} view={operationView} setView={setView} onBrowserLink={browser?.embedded?browserLink:undefined} browserLinkAllowed={canNavigateBrowser} sessionId={s.id} onCandidate={candidateDraft} draftLength={text.length} reuseImage={images.reuse} previewImage={previewImage} reuseDocument={documents.reuse} previewDocument={previewDocument} attachmentBlocked={attachmentWorking} restoreImageText={restoreImageText} failedImageTurn={failed} messageIndex={i} replyTarget={state.replyTargets?.[i]} onReply={selectReply} jumpReply={jumpReply} canReselect={failed&&!!state.replyTargets?.[m.reply?.index]} retraction={m.role==='user'&&m.turnId&&state.messageRetraction?.turnId===m.turnId?state.messageRetraction:null} onRetract={requestRetraction} onEdit={selectEdit} editBlocked={!canEdit||!!editDraft} editor={editDraft?.index===i&&m.role==='user'?{edit:editDraft,onChange:text=>patchEdit(s.id,{text,error:''}),onCancel:()=>clearEdit(s.id),onSubmit:()=>submitEdit(),onAppend:()=>submitEdit(true),disabled:!canEdit,stale:staleEdit}:null} latestGraph={i===messages.length-1&&!refs.length&&!docRefs.length&&!referenceDraft.entries.length&&!replyDraft.target}/>
        })}</div>}
      </section>
      <div className="bottom">
        {state.backgroundUserWaiting&&<div className="bg-user-waiting" role="status"><Clock3 aria-hidden="true"/>消息等待发送</div>}
        <BackgroundShelf key={s.id} tasks={sessionBackground.filter(t=>t.phase==='running')} jump={t=>{const target=feed.current?.querySelector('[data-bg-task="'+CSS.escape(t.id)+'"]');if(target){follow.current=false;target.scrollIntoView({block:'center'});target.querySelector('button')?.focus({preventScroll:true})}}}/>
        {inlineReview&&!showDock&&review}
        {!showDock&&browser?.siteRead&&<button className="site-read" onClick={()=>run('revokeSiteRead',browser.siteRead)}>撤销本轮读取 · {browser.siteRead.origin}</button>}
        {s.recoveryAvailable&&<div className="resume-notice" role="status"><span><AlertCircle/>上次任务中断，已执行操作不会自动重试。</span><button id="resume" disabled={locked||!modelReady} onClick={()=>run('continue')}>继续上次任务</button></div>}
        {state.pendingMessageEdit&&<PendingMessageEdit key={state.pendingMessageEdit.id} pending={state.pendingMessageEdit} blocked={locked||attachmentWorking||state.messageRetraction?.busy} run={run}/>}
        {state.messageRetraction?.recovery&&<div className="resume-notice" role="status"><span><AlertCircle/>上次撤回结果需要核对。</span><button id="retract-recovery" onClick={()=>requestRetraction(state.messageRetraction.turnId)}>核对结果</button></div>}
        {state.changeNotice&&<div className="change-notice" role="status">{state.changeNotice}</div>}
        <div className={'composer'+(full?' composer-elevated':'')+(drop.over?' mf-dropping':'')}>
          {(refs.length>0||docRefs.length>0||images.view.note||documents.view.note)&&<div className="composer-attachments">
            <ImageDraft key={s.id} refs={refs} sessionId={s.id} images={images} preview={previewImage} blocked={attachmentWorking}/>
            <DocumentDraft key={s.id+':documents'} refs={docRefs} documents={documents} preview={previewDocument} blocked={attachmentWorking}/>
          </div>}
          <AttachmentNotice images={refs} documents={docRefs} capability={state.imageCapability} command={command} team={team.enabled||team.auto}/>
          <ReplyDraft draft={replyDraft} issue={replyIssue} jump={jumpReply}/>
          <ReferenceDraftChips draft={referenceDraft} issue={refIssue} blocked={false}/>
          <SkillSelection skills={state.skills} locked={locked} onOpen={()=>navigate('skills')}/>
          {!locked&&(team.enabled||team.auto)&&<div className="team-chip team-compact-note" role="status">
            {teamProblem?<button type="button" className="team-config-needed" onClick={openTeamSettings}><AlertCircle/>{teamProblem}<Settings/></button>:<span>{graphTurn?'依赖调度 · '+(team.budget||128000)/1000+'K Token · ':peerTurn?'成员联调 · ':rosterTurn?'按能力分工 · ':''}{team.auto?'最多 '+(rosterTurn||graphTurn?rosterLimit:team.limit):'2'} 名助手 · 额外计费</span>}
          </div>}
          {!refs.length&&!docRefs.length&&!referenceDraft.entries.length&&!replyDraft.target&&!attachmentWorking&&!images.view.failed&&!documents.view.failed&&!locked&&failedSearch?.id===s.id&&failedSearch.text===text&&<button className="command-tip" onClick={()=>run('openSearchPage',failedSearch.params)}>在浏览器中用{engines[failedSearch.params.engine].label}搜索</button>}
          {!refs.length&&!docRefs.length&&!referenceDraft.entries.length&&!replyDraft.target&&command&&<div className="command-tip">发送至 {command[1].toLowerCase()==='github'?'GitHub（项目名或 owner/repo）':engines[override||state.searchEngine].label+'（公开关键词）'} · 不调用模型，请勿输入私密信息</div>}
          <div className="prompt-entry" ref={picker.wrapper}>
            <PromptPicker picker={picker} inline={window.innerHeight<650}/>
            <textarea ref={input} maxLength={24000} rows="2" value={text} aria-label="输入消息" placeholder="描述任务，/ 技能与命令，@ 引用项目文件…" {...picker.fieldProps} onPaste={images.paste}
              onKeyDown={e=>{if(picker.key(e))return;if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();send()}}}/>
          </div>
          <footer className="composer-controls">
            <ImagePicker images={images} blocked={attachmentWorking} intake={ingestMixed}/>
            <DocumentPicker documents={documents} blocked={attachmentWorking} intake={ingestMixed}/>
            {api.capture&&<button className="icon-btn media-shot-trigger" data-testid="snapshot-open" type="button" title="截图" aria-label="截图" aria-haspopup="dialog" disabled={locked||attachmentWorking} onClick={()=>setSnapshotOwner(mediaScope)}><ScanLine/></button>}
            <button id="folder" className="composer-folder" disabled={locked} title={s.root||'选择本地工作空间'} onClick={()=>run('folder')}><FolderOpen/><span>{s.automatic?'默认目录':project?.name||(s.root?s.root.split('\\').pop():'选择项目')}</span><ChevronDown className="tiny"/></button>
            {s.automatic&&<button aria-label="打开会话目录" title="打开会话目录" className="icon-btn detach" disabled={locked} onClick={()=>run('openChatDirectory')}><ExternalLink/></button>}
            {s.root&&!s.automatic&&<button aria-label="切换到默认目录" className="icon-btn detach" title="切换到默认目录" disabled={locked} onClick={()=>run('detach')}><X/></button>}
            <ComposerTools state={state} s={s} project={project} run={run} activeMode={activeTeamMode} chooseMode={chooseTeamMode} openSettings={openTeamSettings} openContext={()=>navigate('context')}/>
            {queueReady&&<button type="button" className="primary bg-queue-send" data-bg-queue-send="" title="发送消息（当前回复结束后处理）" aria-label="发送消息" onClick={send}><ArrowUp aria-hidden="true"/></button>}
            <button id="send" className="primary" title={running?(state.stopping?'正在停止':'停止当前回复'):'发送'} aria-label={running?((state.backgroundQueueEligible||state.backgroundUserWaiting||sessionBackground.some(t=>t.phase==='running'))?'停止当前回复':'停止任务'):'发送消息'} disabled={state.stopping||(!locked&&(!!state.backgroundUserWaiting||!!state.pendingMessageEdit||!!editDraft?.pending||!(modelReady||command)||(!text.trim()&&!refs.length&&!docRefs.length)||!!imageIssue||!!documentIssue||!!refIssue||!!replyIssue||!!graphProblem||picker.open||!!command&&!command[2]||!command&&!!teamProblem))} onClick={()=>running?run('stopTask',{id:s.id,runId:state.tasks.find(t=>t.id===s.id)?.runId}):send()}>{running?<Square/>:<ArrowUp/>}</button>
          </footer>
        </div>
        {(!modelReady||full||(!s.root&&!s.projectId&&state.permission?.configuredMode==='full'))&&<div className={'composer-hint'+(full?' elevated':'')} role="status"><ShieldCheck/>{!modelReady?'无可用模型，请刷新目录或检查令牌分组。':full?'常规文件变更和开发命令自动批准，高风险操作仍需确认。':s.recoveryAvailable?'恢复期间按默认权限执行。':'请使用新会话启用默认目录。'}</div>}
      </div></div></>}
      {feedback&&<div className="library-feedback" role="status"><CheckCircle2/>{feedback.text}{feedback.link&&<button onClick={()=>showLibrary('archive')}>查看归档</button>}<button aria-label="关闭提示" onClick={()=>setFeedback(null)}><X/></button></div>}
    </main>
    {snapshotOpen&&<SnapshotComposer key={mediaScope} sessionId={s.id} onClose={()=>{setSnapshotOwner(null);requestAnimationFrame(()=>document.querySelector('[data-testid="snapshot-open"]')?.focus({preventScroll:true}))}} onAttach={async file=>{
      if(mediaRef.current!==mediaScope||file.type!=='image/png')return false
      const bytes=new Uint8Array(await file.arrayBuffer())
      try{
        if(mediaRef.current!==mediaScope)return false
        const result=await api.capture.attach(s.id,{mime:'image/png',bytes})
        if(result?.error)throw Error(result.error)
        return mediaRef.current===mediaScope
      }finally{bytes.fill(0)}
    }}/>}
    {showDock&&<BrowserDock review={inlineReview?review:null} key={state.active} state={state} run={run} onHide={hideBrowser} onSettings={()=>navigate('interaction')}/>}
    {showArtifacts&&<ArtifactDock key={artifactScope} sessionId={s.id} canPick={!!s.root&&!s.recoveryAvailable} canEditStudio={!locked&&!s.recoveryAvailable&&!!state.imageStudio?.enabled} overlay={viewportWidth<1000} close={closeArtifacts} onEditImage={editStudioImage}/>}
    {taskTab&&<TaskCenter renderBackground={task=><BackgroundManagerRow key={task.id} task={task} state={state} visit={visit} run={run}/>} state={state} tab={taskTab} choose={openTasks} close={()=>openTasks(null)} visit={visit} run={run}/>}
    {!inlineReview&&review}
    
    {workspacePanel&&<WorkspaceInspector state={state} run={run} close={()=>setWorkspacePanel(false)}/>}
    {page&&<SettingsPage page={page} navigate={navigate} close={()=>navigate(null)} session={s} state={page==='archive'?deletionState:state} run={run} team={team} setTeam={setTeam} onOpenBrowser={showBrowser}>
      {page==='mcp'&&!!state.tasks.length&&<p>任务期间暂停管理连接。当前会话有 {state.mcp.length} 项服务配置。</p>}
      {page==='mcp'&&!state.tasks.length&&<McpPanel state={state} run={run} project={!!s.root} close={()=>navigate(null)}/>}
      {page==='skills'&&<SkillsManager state={state} run={run} close={()=>navigate(null)}/>}
      {page==='account'&&!!state.tasks.length&&<p>任务结束后可刷新账单和切换登录。</p>}
      {page==='account'&&!state.tasks.length&&<Wallet state={state} run={run} close={()=>navigate(null)}/>}
    </SettingsPage>}
    {visibleImage&&<ImageLightbox key={visibleImage.sessionId+':'+visibleImage.ref.id} sessionId={visibleImage.sessionId} item={visibleImage} close={()=>setLightbox(null)}/>}
    {visibleDocument&&<DocumentPreview key={visibleDocument.sessionId+':'+visibleDocument.ref.id} sessionId={visibleDocument.sessionId} item={visibleDocument} close={()=>setDocumentPreview(null)}/>}
    {visibleTeamConfig&&<TeamConfigDialog key={visibleTeamConfig.sessionId+':'+visibleTeamConfig.mode} mode={visibleTeamConfig.mode} close={()=>setTeamConfig(null)} configure={configureTeam}/>}
    {rename&&<RenameDialog target={rename} run={run} close={()=>setRename(null)}/>}
    {visibleDelete&&<PermanentDeleteDialog key={visibleDelete.id} target={visibleDelete} state={deletionState} run={navRun} close={()=>setDeletion(null)}/>}
    {visibleRetract&&<RetractionDialog key={visibleRetract.sessionId+':'+visibleRetract.turnId} sessionId={visibleRetract.sessionId} turnId={visibleRetract.turnId} state={state} run={run} edit={visibleRetract.edit} finish={()=>clearEdit(visibleRetract.sessionId)} onEditError={error=>patchEdit(visibleRetract.sessionId,{error})} close={()=>openRetraction(null)}/>}
    <TaskProgressNotices state={state} run={run} visit={visit}/>
  </div>
}
function App(){
  const [state,set]=useState(),[err,error]=useState('')
  const timer=useRef()
  function accept(next){set(previous=>previous&&Number.isFinite(previous.revision)&&Number.isFinite(next?.revision)&&previous.revision>next.revision?previous:next)}
  async function run(type,value,onError){
    try{
      const r=await api.invoke(type,value,state?.active)
      if(r.error)throw Error(r.error)
      accept(r.state);error('');return true
    }catch(e){error(e.message);if(typeof onError==='function')onError(e.message);clearTimeout(timer.current);timer.current=setTimeout(()=>error(''),5500);return false}
  }
  useEffect(()=>{run('state');return api.subscribe(accept)},[])
  return <><div className="drag"/>{state&&(state.logged?<Desktop key={state.rendererScope||(state.account?'account:'+state.account:'api-key')} state={state} run={run}/>:<Login local={state.local} run={run} device={state.device} warning={state.warning}/>)}
    {err&&<div className="toast">{err}</div>}</>
}
createRoot(document.getElementById('root')).render(<App/>)

