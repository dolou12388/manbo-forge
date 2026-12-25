import React,{useEffect,useRef,useState} from 'react'
import {CalendarClock,ChevronRight,Clock3,Play,Pencil,Pause,Plus,Square,Trash2,X,AlertCircle,CheckCircle2,ExternalLink,LoaderCircle} from 'lucide-react'
import {eligibleScheduleSessions,localDateInput,pad,scheduleCadence,scheduleDate,scheduleEligibility,scheduleLimit,scheduleOutcomes,scheduleReasons,scheduleStatuses,scheduleZone,validateScheduleDraft} from './schedule-format.mjs'

function sessionLabel(session,state){
  const project=state.projects?.find(p=>p.id===session?.projectId)
  return [project?.name||'独立聊天',session?.title||'新会话'].join(' / ')
}
function seed(row,state){
  const zone=scheduleZone(row?.timeZone||state.scheduleZone)
  const local=localDateInput(Date.now()+3600000,zone)
  const target=eligibleScheduleSessions(state)
  return {name:row?.name||'',prompt:row?.prompt||'',sessionId:row?.sessionId||target.find(s=>s.id===state.active)?.id||target[0]?.id||'',kind:row?.kind||'once',
    timeZone:zone,start:localDateInput(row?.startAt||Date.now()+3600000,zone),hour:String(row?.hour??Number(local.slice(11,13))),minute:String(row?.minute??Number(local.slice(14,16))),
    intervalMinutes:String(row?.intervalMinutes??60),maxRuns:String(row?.maxRuns??10),enabled:row?.enabled??false}
}
const pendingOf=row=>row.history?.find(h=>h.outcome==='running')
const oldReason=row=>row.status==='paused'?scheduleReasons[row.pausedReason]||'计划已暂停':null
function errorText(e){return typeof e==='string'&&e.trim()?e.slice(0,180):'操作未完成，请重试。'}

