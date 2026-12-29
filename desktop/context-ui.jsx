import React,{useEffect,useRef,useState} from 'react'
import {Activity,Database,AlertCircle,CheckCircle2,CircleDashed,LoaderCircle,RotateCcw} from 'lucide-react'
import {ProjectMemoryPanel} from './project-memory.jsx'
import {formatMemoryTime} from './context-memory-format.mjs'

const validNumber=n=>Number.isSafeInteger(n)&&n>=0
const token=n=>validNumber(n)?n.toLocaleString('zh-CN'):'—'
const usedLabel=source=>source==='provider'?'上次模型输入':'上下文已用'
const positive=n=>validNumber(n)&&n>0
const tokShort=n=>!validNumber(n)?'—':n>=1000000?+(n/1000000).toFixed(1)+'M':n>=1000?+(n/1000).toFixed(1)+'K':String(n)
const contextTokens=n=>!validNumber(n)?'—':n>=1000000?+(n/1000000).toPrecision(3)+'M':n>=1000?+(n/1000).toPrecision(3)+'K':String(n)
// A verified capacity is not an estimate. Only mark decimal shorthand
// approximate when the suffix conversion actually discards precision.
const capacityTokens=n=>{
  if(!validNumber(n))return '—'
  if(n<1000)return String(n)
  const scale=n>=1000000?1000000:1000,step=scale/100
  return (n%step?'≈':'')+(Math.round(n/step)/100)+(scale===1000000?'M':'K')
}
const share=r=>r>0&&r<.01?'<1%':r>.99&&r<1?'>99%':r>1&&r<1.01?'>100%':Math.round(r*100)+'%'
function compactThreshold(context){
  const n=context?.effectiveTrigger??context?.trigger
  return context?.effectiveAuto&&positive(n)&&n<=context.input?n:null
}
// A model receipt measures the last call, not the current prompt. A
// configured/learned working window is a local policy, not a measured vendor
// limit. The model's hard total capacity is only shown if declared by gateway.
function contextSummary(context,model){
  const c=context?.model===model?context:{}
  const trusted=c.knownWindow===true&&c.source==='gateway'&&positive(c.advertisedContext)
  const workingSource=c.workingSource??(trusted?'gateway':null)
  const hasPolicy=['gateway','default','manual','adaptive'].includes(workingSource)
  const input=hasPolicy&&positive(c.input)&&(!trusted||c.input<=c.advertisedContext)&&(!positive(c.maximumWorkingInput)||c.input<=c.maximumWorkingInput)?c.input:null
  const estimatedWindow=input!==null&&(!trusted||workingSource==='default'||workingSource==='adaptive')
  const estimated=c.usageSource==='sdk-estimate',receipt=c.usageSource==='provider'
  const used=(estimated||receipt)&&validNumber(c.used)?c.used:null
  const ratio=used!==null&&input!==null?used/input:null
  const prefix=estimated?'≈':'',pct=ratio===null?null:(estimated||estimatedWindow?'≈':'')+share(ratio)
  const amount=used===null?'待统计':prefix+contextTokens(used),capacity=input!==null?capacityTokens(input):'窗口未知'
  const label=used===null?'上下文':usedLabel(c.usageSource)
  const source=used===null?'尚无本次统计':estimated?'SDK 估算':'模型回报 · 上次输入'
  const workingLabel=estimatedWindow?'估计工作窗口':'当前工作窗口'
  const policyLabel=workingSource==='adaptive'?(c.observedExact?'网关明确拒绝后下调':'超窗后保守缩小估计'):workingSource==='manual'?'手动设置':workingSource==='default'?'默认策略':'网关目录'
  const windowNote=input!==null?workingLabel+' · '+policyLabel+(trusted?' · 模型总窗口 '+capacityTokens(c.advertisedContext):' · 模型真实容量未知'):(c===context?'模型窗口未知；缺少有效工作窗口。':'当前模型数据待更新。')
  const exactCapacity=input!==null?(estimatedWindow?'估计工作输入 ':'工作输入 ')+token(input)+' tokens'+(trusted?' · 模型总窗口 '+token(c.advertisedContext)+' tokens':' · 模型真实容量未知'):undefined
  const text=label+'：'+amount+(used!==null?' tokens':'')+'；'+source+(pct?'；'+pct:'')+'；'+windowNote+(input!==null?'（'+exactCapacity+'）':'')
  const threshold=compactThreshold(c)
  const parts=estimated&&used!==null?[
    ['系统提示词',c.breakdown?.system,'system'],['工具定义',c.breakdown?.tools,'tools'],['对话消息',c.breakdown?.messages,'messages']
  ].filter(([,n])=>validNumber(n)):[]
  // Breakdown counts come from the SDK estimate and are not subdivisions of
  // a provider invoice or of the conservative usage floor. Do not fill gaps.
  const base=c.estimatedTotal,canShare=input!==null&&positive(base)&&base<=used&&parts.reduce((a,[,n])=>a+n,0)<=base
  return {used,estimated,estimatedWindow,pct,policyLabel,workingLabel,trusted,amount,capacity,label,source,windowNote,exactCapacity,text,input,ratio,parts,base:canShare?base:null,pressured:estimated&&used!==null&&(threshold!==null?used>=threshold:ratio!==null&&ratio>=.85)}
}
const metric=n=>Number.isFinite(n)&&n>=0
export function ContextMeter({context,model,onOpen}){
  const [hovered,hover]=useState(false),[focused,focus]=useState(false),[dismissed,dismiss]=useState(false)
  const visible=!!context&&!dismissed&&(hovered||focused)
  useEffect(()=>{
    if(!visible)return
    // Escape also dismisses a pointer-opened tooltip while focus remains in the editor.
    const escape=e=>{if(e.key==='Escape')dismiss(true)}
    document.addEventListener('keydown',escape)
    return ()=>document.removeEventListener('keydown',escape)
  },[visible])
  if(!context)return null
  const {text,ratio,pct,pressured,amount,capacity,label,source,windowNote,exactCapacity,parts,base,input,estimatedWindow,workingLabel}=contextSummary(context,model)
  // Keep the footer compact. The expanded tooltip and accessible name carry
  // the full semantic labels, while receipts retain a brief "last input" tag.
  const meterLabel=label==='上次模型输入'?'上次输入'+(pct?' '+pct:''):pct??(label==='上下文已用'?'上下文':label)
  const circ=2*Math.PI*8
  return <div className="composer-context" onPointerEnter={()=>{hover(true);dismiss(false)}} onPointerLeave={()=>hover(false)} onFocus={()=>{focus(true);dismiss(false)}} onBlur={()=>focus(false)}>
    <button type="button" id="context-meter" aria-haspopup="dialog" className={'context-meter'+(pressured?' pressured':'')} aria-describedby={visible?'composer-context-popup':undefined} aria-label={'查看上下文：'+text} onClick={()=>{dismiss(true);onOpen()}}>
      {ratio===null?<CircleDashed aria-hidden="true"/>:<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8" fill="none" className="cm-ring-track" strokeWidth="3"/><circle cx="12" cy="12" r="8" fill="none" className="cm-ring-value" strokeWidth="3" strokeLinecap="round" strokeDasharray={(circ*Math.max(0,Math.min(1,ratio))).toFixed(3)+' '+circ.toFixed(3)} transform="rotate(-90 12 12)"/></svg>}
      <span className="cm-meter-label">{meterLabel}</span>
      <span className="cm-meter-pair" title={exactCapacity}><span className="cm-meter-separator" aria-hidden="true"> · </span>{pct&&amount.startsWith('≈')?amount.slice(1):amount}{input!==null?'/'+(estimatedWindow&&!pct&&!capacity.startsWith('≈')?'≈':'')+capacity:' · 窗口未知'}</span>
    </button>
    {visible&&<div role="tooltip" id="composer-context-popup" className="composer-context-popup">
      <div className="context-popup-top"><span>{label} {pct&&<b>{pct}</b>}</span><strong title={exactCapacity}>{amount}{input!==null?' / '+capacity+(estimatedWindow?'（估）':''):''}</strong></div>
      {ratio!==null&&<div className="context-popup-track"><progress max="1" value={Math.min(1,ratio)} aria-label={'占'+workingLabel}/></div>}
      <small title={exactCapacity}>{source} · {windowNote}</small>
      {parts.length>0&&<><dl>{parts.map(([name,n,type])=><div key={type}><dt><i className={'c-'+type}/>{name}</dt><dd>≈{contextTokens(n)}{base!==null&&<small> {share(n/base)}</small>}</dd></div>)}</dl>
        {base!==null&&<small className="cm-parts-caption">占 SDK 估算用量 · 仅列已报告分类</small>}</>}
    </div>}
  </div>
}
export function ConversationMetrics({metrics,context,model,onOpen}){
  const m=metrics||{},partial=m.partial?'（仅含已记录的数据）':'',activity=metrics&&(m.rounds>0||m.steps>0||m.totalTokens>0)
  if(!activity&&!context)return null
  return <div className="conversation-metrics" role="group" aria-label="会话运行指标">
    {activity&&<><div className="metric-group" role="group" aria-label="轮次与速度"><span className="metric-item" title={'本会话用户轮次与已记录的模型请求步骤'+partial}><Activity aria-hidden="true"/><span>{tokShort(m.rounds)} 轮 · {m.partial&&validNumber(m.steps)?'≥':''}{tokShort(m.steps)} 步</span></span>
      <span className="metric-item metric-speed" title="最近有完整回执的请求：输出 token ÷ 请求至用量回报的时间，不含审批和工具耗时">{metric(m.tokensPerSecond)?+m.tokensPerSecond.toFixed(1):'—'} tok/s</span></div>
      <div className="metric-group" role="group" aria-label="用量与缓存"><span className="metric-item metric-usage" title={'本会话已回报请求累计用量'+partial}><Database aria-hidden="true"/>{m.partial&&validNumber(m.totalTokens)?'≥':''}{tokShort(m.totalTokens)} tok</span>
      <span className="metric-item metric-cache" title="仅统计回报缓存明细的请求，按输入 token 加权">缓存命中 {metric(m.cacheHitPct)&&m.cacheHitPct<=100?+m.cacheHitPct.toFixed(1)+'%':'—'}</span></div></>}
    <ContextMeter context={context} model={model} onOpen={onOpen}/>
  </div>
}
const compactionLabels={running:'正在压缩',succeeded:'压缩完成',failed:'压缩失败',interrupted:'压缩已中断'}
const errorText=message=>typeof message==='string'&&message.trim()?message.slice(0,180):'操作未完成，请重试。'

const windowPresets=[64000,128000,256000,512000,1000000,2000000]
function WorkingWindowEditor({context,session,disabled,save}){
  const [draft,setDraft]=useState(null)
  const manual=positive(context.manualInput)?context.manualInput:null
  const ceiling=positive(context.maximumWorkingInput)?context.maximumWorkingInput:null
  const options=[...new Set([...windowPresets,...(manual!==null?[manual]:[])])].sort((a,b)=>a-b)
  const selected=draft?.choice??(manual!==null?String(manual):'auto')
  const stale=!!draft&&draft.revision!==context.revision
  const value=selected==='auto'?null:selected==='custom'?(/^[0-9]{1,7}$/.test(draft?.custom??'')?Number(draft.custom):NaN):Number(selected)
  const valid=selected==='auto'||Number.isSafeInteger(value)&&value>=1024&&ceiling!==null&&value<=ceiling
  async function apply(){
    if(!draft||stale||disabled||!valid||value===manual)return
    if(await save({sessionId:session.id,model:session.model,revision:draft.revision,input:value}))setDraft(null)
  }
  return <div className="cm-window-editor">
    <label htmlFor="context-working-input">工作输入上限</label>
    <div className="cm-window-controls">
      <select id="context-working-input" value={selected} disabled={disabled} aria-describedby="context-working-note" onChange={e=>setDraft({choice:e.target.value,custom:String(manual??context.input??256000),revision:context.revision})}>
        <option value="auto">自动</option>
        {options.map(n=><option key={n} value={String(n)} disabled={ceiling===null||n>ceiling}>{capacityTokens(n)}{ceiling!==null&&n>ceiling?'（超出上限）':''}</option>)}
        <option value="custom" disabled={ceiling===null||ceiling<1024}>自定义…</option>
      </select>
      {selected==='custom'&&<input id="context-working-custom" aria-label="自定义 token 上限" inputMode="numeric" placeholder="tokens" value={draft?.custom??''} disabled={disabled} onChange={e=>setDraft(d=>({...d,custom:e.target.value,revision:context.revision}))}/>}
      <button type="button" id="context-working-apply" disabled={disabled||!draft||stale||!valid||value===manual} onClick={apply}>应用</button>
      {!!draft&&<button type="button" className="cm-window-cancel" disabled={disabled} onClick={()=>setDraft(null)}>取消</button>}
    </div>
    <small id="context-working-note">仅此模型及协议{ceiling!==null?' · 可设上限 '+capacityTokens(ceiling)+' tokens':''}{manual!==null&&manual>context.input?' · 当前受限于 '+capacityTokens(context.input):''}</small>
    {stale?<p role="status" className="cm-note warn">上下文已更新，请重新选择。</p>:!!draft&&!valid&&<p role="status" className="cm-note warn">请输入有效范围内的整数 token 数。</p>}
  </div>
}
function ContextPanel({context,session,state,run}){
  const [confirm,setConfirm]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState('')
  const inFlight=useRef(false),mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const current=context&&context.model===session.model
  const locked=!!state.busy||!!state.approval||!!session.recoveryAvailable||context?.compaction?.outcome==='running'
  const summary=contextSummary(context,session.model)
  const canAuto=current&&!locked
  const canWindow=canAuto&&!state.tasks?.length
  const ask=(resume=false)=>{setConfirm({resume,sessionId:session.id,model:session.model,revision:context.revision});setError('')}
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
    if(canAuto){
      await mutate('contextAuto',{enabled:true,revision:confirm.revision,...(confirm.resume?{resume:true}:{})})
    }
  }
  if(!current)return <section className="context-panel" aria-labelledby="cm-context-heading"><h2 id="cm-context-heading">上下文</h2><p className="cm-note">当前模型的上下文数据尚未更新。</p></section>
  const {used,pct,amount,capacity,input,source,windowNote,estimated,estimatedWindow,workingLabel,trusted}=summary,compaction=context.compaction
  const threshold=compactThreshold(context)
  const details=[
    ['模型总窗口',trusted?context.advertisedContext:null],['模型最大输入',context.advertisedInput],
    ['建议工作输入',context.recommendedInput],['模型最大输出',context.advertisedOutput],
    [estimatedWindow?'估计工作输入':'当前工作输入',input],['本轮输出限额',context.output],
    [context.observedExact?'拒绝后工作上限':'拒绝后估计上限',context.observedInput]
  ].filter(([,n])=>positive(n))
  const providerParts=[(context.usageSource!=='provider'||context.providerInput!==context.used)&&validNumber(context.providerInput)?'输入 '+token(context.providerInput):'',validNumber(context.providerOutput)?'输出 '+token(context.providerOutput):''].filter(Boolean)
  return <section className="context-panel" aria-labelledby="cm-context-heading">
    <header className="cm-panel-head"><div><h2 id="cm-context-heading">上下文</h2><small title={session.model}>{session.model}</small></div></header>
    <div className="cm-usage-card">
      <div className="cm-usage-primary"><span>{summary.label} {pct&&<b>{pct}</b>}</span><strong title={summary.exactCapacity}>{amount}{input!==null&&<small> / {capacity}{estimatedWindow?'（估）':''}</small>}</strong></div>
      {summary.ratio!==null&&<div className={'cm-usage-bar'+(summary.pressured?' pressured':'')}><progress max={input} value={Math.min(used,input)} aria-label={source+'占'+workingLabel}/></div>}
      <p className="cm-note" title={summary.exactCapacity}>{source} · {windowNote}</p>
      <details className="cm-window-details" key={session.id+':'+session.model}><summary>运行详情</summary>
        <dl>{used!==null&&<div><dt>{summary.label}{estimated?'（估算）':''}</dt><dd>{token(used)}</dd></div>}
        {details.map(([k,n])=><div key={k}><dt>{k}</dt><dd>{token(n)}</dd></div>)}</dl>
        {trusted&&<small className="cm-usage-time">容量来源：授权模型目录{context.capacityProtocol?' · '+context.capacityProtocol:''}{context.capacityCheckedAt?' · '+formatMemoryTime(context.capacityCheckedAt):''}</small>}
        {!!providerParts.length&&<div className="cm-provider-usage"><span>{context.providerKind==='compaction'?'最近压缩请求 · 实际':'最近已记录模型请求 · 实际'}</span><span>{providerParts.join(' · ')} tokens</span></div>}
        {context.checkedAt&&<small className="cm-usage-time">用量记录：{formatMemoryTime(context.checkedAt)}</small>}
        {positive(context.observedAt)&&<small className="cm-usage-time">最近调整：{formatMemoryTime(context.observedAt)}</small>}
        {threshold!==null&&<p className="cm-note" id="context-threshold">自动压缩阈值 {token(threshold)} tokens{used!==null&&estimated&&(used>=threshold?' · 估算已达阈值':' · 估算还剩 '+token(threshold-used)+' tokens')}</p>}
        {positive(context.maximumWorkingInput)&&<WorkingWindowEditor key={session.id+':'+session.model+':'+context.capacityProtocol} context={context} session={session}
          disabled={pending||!canWindow||!!confirm} save={value=>mutate('contextWindow',value)}/>}
      </details>
    </div>
    <div className="pref-row cm-control-row"><div><label htmlFor="context-auto-compact">自动压缩</label><small id="context-auto-note">接近预算时用当前会话模型总结历史，可能产生额外费用。</small></div>
      <input type="checkbox" className="pref-toggle" id="context-auto-compact" checked={!!context.autoCompact} aria-describedby="context-auto-note" disabled={pending||!canAuto} onChange={e=>e.target.checked?ask(!!context.hold):mutate('contextAuto',{enabled:false,revision:context.revision})}/>
    </div>
    {context.autoCompact&&!context.effectiveAuto&&context.hold&&<div className="cm-auto-hold" role="status"><p><AlertCircle/>自动压缩已暂停，不会自动重试。</p><button type="button" id="context-auto-resume" disabled={pending||!canAuto} onClick={()=>ask(true)}><RotateCcw/>恢复</button></div>}
    {compaction&&<div className={'cm-compaction-note '+(compaction.outcome==='failed'||compaction.outcome==='interrupted'?'warn':'')} role="status">
      {compaction.outcome==='running'?<LoaderCircle className="spin"/>:compaction.outcome==='succeeded'?<CheckCircle2/>:<AlertCircle/>}
      <div><span>{compactionLabels[compaction.outcome]||'压缩记录'} · {compaction.reason==='auto'?'自动':'手动'}{formatMemoryTime(compaction.finishedAt||compaction.startedAt)&&' · '+formatMemoryTime(compaction.finishedAt||compaction.startedAt)}</span>
      {compaction.error&&<small>{errorText(compaction.error)}</small>}</div>
    </div>}
    {error&&<p className="cm-note warn" role="alert"><AlertCircle/>{error}</p>}
    {confirm&&<div className="cm-confirm" role="group" aria-label="确认自动压缩">
      <p>{stale?'上下文状态已变化，请重新选择。':confirm.resume?'恢复自动压缩？接近预算时使用当前会话模型摘要，可能产生费用。不会重试失败的旧请求。':'启用自动压缩？接近预算时会调用当前会话模型摘要，可能产生额外费用；原始聊天保留。'}</p>
      <div><button type="button" disabled={pending} onClick={()=>setConfirm(null)}>取消</button><button type="button" id="context-auto-confirm" className="primary" disabled={pending||stale||!canAuto} onClick={commit}>{confirm.resume?'确认恢复':'确认启用'}</button></div>
    </div>}
  </section>
}

export function ContextMemorySettings({state,session,run}){
  return <div className="context-memory-settings">
    <h1>上下文与记忆</h1>
    <ContextPanel context={state.context} state={state} session={session} run={run}/>
    <ProjectMemoryPanel key={session.id} state={state} session={session} run={run}/>
  </div>
}
