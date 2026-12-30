import React,{useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {Activity,CheckCircle2,ChevronDown,ChevronRight,CircleAlert,Clock3,Layers,LoaderCircle,Square} from 'lucide-react'

const phases={running:'运行中',completed:'已完成',failed:'失败',unknown:'结果待确认',cancelled:'已停止'}
const events={pending:'等待总结',dispatching:'正在总结',delivered:'已总结',failed:'总结失败',unknown:'总结待确认'}
export const backgroundRows=state=>Array.isArray(state?.backgroundTasks)?state.backgroundTasks:[]
export const activeBackground=state=>backgroundRows(state).filter(t=>t.phase==='running')
export function studioReceiptRows(state,sessionId){
  if(!sessionId||sessionId!==state?.active)return []
  const byId=new Map(backgroundRows(state).filter(t=>t.sessionId===sessionId).map(t=>[t.id,t]))
  // Join private receipts only to their exact origin, never by call number alone.
  for(const [kind,list] of [['image',state.studioTaskReceipts],['terminal',state.terminalTaskReceipts]]){
    if(!Array.isArray(list))continue
    for(const t of list){
      const id=t?.taskId??t?.id
      if(!id||t.sessionId!==sessionId||(t.id&&t.id!==id)||(t.kind&&t.kind!==kind))continue
      const base=byId.get(id)
      if(base&&((base.kind||'image')!==kind||base.originTurnId!==t.originTurnId||base.toolCallId!==t.toolCallId))continue
      byId.set(id,{...base,...t,id,kind})
    }
  }
  return [...byId.values()]
}
export {receiptForTool} from './task-outcome.mjs'

export function Elapsed({task}){
  const live=task.phase==='running'
  const [now,tick]=useState(Date.now)
  useEffect(()=>{if(!live)return;const timer=setInterval(()=>tick(Date.now()),1000);return()=>clearInterval(timer)},[live])
  const end=live?now:task.finishedAt
  if(!Number.isFinite(end)||!Number.isFinite(task.startedAt))return null
  const seconds=Math.max(0,Math.floor((end-task.startedAt)/1000))
  return <time aria-label={'用时 '+seconds+' 秒'}>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</time>
}

function useGuardedAction(){
  const lock=useRef(false),[pending,setPending]=useState(false)
  return [pending,async action=>{
    if(lock.current)return
    lock.current=true;setPending(true)
    try{await action()}finally{lock.current=false;setPending(false)}
  }]
}

export function BackgroundSuggestion({item,run}){
  const [pending,once]=useGuardedAction()
  const choose=accept=>once(()=>run('backgroundSuggestion',{id:item.id,accept}))
  return <div className="bg-suggestion" data-bg-suggestion={item.id}>
    <span><Clock3 aria-hidden="true"/><span><strong>{item.label}</strong>预计耗时较长，建议后台执行。</span></span>
    <div><button type="button" className="bg-secondary" disabled={pending} data-bg-keep={item.id} onClick={()=>choose(false)}>保持前台</button>
      <button type="button" className="bg-primary" disabled={pending} data-bg-accept={item.id} onClick={()=>choose(true)}>接受建议</button></div>
  </div>
}

function TerminalLog({output,truncated,live}){
  const panel=useRef(null),body=useRef(null),follow=useRef(true)
  const tail=()=>{if(body.current)body.current.scrollTop=body.current.scrollHeight}
  useLayoutEffect(()=>{if(panel.current?.open&&follow.current)tail()},[output])
  return <details className="bg-terminal-log" ref={panel} onToggle={e=>{if(e.currentTarget.open){follow.current=true;tail()}}}>
    <summary>{live?'实时输出':'命令输出'}{truncated&&<small>仅保留最近部分</small>}</summary>
    <pre dir="ltr" tabIndex={0} aria-label="终端输出" ref={body} onScroll={e=>{const p=e.currentTarget;follow.current=p.scrollHeight-p.clientHeight-p.scrollTop<=3}}>{output}</pre>
  </details>
}
export function BackgroundCard({task,run}){
  const [open,expand]=useState(false),[pending,once]=useGuardedAction(),details=useId()
  const live=task.phase==='running',detached=!!task.source,waiting=!task.source&&task.waitMode==='background',terminal=task.kind==='terminal',team=task.kind==='team',research=task.kind==='research',attention=['failed','unknown','cancelled'].includes(task.phase)
  const Icon=live?LoaderCircle:task.phase==='completed'?CheckCircle2:task.phase==='cancelled'?Square:CircleAlert
  const visible=open||attention
  const label=task.label||(terminal?'终端命令':'图像任务')
  const output=terminal&&typeof task.output==='string'?task.output.slice(-16000):''
  const truncated=terminal&&(task.truncated===true||task.output?.length>16000)
  const headline=<><Icon className={live?'spin':''} aria-hidden="true"/><strong>{label}</strong><small className="bg-path">{detached?'后台':waiting?'后台等待':'前台'}</small><span className="bg-phase">{phases[task.phase]||'结果待确认'}</span><Elapsed task={task}/></>
  return <div className={'bg-card'+(attention?' bg-attention':'')} data-bg-task={task.id} data-bg-kind={team?'team':research?'research':terminal?'terminal':'image'} data-bg-phase={task.phase} data-bg-path={detached?'background':waiting?'background-wait':'foreground'}>
    <div className="bg-head">
      {attention?<div className="bg-reveal">{headline}</div>:<button type="button" className="bg-reveal" aria-expanded={visible} aria-controls={details} onClick={()=>expand(!open)} title={'查看'+(team?'分工':research?'检索':terminal?'终端':'图像')+'任务详情'}>{headline}<ChevronRight className={'bg-chevron'+(open?' opened':'')} aria-hidden="true"/></button>}
      {live&&task.canSetWait&&<button type="button" className="bg-wait-toggle" data-bg-wait={task.id} aria-pressed={waiting} disabled={pending} title={waiting?'保留前台等待，命令不会重启':'原会话会等待命令的真实结果'} onClick={()=>once(()=>run('terminalWaitMode',{id:task.id,wait:!waiting}))}>{waiting?'回到前台':'转后台等待'}</button>}
      {live&&(detached||waiting)&&<button type="button" className="bg-stop" data-bg-stop={task.id} aria-label={'停止后台任务：'+(task.label||'任务')} title={waiting?'停止本次命令':'停止此后台任务，不停止当前回复'} disabled={pending} onClick={()=>once(()=>run('stopBackgroundTask',{id:task.id}))}><Square aria-hidden="true"/></button>}
    </div>
    {visible&&<div className="bg-detail" id={details}>
      <span>{team?'两位只读助手 · 不自动调用主模型':research?'用户发起的后台检索':task.source==='model'?'模型判断转入后台':task.source==='system_suggestion'?'已接受系统后台建议':waiting?'由原会话接收退出结果':'前台执行'}{events[task.eventState]?' · '+events[task.eventState]:''}</span>
      {terminal&&Number.isInteger(task.exitCode)&&!live&&<span data-terminal-exit=""> · 退出码 {task.exitCode}</span>}
      {task.detail&&<p>{task.detail}</p>}
      {terminal&&(output||truncated)&&<TerminalLog output={output} truncated={truncated} live={live}/>}
      {!research&&!terminal&&attention&&typeof task.submitted==='boolean'&&<p>{task.submitted?'请求已提交，可能已计费。':'未提交请求。'}</p>}
      {detached&&task.phase==='completed'&&task.eventState==='failed'&&<button type="button" className="bg-retry-summary" data-bg-summary-retry={task.id} disabled={pending} title={'仅重新总结已保存的结果，不'+(terminal?'重新执行命令':'重新生图')} onClick={()=>once(()=>run('retryBackgroundSummary',{id:task.id}))}>重新总结</button>}
    </div>}
  </div>
}

export function BackgroundShelf({tasks,jump}){
  const [open,expand]=useState(false),list=useId()
  if(!tasks.length)return null
  return <section className="bg-shelf" aria-label="本会话后台任务">
    <button type="button" data-bg-shelf="" aria-expanded={open} aria-controls={list} onClick={()=>expand(!open)}><Layers aria-hidden="true"/><strong>后台任务</strong><span>{tasks.length}</span><ChevronDown aria-hidden="true" className={open?'opened':''}/></button>
    {open&&<div id={list}>{tasks.map(t=><button key={t.id} type="button" data-bg-jump={t.id} onClick={()=>jump(t)}><span>{t.label}</span><Elapsed task={t}/><ChevronRight aria-hidden="true"/></button>)}</div>}
  </section>
}

export function BackgroundManagerRow({task,state,visit,run}){
  const [pending,once]=useGuardedAction()
  const session=state.sessions.find(s=>s.id===task.sessionId)
  if(!session)return null
  const project=state.projects.find(p=>p.id===session.projectId)
  return <section className="bg-manager-row" data-bg-manager={task.id}>
    <div className="task-origin"><span>{project?.name||'独立聊天'} · {session.title||'新会话'}</span><Elapsed task={task}/></div>
    <div className="task-line"><strong><Activity aria-hidden="true"/>{task.label||'后台任务'}</strong><span>{phases[task.phase]||'结果待确认'}</span></div>
    <footer><small>{task.kind==='team'?'手动分工':task.kind==='research'?'用户检索':task.waitMode==='background'?'原会话等待':task.source==='model'?'模型判断':'系统建议'} · 后台{events[task.eventState]?' · '+events[task.eventState]:''}</small>
      {task.phase==='running'&&task.sessionId===state.active&&!session.archived&&!project?.archived&&<button type="button" data-bg-manager-stop={task.id} aria-label={'停止后台任务：'+task.label} disabled={pending} onClick={()=>once(()=>run('stopBackgroundTask',{id:task.id}))}><Square aria-hidden="true"/>停止</button>}
      {!session.archived&&!project?.archived&&<button type="button" data-bg-visit={task.id} onClick={()=>visit({id:task.sessionId,runId:task.originTurnId})}>查看任务<ChevronRight aria-hidden="true"/></button>}
    </footer>
  </section>
}