function ScheduleEditor({state,original,close,run}){
  const edit=!!original,initial=useRef(original),[draft,setDraft]=useState(()=>seed(original,state)),[pending,setPending]=useState(false),[error,setError]=useState('')
  const mounted=useRef(true),inFlight=useRef(false),nameInput=useRef(null)
  useEffect(()=>{mounted.current=true;nameInput.current?.focus();return()=>{mounted.current=false}},[])
  const current=edit?(state.schedules||[]).find(s=>s.id===original.id):null
  const stale=edit&&(!current||current.revision!==original.revision)
  const sessions=eligibleScheduleSessions(state),target=sessions.find(s=>s.id===draft.sessionId)
  const actual=state.sessions?.find(s=>s.id===draft.sessionId)
  const changedModel=edit&&target?.model&&target.model!==initial.current.model
  const change=(key,value)=>{setDraft(prev=>({...prev,[key]:value}));setError('')}
  async function save(e){
    e.preventDefault()
    if(inFlight.current||stale)return
    const checked=validateScheduleDraft(draft,state)
    if(checked.error){setError(checked.error);return}
    if(edit&&checked.value.maxRuns<original.runCount){setError('运行次数不能低于已尝试次数。');return}
    inFlight.current=true;setPending(true);setError('')
    try{
      const payload={...checked.value,...(edit?{id:original.id,revision:original.revision,enabled:original.enabled}:{})}
      if(await run('scheduleSave',payload,msg=>{if(mounted.current)setError(errorText(msg))})){if(mounted.current)close(true)}
      else if(mounted.current)setError(previous=>previous||'未保存，请重试。')
    }finally{inFlight.current=false;if(mounted.current)setPending(false)}
  }
  return <form id="schedule-editor" className="schedule-editor" onSubmit={save} aria-label={edit?'编辑定时任务':'新建定时任务'}>
    <header className="schedule-editor-head"><h3>{edit?'编辑任务':'新建任务'}</h3><button type="button" className="icon-btn" aria-label="取消编辑定时任务" title="取消编辑" disabled={pending} onClick={()=>close(false)}><X/></button></header>
    <label className="schedule-field">名称<input id="schedule-name" ref={nameInput} value={draft.name} maxLength={80} placeholder="例如：每日项目总结" disabled={pending} onChange={e=>change('name',e.target.value)} required/></label>
    <label className="schedule-field">任务内容<textarea id="schedule-prompt" rows={3} value={draft.prompt} maxLength={8000} placeholder="到达执行时间时，Agent 应该做什么？" disabled={pending} onChange={e=>change('prompt',e.target.value)} required/></label>
    <div className="schedule-grid">
      <label className="schedule-field">目标会话<select id="schedule-session" value={draft.sessionId} disabled={pending} onChange={e=>change('sessionId',e.target.value)} required>
        <option value="" disabled>选择会话</option>
        {draft.sessionId&&!sessions.some(s=>s.id===draft.sessionId)&&<option value={draft.sessionId} disabled>{actual?sessionLabel(actual,state):'原会话'}（不可用）</option>}
        {sessions.map(s=><option key={s.id} value={s.id}>{sessionLabel(s,state)}</option>)}
      </select></label>
      <div className="schedule-field"><label htmlFor="schedule-model">模型</label><input id="schedule-model" aria-label="本任务使用目标会话的当前模型" title="使用目标会话的当前模型" readOnly value={target?.model||'—'}/></div>
    </div>
    {changedModel&&<p className="schedule-inline-note warn"><AlertCircle/>目标模型已变化，保存后将绑定 {target.model}。</p>}
    <div className="schedule-frequency-head"><label htmlFor="schedule-kind">执行方式</label><small title="时间按所示时区解释">{draft.timeZone}</small></div>
    <div className="schedule-grid schedule-time-grid">
      <select id="schedule-kind" aria-label="执行方式" value={draft.kind} onChange={e=>change('kind',e.target.value)} disabled={pending}>
        <option value="once">单次执行</option><option value="daily">每天</option><option value="interval">固定间隔</option>
      </select>
      {draft.kind==='once'?<input id="schedule-start" type="datetime-local" aria-label={'执行时间（'+draft.timeZone+'）'} value={draft.start} disabled={pending} onChange={e=>change('start',e.target.value)} required/>:
        draft.kind==='daily'?<div className="schedule-clock">
          <select id="schedule-hour" aria-label="执行小时" value={draft.hour} disabled={pending} onChange={e=>change('hour',e.target.value)}>{Array.from({length:24},(_,n)=><option value={String(n)} key={n}>{pad(n)}</option>)}</select><span>:</span>
          <select id="schedule-minute" aria-label="执行分钟" value={draft.minute} disabled={pending} onChange={e=>change('minute',e.target.value)}>{Array.from({length:60},(_,n)=><option value={String(n)} key={n}>{pad(n)}</option>)}</select>
        </div>:<div className="schedule-clock"><input id="schedule-interval" aria-label="执行间隔（分钟）" type="number" min="15" max="43200" step="1" value={draft.intervalMinutes} disabled={pending} onChange={e=>change('intervalMinutes',e.target.value)} required/><span>分钟</span></div>}
    </div>
    {draft.kind!=='once'&&<label className="schedule-field schedule-inline">运行次数上限<input id="schedule-max-runs" type="number" min={Math.max(1,original?.runCount||0)} max="365" step="1" value={draft.maxRuns} disabled={pending} onChange={e=>change('maxRuns',e.target.value)} required/></label>}
    {!edit&&<label className="schedule-field schedule-inline enable-row"><span>创建后启用</span><input type="checkbox" id="schedule-enabled" checked={draft.enabled} disabled={pending} onChange={e=>change('enabled',e.target.checked)}/></label>}
    <p className="schedule-inline-note">{draft.kind==='interval'?'首次于启用后的设定间隔执行。':draft.kind==='daily'?'首次执行为启用后的下一个当地时刻。':''}{!edit?' 启用后按计划调用所选模型，可能产生费用。':original.enabled?' 保存后按新计划执行。':' 保存不会自动启用。'}</p>
    {state.scheduleStorageFault&&<p className="schedule-inline-note warn" role="status"><AlertCircle/>上次保存失败，定时执行已暂停。成功保存计划后才恢复调度。</p>}
    {stale&&<p className="schedule-inline-note warn" role="alert">计划已更新。当前草稿保留，请复制需要的内容后重新打开编辑。</p>}
    {error&&<p className="schedule-inline-note warn" role="alert"><AlertCircle/>{error}</p>}
    <footer className="schedule-editor-foot"><button type="button" disabled={pending} onClick={()=>close(false)}>取消</button><button className="primary" type="submit" id="schedule-save" disabled={pending||stale||!target||!draft.name.trim()||!draft.prompt.trim()}>{pending?'保存中…':edit?'保存修改':draft.enabled?'创建并启用':'创建任务'}</button></footer>
  </form>
}

