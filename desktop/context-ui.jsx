import React,{useEffect,useRef,useState} from 'react'
import {AlertCircle,CheckCircle2,CircleDashed,LoaderCircle,Minimize2,RotateCcw} from 'lucide-react'
import {ProjectMemoryPanel} from './project-memory.jsx'
import {formatMemoryTime} from './context-memory-format.mjs'

const validNumber=n=>Number.isSafeInteger(n)&&n>=0
const token=n=>validNumber(n)?n.toLocaleString('zh-CN'):'—'
const usedLabel=source=>source==='provider'?'最近模型输入（实际）':source==='sdk-estimate'?'当前上下文（SDK 估算）':'当前用量（来源未记录）'
function contextSummary(context,model){
  if(!context||context.model!==model)return {text:'当前模型的上下文数据尚未更新',ratio:null}
  const known=context.knownWindow===true&&['gateway','catalog'].includes(context.source)
  const used=validNumber(context.used)?context.used:null,input=validNumber(context.input)&&context.input>0?context.input:null
  const ratio=known&&used!==null&&input!==null&&['provider','sdk-estimate'].includes(context.usageSource)?used/input:null
  const amount=used!==null?usedLabel(context.usageSource)+' '+token(used)+' tokens':'尚无用量'
  return {ratio,text:known?amount+'，输入预算 '+token(input)+' tokens':('模型窗口未知；'+amount+'，本地保守输入预算 '+token(input)+' tokens')}
}
export function ContextMeter({context,model,onOpen}){
  if(!context)return null
  const {text,ratio}=contextSummary(context,model)
  const percent=ratio===null?null:Math.round(ratio*100)
  const circ=2*Math.PI*8
  return <button type="button" id="context-meter" className={'context-meter'+(ratio!==null&&ratio>=.85?' pressured':'')} aria-label={'查看上下文：'+text+(percent!==null?'（'+percent+'% 输入预算）':'')} title={text+(percent!==null?' · '+percent+'% 输入预算':'')} onClick={onOpen}>
    {ratio===null?<CircleDashed aria-hidden="true"/>:
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8" fill="none" className="cm-ring-track" strokeWidth="2"/><circle cx="12" cy="12" r="8" fill="none" className="cm-ring-value" strokeWidth="2" strokeLinecap="round" strokeDasharray={(circ*Math.max(0,Math.min(1,ratio))).toFixed(3)+' '+circ.toFixed(3)} transform="rotate(-90 12 12)"/></svg>}
  </button>
}
const compactionLabels={running:'正在压缩',succeeded:'压缩完成',failed:'压缩失败',interrupted:'压缩已中断'}
const errorText=message=>typeof message==='string'&&message.trim()?message.slice(0,180):'操作未完成，请重试。'

function ContextPanel({context,session,state,run}){
  const [confirm,setConfirm]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState('')
  const inFlight=useRef(false),mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const current=context&&context.model===session.model
  const locked=!!state.busy||!!state.approval||!!session.recoveryAvailable||context?.compaction?.outcome==='running'
  const canCompact=current&&context.canCompact===true&&!locked
  const summary=contextSummary(context,session.model)
  const canAuto=current&&!locked
  const ask=(kind,resume=false)=>{setConfirm({kind,resume,sessionId:session.id,model:session.model,revision:context.revision});setError('')}
  const stale=confirm&&(!current||confirm.sessionId!==session.id||confirm.model!==session.model||confirm.revision!==context.revision)
  async function mutate(type,value){
    if(inFlight.current)return false
    inFlight.current=true;setPending(true);setError('')
    try{
      const ok=await run(type,value,msg=>{if(mounted.current)setError(errorText(msg))})
      if(mounted.current){if(ok)setConfirm(null);else setError(previous=>previous||'操作未完成，请重试。')}
      return ok
    }finally{inFlight.current=false;if(mounted.current)setPending(false)}
  }
  async function commit(){
    if(!confirm||stale||pending)return
    if(confirm.kind==='compact'){
      if(!canCompact)return
      await mutate('contextCompact',{sessionId:confirm.sessionId,model:confirm.model,revision:confirm.revision})
    }else if(canAuto){
      await mutate('contextAuto',{enabled:true,revision:confirm.revision,...(confirm.resume?{resume:true}:{})})
    }
  }
  if(!current)return <section className="context-panel" aria-labelledby="cm-context-heading"><h2 id="cm-context-heading">上下文</h2><p className="cm-note">当前模型的上下文数据尚未更新。</p></section>
  const used=validNumber(context.used)?context.used:null,known=context.knownWindow===true&&['gateway','catalog'].includes(context.source),compaction=context.compaction
  const percent=summary.ratio===null?null:Math.round(summary.ratio*100)
  const providerParts=[(context.usageSource!=='provider'||context.providerInput!==context.used)&&validNumber(context.providerInput)?'输入 '+token(context.providerInput):'',validNumber(context.providerOutput)?'输出 '+token(context.providerOutput):''].filter(Boolean)
  return <section className="context-panel" aria-labelledby="cm-context-heading">
    <header className="cm-panel-head"><div><h2 id="cm-context-heading">上下文</h2><small title={session.model}>{session.model}</small></div></header>
    <div className="cm-usage-card">
      <div className="cm-usage-primary"><span>{used!==null?usedLabel(context.usageSource):'当前上下文'}</span><strong>{used!==null?<>{token(used)} <small>tokens</small></>:'尚无用量'}</strong></div>
      {summary.ratio!==null&&<div className={'cm-usage-bar'+(summary.ratio>=.85?' pressured':'')}><progress max={context.input} value={Math.min(context.used,context.input)} aria-label={usedLabel(context.usageSource)+'占输入预算'}/><span>{percent}%</span></div>}
      {!known&&<p className="cm-note">模型窗口未知，采用本地保守预算。</p>}
      <dl className="cm-budget">
        <div><dt title={known?'本地运行总预算；模型窗口来自'+(context.source==='gateway'?'网关':'模型目录'):'模型窗口未公布，本地保守预算'}>本地总预算</dt><dd>{token(context.limit)}</dd></div>
        <div><dt>输入预算</dt><dd>{token(context.input)}</dd></div>
        <div><dt>预留输出</dt><dd>{token(context.output)}</dd></div>
        <div><dt title={context.usageSource==='provider'?'按最近模型实际输入与本地预算计算，不代表当前模型剩余窗口':'按上述估算用量与本地预算计算'}>{context.usageSource==='provider'?'上次输入余量':'估算输入余量'}</dt><dd>{used!==null&&validNumber(context.input)&&['provider','sdk-estimate'].includes(context.usageSource)?token(Math.max(0,context.input-used)):'—'}</dd></div>
      </dl>
      {!!providerParts.length&&<div className="cm-provider-usage"><span>{context.providerKind==='compaction'?'最近压缩请求 · 实际':'最近已记录模型请求 · 实际'}</span><span>{providerParts.join(' · ')} tokens</span></div>}
      {context.checkedAt&&<small className="cm-usage-time">{formatMemoryTime(context.checkedAt)}</small>}
    </div>
    <div className="pref-row cm-control-row"><div><label htmlFor="context-auto-compact">自动压缩</label><small id="context-auto-note">接近预算时用当前会话模型总结历史，可能产生额外费用。</small></div>
      <input type="checkbox" className="pref-toggle" id="context-auto-compact" checked={!!context.autoCompact} aria-describedby="context-auto-note" disabled={pending||!canAuto} onChange={e=>e.target.checked?ask('auto',!!context.hold):mutate('contextAuto',{enabled:false,revision:context.revision})}/>
    </div>
    {context.autoCompact&&!context.effectiveAuto&&context.hold&&<div className="cm-auto-hold" role="status"><p><AlertCircle/>自动压缩已暂停，不会自动重试。</p><button type="button" id="context-auto-resume" disabled={pending||!canAuto} onClick={()=>ask('auto',true)}><RotateCcw/>恢复</button></div>}
    <div className="cm-manual-row"><button type="button" id="context-compact" disabled={pending||!canCompact} title={canCompact?'手动压缩当前会话':session.recoveryAvailable?'请先处理当前会话的恢复任务':locked?'任务运行期间无法压缩':'没有可安全压缩的历史'} onClick={()=>ask('compact')}><Minimize2/>立即压缩</button></div>
    {compaction&&<div className={'cm-compaction-note '+(compaction.outcome==='failed'||compaction.outcome==='interrupted'?'warn':'')} role="status">
      {compaction.outcome==='running'?<LoaderCircle className="spin"/>:compaction.outcome==='succeeded'?<CheckCircle2/>:<AlertCircle/>}
      <div><span>{compactionLabels[compaction.outcome]||'压缩记录'} · {compaction.reason==='auto'?'自动':'手动'}{formatMemoryTime(compaction.finishedAt||compaction.startedAt)&&' · '+formatMemoryTime(compaction.finishedAt||compaction.startedAt)}</span>
      {compaction.error&&<small>{errorText(compaction.error)}</small>}</div>
    </div>}
    {error&&<p className="cm-note warn" role="alert"><AlertCircle/>{error}</p>}
    {confirm&&<div className="cm-confirm" role="group" aria-label={confirm.kind==='compact'?'确认上下文压缩':'确认自动压缩'}>
      <p>{stale?'上下文状态已变化，请重新选择。':confirm.kind==='compact'?'立即调用当前模型压缩历史？原始聊天保留，不会执行工具；模型请求可能产生费用。':confirm.resume?'恢复自动压缩？接近预算时使用当前会话模型摘要，可能产生费用。不会重试失败的旧请求。':'启用自动压缩？接近预算时会调用当前会话模型摘要，可能产生额外费用；原始聊天保留。'}</p>
      <div><button type="button" disabled={pending} onClick={()=>setConfirm(null)}>取消</button><button type="button" id={confirm.kind==='compact'?'context-compact-confirm':'context-auto-confirm'} className="primary" disabled={pending||stale||(confirm.kind==='compact'?!canCompact:!canAuto)} onClick={commit}>{confirm.kind==='compact'?'确认压缩':confirm.resume?'确认恢复':'确认启用'}</button></div>
    </div>}
  </section>
}

export function ContextMemorySettings({state,session,run}){
  return <div className="context-memory-settings">
    <h1>上下文与记忆</h1>
    <ContextPanel context={state.context} state={state} session={session} run={run}/>
    <ProjectMemoryPanel state={state} session={session} run={run}/>
  </div>
}
