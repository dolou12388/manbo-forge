import {useRouteMotion} from './route-motion.mjs'
import {memberPreview} from './thread-index.mjs'
import React,{useEffect,useRef,useState} from 'react'
import {Activity,ShieldCheck,ChevronRight,X,Clock3,CheckCircle2,CircleAlert,LoaderCircle,GitBranch,Square,CalendarClock} from 'lucide-react'
import {backgroundRows,activeBackground} from './background-view.jsx'
import {SchedulePanel} from './schedules.jsx'
import {MessagesSquare} from 'lucide-react'
import {phaseLabel,peerLabel,PeerTranscript,PeerRounds} from './peer-transcript.jsx'

function TaskTime({start}){
  const [now,tick]=useState(Date.now)
  useEffect(()=>{const t=setInterval(()=>tick(Date.now()),1000);return()=>clearInterval(t)},[])
  const sec=Math.max(0,Math.floor((now-start)/1000))
  return <time>{Math.floor(sec/60)}:{String(sec%60).padStart(2,'0')}</time>
}
export function TaskLinks({state,open}){
  const count=state.tasks.length+activeBackground(state).filter(t=>t.waitMode!=='background').length
  const pending=state.tasks.filter(t=>t.approvalId).length
  const enabled=(state.schedules||[]).filter(t=>t.enabled).length
  return <div className="task-links">
    <button id="task-manager" onClick={()=>open('active')}><Activity/>任务管理器{count>0&&<b>{count}</b>}</button>
    <button id="approval-center" onClick={()=>open('pending')}><ShieldCheck/>审批中心{pending>0&&<b className="pending-count">{pending}</b>}</button>
    <button id="scheduled-tasks" onClick={()=>open('scheduled')}><CalendarClock/>定时任务{enabled>0&&<b>{enabled}</b>}</button>
  </div>
}
export function TaskCenter({state,tab,choose,close,visit,run,renderBackground}){
  const ref=useRouteMotion('tasks:'+tab,{enter:true})
  useEffect(()=>{const d=ref.current;d.showModal();return()=>d.close()},[])
  const pending=state.tasks.filter(t=>t.approvalId)
  const live=activeBackground(state)
  // The waiting process still belongs to the original SDK turn. Represent it
  // once, not as another independent job using a second concurrency slot.
  const waiting=live.filter(t=>t.waitMode==='background')
  const lists={active:state.tasks.filter(j=>!waiting.some(t=>t.sessionId===j.id&&t.originTurnId===j.runId)),pending,recent:state.recentTasks,scheduled:state.schedules||[]}
  const rows=lists[tab]
  const bg={active:live,recent:backgroundRows(state).filter(t=>t.phase!=='running'&&t.waitMode!=='background').sort((a,b)=>(b.finishedAt||0)-(a.finishedAt||0)),pending:[],scheduled:[]}
  const titles={active:'进行中',pending:'待审批',recent:'最近结束',scheduled:'定时任务'}
  const history=tab==='recent'
  return <dialog ref={ref} className={'tasks-dialog'+(tab==='scheduled'?' schedule-dialog':'')} aria-label="任务管理器" onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>{tab==='pending'?'审批中心':'任务管理器'}</h2><button className="icon-btn" onClick={close} aria-label="关闭任务管理器"><X/></button></header>
    <div className="task-tabs">{Object.keys(lists).map(k=><button key={k} id={'task-tab-'+k} aria-pressed={tab===k} onClick={()=>choose(k)}>{titles[k]} <span>{lists[k].length+bg[k].length}</span></button>)}</div>
    {tab!=='scheduled'&&<div className="task-scroll">
      {!rows.length&&!bg[tab].length&&<div className="no-tasks">{tab==='pending'?<ShieldCheck/>:<Activity/>}<p>{tab==='pending'?'没有等待审批的请求':history?'还没有结束的任务':'当前没有运行中的任务'}</p></div>}
      {renderBackground&&bg[tab].map(renderBackground)}
      {rows.map(t=><section key={t.runId} data-task={t.id}>
        <div className="task-origin"><span>{state.projects.find(p=>p.id===t.projectId)?.name||'独立聊天'} · {t.model}</span>
          {history?<span>{new Date(t.startedAt).toLocaleString('zh-CN')}</span>:<TaskTime start={t.startedAt}/>}</div>
        <div className="task-line"><strong>{t.title}</strong><span className={t.approvalId?'waiting':''}>{t.status}</span></div>
        {t.prompt&&t.title!==t.prompt&&<p className="task-caption">{t.prompt}</p>}
        {t.approvalId&&<div className="task-request"><ShieldCheck/>{t.request}</div>}
        {!!t.children?.length&&<TeamProgress compact live={!history} rows={t.children} stop={index=>run('stopAssistant',{id:t.id,turnId:t.runId,index})}/>}
        <footer>{!history&&<button disabled={t.stopping} data-task-stop={t.id} onClick={()=>run('stopTask',{id:t.id,runId:t.runId})}><Square/>停止</button>}
          <button className={t.approvalId?'primary':''} data-task-view={t.id} onClick={()=>visit(t)}>{t.approvalId?'查看审批':'打开会话'}<ChevronRight/></button>
        </footer>
      </section>)}
    </div>}
    <div className="task-scroll schedule-scroll" hidden={tab!=='scheduled'}><SchedulePanel state={state} run={run} visit={visit} visible={tab==='scheduled'}/></div>
    <div className="task-foot">{tab==='scheduled'?'仅应用运行、账号登录且电脑唤醒时触发；需审批的操作仍须确认，错过不补跑。':<>运行中 {state.tasks.length} / {state.taskLimit} 个主会话{live.some(t=>t.waitMode!=='background')?' · '+live.filter(t=>t.waitMode!=='background').length+' 个独立后台任务':''} · 退出应用会停止任务</>}</div>
  </dialog>
}
function TeamIcon({status}){
  const Icon=status==='待保存'||status==='分析中'||status==='进行中'||status==='汇总中'?LoaderCircle:
    status==='已完成'?CheckCircle2:status==='等待中'?Clock3:
    ['未保存','失败','超时','已拦截','已中断','文件冲突','预算已达','依赖未完成'].includes(status)?CircleAlert:Square
  return <Icon aria-hidden="true" className={Icon===LoaderCircle?'spin':''}/>
}