function ScheduleHistory({row,zone,state,visit}){
  if(!row.history?.length)return null
  const histories=row.history.slice().reverse()
  return <details className="schedule-history">
    <summary><ChevronRight/>运行记录 <span>{row.history.length}</span></summary>
    <ol>{histories.map(h=><li key={h.runId}><div><time dateTime={new Date(h.startedAt).toISOString()}>{scheduleDate(h.startedAt,zone)}</time><span>{h.manual?'手动':'定时'}</span><strong className={'schedule-outcome '+h.outcome}>{scheduleOutcomes[h.outcome]||'已结束'}</strong></div>
      {h.outcome!=='running'&&scheduleReasons[h.reason]&&h.reason!==h.outcome&&<small>{scheduleReasons[h.reason]}</small>}
    </li>)}</ol>
  </details>
}

function ScheduleCard({row,state,visit,edit,confirm,setConfirm,busy,mutate,now}){
  const zone=scheduleZone(row.timeZone||state.scheduleZone),target=state.sessions?.find(s=>s.id===row.sessionId)
  const targetTask=state.tasks?.find(t=>t.id===row.sessionId&&t.runId===pendingOf(row)?.runId)
  const running=!!pendingOf(row)||row.status==='running',completed=row.status==='completed'||row.runCount>=scheduleLimit(row)
  const eligibility=state.scheduleStorageFault?'定时执行已因保存失败暂停，请先成功修改计划。':scheduleEligibility(row,state),canRun=!eligibility&&row.canRun!==false
  const waiting=!running&&row.enabled&&Number.isFinite(row.nextRunAt)&&row.nextRunAt<=now
  const timeMissed=row.kind==='once'&&row.startAt<=now
  const canEnable=!running&&!completed&&!timeMissed&&row.pausedReason!=='invalid'&&row.targetValid!==false&&!!eligibleScheduleSessions(state).find(s=>s.id===row.sessionId&&s.model===row.model)
  const reason=oldReason(row)
  const selection=confirm?.id===row.id?confirm:null,stale=selection&&selection.revision!==row.revision
  const ask=kind=>setConfirm({id:row.id,revision:row.revision,kind,...(kind==='cancel'?{runId:pendingOf(row)?.runId}:{})})
  const action=async()=>{
    if(!selection||stale||busy)return
    const v={id:row.id,revision:selection.revision}
    if(selection.kind==='run'){
      if(!canRun)return
      await mutate('scheduleRun',v)
    }else if(selection.kind==='remove'){
      if(running)return
      await mutate('scheduleRemove',v)
    }else if(selection.kind==='enable'){
      if(!canEnable||row.enabled)return
      await mutate('scheduleEnable',{...v,enabled:true})
    }else if(selection.kind==='cancel'){
      if(!running||!selection.runId||pendingOf(row)?.runId!==selection.runId)return
      await mutate('scheduleCancel',{id:row.id,runId:selection.runId})
    }
  }
  return <div role="article" className="schedule-card" data-schedule-id={row.id}>
    <div className="schedule-card-title"><strong>{row.name}</strong><span className={'schedule-status '+(waiting?'waiting':row.status)}>{running&&<LoaderCircle className="spin"/>}{waiting?'等待运行':scheduleStatuses[row.status]||'状态未知'}</span></div>
    <div className="schedule-card-meta"><span title={target?sessionLabel(target,state):'原会话不可用'}>{target?sessionLabel(target,state):'原会话不可用'}</span><span title={row.model}>{row.model}</span></div>
    <div className="schedule-timing"><span><Clock3/>{scheduleCadence(row)}{row.kind==='daily'&&<small> · {zone}</small>}{row.kind==='once'&&<small> · {scheduleDate(row.startAt,zone)} ({zone})</small>}</span><span>{row.runCount||0}/{scheduleLimit(row)} 次</span></div>
    {row.enabled&&row.nextRunAt&&<div className="schedule-next">下次 <time dateTime={new Date(row.nextRunAt).toISOString()}>{scheduleDate(row.nextRunAt,zone)} {row.kind!=='daily'&&zone}</time></div>}
    {reason&&<div className="schedule-inline-note warn"><AlertCircle/>{reason}，不会自动补跑。</div>}
    {!reason&&row.targetValid===false&&<p className="schedule-inline-note warn"><AlertCircle/>目标会话或模型已变化，请编辑后再启用。</p>}
    {!reason&&timeMissed&&!completed&&!running&&!row.enabled&&<p className="schedule-inline-note warn">单次执行时间已过，可编辑日期或明确立即运行。</p>}
    {row.prompt&&<p className="schedule-prompt" title={row.prompt}>{row.prompt}</p>}
    <div className="schedule-actions">
      {target&&<button type="button" data-schedule-view={row.id} title={targetTask?.approvalId?'查看待审批操作':'打开目标会话'} disabled={busy} onClick={()=>visit(targetTask||{id:row.sessionId,runId:row.history?.at(-1)?.runId})}><ExternalLink/>{targetTask?.approvalId?'查看审批':'会话'}</button>}
      <div className="schedule-actions-end">
        {running?<>{row.enabled&&<button type="button" data-schedule-toggle={row.id} disabled={busy} title="停用后不会继续定时，本轮仍运行" onClick={()=>mutate('scheduleEnable',{id:row.id,revision:row.revision,enabled:false})}><Pause/>停用</button>}<button type="button" data-schedule-cancel={row.id} disabled={busy||!pendingOf(row)?.runId} onClick={()=>ask('cancel')}><Square/>停止本轮</button></>:<>
          <button type="button" data-schedule-edit={row.id} title={row.kind==='once'&&completed?'单次计划次数已用尽，请新建任务':'编辑计划'} aria-label={'编辑 '+row.name} disabled={busy||row.kind==='once'&&completed} onClick={()=>edit(row)}><Pencil/></button>
          <button type="button" data-schedule-remove={row.id} title="删除计划" aria-label={'删除 '+row.name} disabled={busy} onClick={()=>ask('remove')}><Trash2/></button>
          <button type="button" data-schedule-toggle={row.id} disabled={busy||(!row.enabled&&!canEnable)} title={row.enabled?'停用定时任务':canEnable?'启用定时任务':eligibility||'请调整执行时间'} onClick={()=>row.enabled?mutate('scheduleEnable',{id:row.id,revision:row.revision,enabled:false}):ask('enable')}>{row.enabled?<Pause/>:<Clock3/>}{row.enabled?'停用':'启用'}</button>
          <button type="button" className="schedule-run-button" data-schedule-run={row.id} title={canRun?'立即运行一次，计入运行次数':eligibility||'请编辑计划'} disabled={busy||!canRun} onClick={()=>ask('run')}><Play/>立即运行</button>
        </>}
      </div>
    </div>
    {selection&&<div className="schedule-confirm" role="group" aria-label="确认任务操作">
      <p>{stale?'计划已变化，请重新选择操作。':selection.kind==='run'?'立即运行一次？计入运行次数，模型调用可能产生费用；不会补跑或恢复停用的计划。':selection.kind==='remove'?'删除计划及定时运行记录？会话不会删除。':selection.kind==='cancel'?'停止本轮任务？已经执行的操作不会撤销。':'启用计划？之后按设定时间调用当前模型，可能产生费用。错过执行时不会自动补跑。'}</p>
      <div><button type="button" onClick={()=>setConfirm(null)} disabled={busy}>取消</button><button type="button" id={'schedule-'+selection.kind+'-confirm'} className={selection.kind==='remove'?'schedule-danger':'primary'} disabled={stale||busy} onClick={action}>{selection.kind==='run'?'确认运行':selection.kind==='remove'?'确认删除':selection.kind==='cancel'?'确认停止':'确认启用'}</button></div>
    </div>}
    <ScheduleHistory row={row} zone={zone} state={state} visit={visit}/>
  </div>
}

