import React,{useEffect,useRef,useState} from 'react'
import {Pencil,Plus,Trash2,Users} from 'lucide-react'

// The roster describes expertise, never tool permissions. Only IDs cross the
// send boundary; the main process validates availability and takes a snapshot.
export const eligibleAgents=state=>(state.agentProfiles||[]).filter(p=>p.enabled&&state.models.includes(p.model))
export function teamIssue(team,state){
  const pool=eligibleAgents(state)
  if(team.auto&&team.route==='roster'&&!pool.length)return '没有可派的成员，请启用一位使用可用模型的成员，或切换调度方式。'
  if(team.auto&&team.route==='roster'&&team.peerCollaboration&&Math.min(team.limit,pool.length)<2)return '成员联调至少需要两位可用成员，请调整人数上限或关闭联调。'
  if(!team.enabled)return ''
  if(team.tasks.some(r=>!r.task.trim()))return '请填写两位助手的分工。'
  if(team.tasks.some(r=>r.agentId&&!pool.some(p=>p.id===r.agentId)))return '所选成员已停用、已删除或模型不可用，请重新选择。'
  if(team.tasks[0].agentId&&team.tasks[0].agentId===team.tasks[1].agentId)return '两项分工不能指定同一位成员。'
  return ''
}
function Roster({state,run,locked}){
  const profiles=state.agentProfiles||[],models=state.models
  const [draft,setDraft]=useState(null),[confirm,setConfirm]=useState(null),[saving,busy]=useState(false),[notice,notify]=useState('')
  const ref=useRef(null),add=useRef(null),list=useRef(null),pending=useRef(false)
  useEffect(()=>{if(draft)ref.current?.focus()},[draft?.id,!!draft])
  const block=locked||saving
  const normalizedName=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
  const invalid=draft&&(!draft.name.trim()?'请填写成员名称。':!models.includes(draft.model)?'请选择当前账户可用的模型。':!draft.capability.trim()?'请描述这位成员擅长的任务。':profiles.some(p=>p.id!==draft.id&&normalizedName(p.name)===normalizedName(draft.name))?'成员名称已被使用。':'')
  function focusBack(id){requestAnimationFrame(()=>{const btn=[...list.current?.querySelectorAll('[data-agent-edit]')||[]].find(b=>b.dataset.agentEdit===id);(btn||add.current)?.focus({preventScroll:true})})}
  function begin(p){setConfirm(null);notify('');setDraft(p?{...p}:{name:'',model:'',capability:'',enabled:true})}
  function change(key,value){setDraft(d=>({...d,[key]:value}));notify('')}
  async function commit(type,payload,onSuccess){
    if(pending.current||locked)return
    pending.current=true;busy(true);notify('')
    try{if(await run(type,payload,message=>notify('未保存：'+message)))onSuccess()}
    finally{pending.current=false;busy(false)}
  }
  function save(e){
    e.preventDefault()
    if(!draft||invalid||block)return
    const data={...(draft.id?{id:draft.id}:{}),name:draft.name.trim(),model:draft.model,capability:draft.capability.trim().replace(/[\t\r\n]+/g,' '),enabled:draft.enabled}
    commit('saveAgentProfile',data,()=>{setDraft(null);notify('已保存“'+data.name+'”。');focusBack(data.id)})
  }
  return <section className="agent-roster" aria-labelledby="agent-roster-title">
    <header className="ar-head"><div><h2 id="agent-roster-title">成员库</h2><p>为当前账户保存名称、模型和擅长的任务。编辑成员不调用模型。</p></div>
      <button type="button" className="ar-add" id="agent-add" ref={add} disabled={block||!!draft||profiles.length>=12||!models.length} onClick={()=>begin(null)}><Plus/>添加成员</button></header>
    {!models.length&&<p className="ar-status">当前没有可选模型。</p>}
    {profiles.length>=12&&<p className="ar-status">成员库已满（12 位）。</p>}
    {!!profiles.length&&<ul ref={list} className="ar-list">{profiles.map(p=>{
      const available=models.includes(p.model)
      return <li key={p.id} data-agent-id={p.id}>
        <div className="ar-profile-info"><div className="ar-title"><strong>{p.name}</strong>{!available?<small>模型不可用</small>:!p.enabled?<small>已停用</small>:null}</div>
          <span className="ar-model">{p.model}</span><p className="ar-capability">{p.capability}</p></div>
        <div className="ar-actions"><label title={!available?'模型不可用，不会被派出。可暂停启用或选择其他模型。':'允许主 Agent 选择这位成员'}>
          <input type="checkbox" data-agent-enabled={p.id} checked={p.enabled} disabled={block||!!draft||(!available&&!p.enabled)} aria-label={'启用 '+p.name} onChange={e=>{const enabled=e.target.checked;commit('saveAgentProfile',{id:p.id,name:p.name,model:p.model,capability:p.capability,enabled},()=>notify('已'+(enabled?'启用':'停用')+'“'+p.name+'”。'))}}/>启用</label>
          <button type="button" className="icon-btn" data-agent-edit={p.id} disabled={block||!!draft} aria-label={'编辑 '+p.name} title="编辑" onClick={()=>begin(p)}><Pencil/></button>
          <button type="button" className="icon-btn" data-agent-remove={p.id} disabled={block||!!draft} aria-label={'删除 '+p.name} title="删除" onClick={()=>{setConfirm(p.id);notify('')}}><Trash2/></button></div>
        {confirm===p.id&&<div className="ar-confirm" role="group" aria-label="确认删除成员"><span>删除“{p.name}”？以往的协同记录会保留。</span>
          <button type="button" onClick={()=>{setConfirm(null);focusBack(p.id)}} disabled={block}>取消</button><button type="button" className="ar-danger" id="agent-delete-confirm" disabled={block} onClick={()=>commit('removeAgentProfile',{id:p.id},()=>{setConfirm(null);notify('已删除“'+p.name+'”。');focusBack()})}>确认删除</button></div>}
      </li>})}</ul>}
    {!profiles.length&&!draft&&<div className="ar-empty"><Users/><div><strong>还没有成员</strong><p>例如，添加一位擅长界面设计的成员，再添加一位擅长后端接口的成员。</p></div></div>}
    {draft&&<form className="ar-editor" id="agent-editor" onSubmit={save}>
      <h3>{draft.id?'编辑成员':'添加成员'}</h3><div className="ar-fields">
        <label>名称<input ref={ref} id="agent-name" value={draft.name} maxLength={40} required disabled={block} onChange={e=>change('name',e.target.value)} placeholder="例如：界面设计师"/></label>
        <label>模型<select id="agent-model" value={draft.model} required disabled={block} onChange={e=>change('model',e.target.value)}>
          <option value="" disabled>选择可用模型</option>{draft.model&&!models.includes(draft.model)&&<option disabled value={draft.model}>{draft.model}（不可用）</option>}
          {models.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
        <label className="ar-full">擅长的任务<textarea id="agent-capability" value={draft.capability} maxLength={240} required disabled={block} rows={2} onChange={e=>change('capability',e.target.value)} placeholder="例如：设计页面布局、检查组件交互与可访问性"/></label>
      </div><div className="ar-editor-foot"><label><input type="checkbox" id="agent-enabled" checked={draft.enabled} disabled={block} onChange={e=>change('enabled',e.target.checked)}/>启用成员</label><span/>
        <button type="button" disabled={block} onClick={()=>{const id=draft.id;setDraft(null);notify('');focusBack(id)}}>取消</button>
        <button type="submit" className="ar-primary" id="agent-save" disabled={block||!!invalid}>{saving?'保存中…':'保存成员'}</button></div>
      {invalid&&<p className="ar-validation">{invalid}</p>}
    </form>}
    <div className="ar-notice" role="status" aria-live="polite">{notice}</div>
  </section>
}
export function AgentTeamSettings({state,session,team,setTeam,run}){
  const models=state.models,profiles=state.agentProfiles||[],pool=eligibleAgents(state)
  const locked=!!state.busy
  const options=models.map(m=><option key={m} value={m}>{m}</option>)
  const problem=teamIssue(team,state)
  function choose(i,patch){setTeam(t=>({...t,tasks:t.tasks.map((r,n)=>n===i?{...r,...patch}:r)}))}
  return <section className="ar-settings"><h1>协同</h1>
    <section className="ar-turn" aria-labelledby="ar-turn-title"><h2 id="ar-turn-title">下一条消息</h2>
      <label className="pref-row ar-mode"><span><b>主 Agent 自动调度</b><small>由主 Agent 决定是否分工。</small></span><input type="checkbox" id="auto-enable" checked={team.auto} disabled={locked||!models.length} onChange={e=>setTeam({...team,auto:e.target.checked,route:team.route||(profiles.length?'roster':'model'),enabled:false,peerCollaboration:false})}/></label>
      {team.auto&&<div className="ar-mode-fields">
        <label className="pref-row">调度方式<select id="auto-route" value={team.route} onChange={e=>setTeam({...team,route:e.target.value,peerCollaboration:false})}><option value="roster">按成员能力分工</option><option value="model">统一使用同一模型</option></select></label>
        {team.route==='roster'?<p className="ar-pool" id="auto-pool">{pool.length?'候选成员：'+pool.map(p=>p.name).join('、'):'没有可用成员。'}</p>:<label className="pref-row">助手模型<select aria-label="自动调度助手模型" value={team.model} onChange={e=>setTeam({...team,model:e.target.value})}><option value="">跟随主模型</option>{options}</select></label>}
        <label className="pref-row">最多派出<select id="auto-limit" value={team.limit} onChange={e=>setTeam({...team,limit:Number(e.target.value)})}>{[1,2,3].map(n=><option key={n} value={n}>{n} 名助手</option>)}</select></label>
        {team.route==='roster'&&<div className="ar-peer-setting">
          <label className="pref-row ar-mode"><span><b>成员直接联调</b><small>允许本轮成员互相提问、回复并复核。</small></span>
            <input type="checkbox" id="peer-collaboration" checked={!!team.peerCollaboration} disabled={locked||(!team.peerCollaboration&&Math.min(team.limit,pool.length)<2)} onChange={e=>setTeam({...team,peerCollaboration:e.target.checked})}/></label>
          <p className="ar-peer-note">{team.peerCollaboration?'仅发送给实际选中的只读成员。初始分析、回复、复核共最多 '+Math.min(team.limit,pool.length)*3+' 次助手运行，模型请求会额外计费。':Math.min(team.limit,pool.length)<2?'至少需要两位可用成员。':'联调用于核对接口、约定与分歧等问题，可能增加模型消费。'}</p>
        </div>}
      </div>}
      <label className="pref-row ar-mode"><span><b>手动分工</b><small>指定两名助手和各自的任务。</small></span><input type="checkbox" id="team-enable" checked={team.enabled} disabled={locked||!models.length} onChange={e=>setTeam({...team,enabled:e.target.checked,auto:false,peerCollaboration:false})}/></label>
      {team.enabled&&<div className="ar-mode-fields">{team.tasks.map((r,i)=>{
        const selected=profiles.find(p=>p.id===r.agentId)
        return <section className="pref-assistant" key={i}>
          {(profiles.length>0||r.agentId)&&<label className="pref-row">助手 {i+1} · 成员<select aria-label={'助手 '+(i+1)+' 成员'} value={r.agentId||''} onChange={e=>choose(i,{agentId:e.target.value})}><option value="">临时助手</option>
            {r.agentId&&!pool.some(p=>p.id===r.agentId)&&<option value={r.agentId} disabled>{selected?.name||'原成员'}（不可用）</option>}
            {pool.map(p=><option key={p.id} value={p.id} disabled={team.tasks.some((other,n)=>n!==i&&other.agentId===p.id)}>{p.name}</option>)}</select></label>}
          {r.agentId?<p className="ar-pool">{selected?[selected.model,selected.capability].join(' · '):'原成员已删除。'}</p>:<label className="pref-row">助手 {i+1} · 模型<select aria-label={'助手 '+(i+1)+' 模型'} value={r.model||session.model} onChange={e=>choose(i,{model:e.target.value})}>{options}</select></label>}
          <textarea aria-label={'助手 '+(i+1)+' 分工'} maxLength={800} rows={2} value={r.task} onChange={e=>choose(i,{task:e.target.value})}/>
        </section>})}</div>}
      {problem&&<p className="ar-status" role="alert">{problem}</p>}
      <p className="ar-footnote">协同仅对下一条消息生效。助手只读，可接收本轮问题和相关工作区资料；额外的模型请求按实际用量计费。</p>
    </section><Roster state={state} run={run} locked={locked}/></section>
}