function CompactTeam({rows,stop,live}){
  return <div className="team-progress team-compact">
    <div className="team-header"><GitBranch/>子代理<span>{rows.filter(r=>r.status==='已完成').length} / {rows.length} 完成</span></div>
    {rows.map((r,i)=><details key={i}>
      <summary><TeamIcon status={r.status}/><strong>{r.name}</strong><small>{r.model}</small><span>{r.status}</span><ChevronRight/></summary>
      {r.capability&&<p className="tw-capability">擅长：{r.capability}</p>}
      <p>{r.task}</p>
      {live&&r.status==='分析中'&&<button className="stop-assistant" onClick={()=>stop(i)}>停止{r.name}</button>}
    </details>)}
  </div>
}

const mainStates={succeeded:'已完成',failed:'失败',interrupted:'已中断',stopped:'已停止',cancelled:'已停止'}
const readNames={read_file:'读取文件',list_files:'查看目录',search_files:'搜索文件',git_diff:'查看差异'}
function readPreview(r){
  try{const a=JSON.parse(r.args);return [a.path,a.query,a.pattern].filter(s=>typeof s==='string'&&s.length).join(' · ')||''}
  catch{return ''}
}
function MemberEvidence({record,sources}){
  if(!record||!['available','unavailable'].includes(record.status))return null
  const declared=record.status==='available'&&Array.isArray(record.ids)?[...new Set(record.ids.slice(0,12))]:[]
  const valid=declared.filter(id=>sources.some(source=>source.id===id))
  return <p className="tw-evidence" role="note">{valid.length?'主 Agent 提供资料：'+valid.join('、')+'。助手未独立联网核验。':'本轮没有已匹配的调研资料，结论需核实。'}{valid.length>0&&valid.length<declared.length?' 部分编号未匹配。':''}</p>
}
function TeamWorkspace({rows,model,stop,answer,live,researchSources=[],retryGraph}){
  const [open,setOpen]=useState(false),[pick,setPick]=useState(null)
  const uid=React.useId(),tabs=useRef(null)
  const running=rows.filter(r=>r.status==='分析中').length
  const working=rows.filter(r=>r.status==='分析中'||r.status==='等待中').length
  const done=rows.filter(r=>r.status==='已完成').length
  const peers=!!answer?.peerCollaboration
  const graph=answer?.graph
  const peerStatus=peers?peerLabel(answer.peerStatus):''
  const aligning=peers&&['reply','review'].includes(answer.peerStatus)
  const mainStatus=live?(aligning?'联调中':working?'进行中':'汇总中'):(mainStates[answer?.runState]||(answer?.error?'失败':answer?.text?'已回复':'已结束'))
  const firstActive=rows.findIndex(r=>r.status==='分析中')
  const defaultTab=graph?-1:peers&&(answer.peerMessages?.length||!rows.length)?-2:firstActive<0?0:firstActive
  const selected=pick===null||pick>=rows.length?defaultTab:pick
  const isMain=selected===-1,isPeer=selected===-2,row=rows[selected]
  const reads=Array.isArray(row?.reads)?row.reads:[]
  const legend=[peerStatus,running&&!aligning?running+' 位分析中':'',rows.length?done+' / '+rows.length+' 完成':'',
    ...Object.entries(rows.reduce((a,r)=>{if(!['分析中','等待中','已完成'].includes(r.status))a[r.status]=(a[r.status]||0)+1;return a},{})).map(([s,n])=>n+' '+s)
  ].filter(Boolean).join(' · ')
  function toggle(){if(!open&&pick===null)setPick(selected);setOpen(!open)}
  function goToAnswer(e){
    const target=e.currentTarget.closest('.answer')?.querySelector(':scope > .message-text,:scope > .search-output')
    if(!target)return
    setOpen(false)
    requestAnimationFrame(()=>{target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'})})
  }
  function navigate(e,i){
    const ids=[...(answer?.backgroundTeamId?[]:[-1]),...(peers?[-2]:[]),...rows.map((_,n)=>n)],pos=ids.indexOf(i)
    const next=e.key==='Home'?ids[0]:e.key==='End'?ids.at(-1):
      ['ArrowDown','ArrowRight'].includes(e.key)?ids[(pos+1)%ids.length]:
      ['ArrowUp','ArrowLeft'].includes(e.key)?ids[(pos+ids.length-1)%ids.length]:null
    if(next===null)return
    e.preventDefault();setPick(next);tabs.current?.querySelector('[data-member="'+next+'"]')?.focus()
  }
  const branch=(i,name,status)=>(
    <button key={i} type="button" role="tab" aria-selected={selected===i} aria-controls={uid+'-panel'}
      id={uid+'-member-'+i} tabIndex={selected===i?0:-1} data-member={i}
      onClick={()=>setPick(i)} onKeyDown={e=>navigate(e,i)} title={name+' · '+status}>
      {i===-2?<MessagesSquare aria-hidden="true"/>:i<0?<GitBranch aria-hidden="true"/>:<TeamIcon status={status}/>}
      <span className="tw-name">{name}</span><span className="tw-status">{status}</span>
    </button>)
  const preview=answer?.backgroundTeamId&&!live&&!open&&done>0&&!rows.some(r=>['分析中','等待中','待保存'].includes(r.status))
  return <>
    {preview&&<section className="tw-preview" aria-label="后台分工报告摘录">
      <strong>报告摘录</strong>
      {rows.map((r,i)=><p key={i}><b>{r.name||'助手 '+(i+1)}</b> {memberPreview(r)}</p>)}
    </section>}
    <details className="team-progress tw-shell" open={open}>
    <summary className="tw-launch" aria-expanded={open} onClick={e=>{e.preventDefault();toggle()}}>
      <GitBranch aria-hidden="true"/><strong>子代理</strong><span className="tw-legend">{legend}</span>
      <ChevronRight aria-hidden="true" className="tw-chevron"/>
    </summary>
    {open&&<div className="tw-layout">
      <div className="tw-tabs" ref={tabs} role="tablist" aria-label="子代理">
        {!answer?.backgroundTeamId&&branch(-1,'主 Agent',mainStatus)}
        {peers&&branch(-2,'联调记录',peerStatus)}
        {rows.map((r,i)=>branch(i,(r.taskId?r.taskId+' · ':'')+r.name,r.status))}
      </div>
      <div key={selected} className="tw-pane" id={uid+'-panel'} role="tabpanel" tabIndex={0} aria-labelledby={uid+'-member-'+selected}>
        {isPeer?<PeerTranscript data={answer} live={live}/>:<>
        <div className="tw-meta"><span>{isMain?'主 Agent · 汇总':'只读助手'}</span><span>{(isMain?model:row.model)||'未记录模型'}</span><span>{isMain?mainStatus:row.status}</span>{!isMain&&phaseLabel(row.phase)&&<span>{phaseLabel(row.phase)}</span>}</div>
        {isMain?<>{graph&&<GraphSummary rows={rows} graph={graph} retry={retryGraph} live={live} answer={answer}/ >}{answer?.text?<button type="button" className="tw-jump" onClick={goToAnswer}>查看本轮主回复<ChevronRight/></button>:
            <p className="tw-empty">{live?'正在汇总…':'本轮没有主回复。'}</p>}
        </>:<>
          {row.capability&&<p className="tw-capability">擅长：{row.capability}</p>}
          <h3>{row.task||row.name}</h3>
          {row.taskId&&<div className="tw-graph-meta"><span>{roleLabels[row.role]||row.role} · {row.taskId}</span>{row.dependsOn?.length>0&&<span>依赖 {row.dependsOn.join('、')}</span>}{row.reused&&<span>复用报告</span>}{row.writes?.length>0&&<small>拟改 · {row.writes.join('、')}</small>}{row.conflicts?.length>0&&<small className="tw-graph-conflict">冲突 · {row.conflicts.join('、')}</small>}{row.allocation&&<small>预算 {row.allocation.toLocaleString()} · 已报告 {row.budget?row.budget.providerTokens.toLocaleString():'未结算'} Token{row.budget?.unknownRequests?' · '+row.budget.unknownRequests+' 次用量未知':''}</small>}</div>}
          {answer?.backgroundTeamId&&row.budget&&<p className="tw-capability">模型请求 {row.budget.requests} 次 · 本地预算已预留 {row.budget.reserved.toLocaleString()} / {row.allocation.toLocaleString()} Token · 服务端已报告 {row.budget.providerTokens.toLocaleString()} Token{row.budget.unknownRequests>0?'（另有 '+row.budget.unknownRequests+' 次用量未知）':''}</p>}
          {!reads.length&&row.status==='已完成'&&<p className="tw-capability">本次未调用项目读取工具</p>}
          <MemberEvidence record={row.researchEvidence} sources={researchSources}/>
          {row.status==='预算已达'?<p className="tw-empty">本地预算不足，助手未提交报告。已发生的用量以服务端为准。</p>:row.result?<div className="tw-report-wrap"><h4>{peers?'最近一次报告':'报告'}</h4><p className="tw-report">{row.result}</p></div>:
            <p className="tw-empty">{row.status==='分析中'?'分析中…':row.status==='等待中'?'等待开始':row.status==='待保存'?'正在保存分工结果…':row.status==='未保存'?'报告未保存，请核对用量。':'未返回报告'}</p>}
          <PeerRounds row={row}/>
          {reads.length>0&&<details className="tw-reads"><summary><ChevronRight/>只读操作 <b>{reads.length}</b></summary>
            <ol>{reads.map((r,i)=><li key={i}><details className="tw-read"><summary><span>{readNames[r.name]||r.name}</span><code>{readPreview(r)||r.name}</code></summary>
              <pre>{r.name}{r.args?' '+r.args:''}</pre></details></li>)}</ol></details>}
          {live&&row.status==='分析中'&&stop&&<button type="button" className="stop-assistant tw-stop" onClick={()=>stop(selected)}><Square/>停止{row.name}</button>}
        </>}</>}
      </div>
    </div>}
  </details></>
}
const roleLabels={design:'设计',implement:'实施方案',verify:'验证方案',review:'审查',analysis:'分析'}
function GraphSummary({rows,graph,retry,live,answer}){
  const receipts=[graph.leaderReceipt,...rows.map(r=>r.budget)].filter(Boolean),reserved=receipts.reduce((a,r)=>a+r.reserved,0),known=receipts.reduce((a,r)=>a+r.providerTokens,0),unknown=receipts.reduce((a,r)=>a+r.unknownRequests,0)
  return <section className="tw-graph" aria-label="依赖任务与Token预算"><div className="tw-graph-budget"><b>Token 预算 {graph.budget.toLocaleString()}</b><span>{reserved.toLocaleString()} 已预留</span><span>{known.toLocaleString()} 已报告{unknown?' · '+unknown+' 次用量未知':''}</span></div><progress max={graph.budget} value={Math.min(reserved,graph.budget)}/>{graph.error&&<p className="tw-graph-conflict" role="status">{graph.error}</p>}<ol>{rows.map(row=><li key={row.taskId}><TeamIcon status={row.status}/><b>{row.taskId} · {roleLabels[row.role]||row.role}</b><span>{row.name}</span><small>{row.dependsOn?.length?'依赖 '+row.dependsOn.join('、'):'独立任务'}</small><em>{row.status}{row.reused?' · 复用':''}</em></li>)}</ol>{!live&&retry&&answer.runState==='succeeded'&&graph.status==='partial'&&!graph.leaderChanged&&<button className="tw-jump" type="button" data-graph-retry onClick={retry}>重试未完成<ChevronRight/></button>}</section>
}
export function TeamProgress({rows,stop,model,answer,live=false,compact=false,researchSources,retryGraph}){
  if(!rows?.length&&(compact||!answer?.peerCollaboration&&!answer?.graph||answer.peerStatus==='not-used'))return null
  rows=rows||[]
  return compact?<CompactTeam rows={rows} stop={stop} live={live}/>:<TeamWorkspace rows={rows} model={model} stop={stop} answer={answer} live={live} researchSources={researchSources} retryGraph={retryGraph}/>
}