export function SchedulePanel({state,run,visit,visible=true}){
  const schedules=state.schedules||[]
  const [now,tick]=useState(Date.now)
  useEffect(()=>{if(!visible)return;tick(Date.now());const t=setInterval(()=>tick(Date.now()),2000);return()=>clearInterval(t)},[visible])
  const [editor,setEditor]=useState(null),[confirm,setConfirm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const inFlight=useRef(false),mounted=useRef(true),add=useRef(null),list=useRef(null)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  function edit(row){setConfirm(null);setError('');setEditor({row})}
  function closeEditor(){const id=editor?.row?.id;setEditor(null);requestAnimationFrame(()=>{const target=id?[...list.current?.querySelectorAll('[data-schedule-edit]')||[]].find(e=>e.dataset.scheduleEdit===id):null;(target||add.current)?.focus({preventScroll:true})})}
  async function mutate(type,value){
    if(inFlight.current)return false
    inFlight.current=true;setBusy(true);setError('')
    try{
      const result=await run(type,value,msg=>{if(mounted.current)setError(errorText(msg))})
      if(mounted.current){if(result)setConfirm(null);else setError(previous=>previous||'操作失败，请重试。')}
      return result
    }finally{inFlight.current=false;if(mounted.current)setBusy(false)}
  }
  const eligible=eligibleScheduleSessions(state)
  if(editor)return <ScheduleEditor key={editor.row?.id||'new'} state={state} original={editor.row} close={closeEditor} run={run}/>
  return <div className="schedule-panel">
    <header className="schedule-toolbar"><span>{schedules.filter(s=>s.enabled).length} 个已启用</span><button type="button" id="schedule-add" className="primary" ref={add} disabled={busy||!eligible.length||schedules.length>=20} onClick={()=>edit(null)}><Plus/>新建任务</button></header>
    {state.scheduleStorageFault&&<p className="schedule-inline-note warn" role="status"><AlertCircle/>上次保存失败，定时执行已暂停。成功修改计划后才恢复调度。</p>}
    {!eligible.length&&<p className="schedule-inline-note warn">没有可用的目标会话，请先新建会话并选择可用模型。</p>}
    {schedules.length>=20&&<p className="schedule-inline-note warn">本账号已保存 20 个计划。</p>}
    {error&&<p className="schedule-inline-note warn" role="alert"><AlertCircle/>{error}</p>}
    {!schedules.length?<div className="no-tasks"><CalendarClock/><p>还没有定时任务</p></div>:
      <div className="schedule-list" ref={list}>{schedules.map(row=><ScheduleCard key={row.id} {...{row,state,visit,edit,confirm,setConfirm,busy,mutate,now}}/>)}</div>}
  </div>
}
