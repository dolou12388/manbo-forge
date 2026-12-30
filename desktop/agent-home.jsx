import React,{useState,useRef,useEffect} from 'react'
import {createPortal} from 'react-dom'
import {UserRoundPlus,UserRound,Settings2,Plus,X} from 'lucide-react'

export function AddMember({open,locked,label="添加常驻成员"}){
  return <button className="icon-btn project-new" title={label} aria-label={label} disabled={locked} onClick={open}><UserRoundPlus/></button>
}
export function MemberRow({state,member,run,edit,locked,children}){
  const current=state.member?.id===member.id
  return <div className="member-group">
    <div className="nav-row">
      <button className="nav-label" title={member.name+' · 主会话'} onClick={()=>run('select',member.homeId)}><UserRound/><span>{member.name}</span></button>
      {current&&<>
        <button className="icon-btn" title="成员设置" aria-label="成员设置" disabled={locked} onClick={edit}><Settings2/></button>
        <button className="icon-btn" title="新建成员会话" aria-label="新建成员会话" disabled={locked} onClick={()=>run('memberChat',{scope:state.rendererScope,id:member.id,revision:member.revision,projectId:member.projectId})}><Plus/></button>
      </>}
    </div>
    {current&&children}
  </div>
}

export function MemberEditor({state,project,initial,close,run}){
  const dialog=useRef(null)
  const [error,fail]=useState(''),[saving,wait]=useState(false)
  const [form,set]=useState(()=>({...initial,note:''}))
  const [levels,options]=useState([])
  useEffect(()=>{
    let current=true
    options([])
    window.manbo.invoke('memberLevels',{model:form.model,scope:state.rendererScope},state.active)
      .then(reply=>{if(current)options(reply?.levels||[])}).catch(()=>{})
    return ()=>{current=false}
  },[form.model,state.rendererScope,state.active])
  const change=fields=>set(v=>({...v,...fields}))
  const bind=k=>({value:form[k],onChange:e=>change({[k]:e.target.value})})
  const available=state.skills?.items?.filter(i=>i.available)||[]
  const editing=!!initial.id
  useEffect(()=>{const el=dialog.current;el.showModal();return ()=>el.close()},[])
  async function submit(e){
    e.preventDefault()
    if(saving)return
    wait(true);fail('')
    const ok=await run(editing?'memberEdit':'memberCreate',{...form,scope:state.rendererScope,projectId:project.id},fail)
    if(ok)close()
    else wait(false)
  }
  return createPortal(<dialog ref={dialog} aria-labelledby="member-title" className="member-editor" onCancel={e=>{e.preventDefault();if(!saving)close()}}>
    <form onSubmit={submit}><header><div><small>{project.name}</small><h2 id="member-title">{editing?'成员设置':'添加常驻成员'}</h2></div>
      <button type="button" className="icon-btn" aria-label="关闭" disabled={saving} onClick={close}><X/></button></header>
    <fieldset disabled={saving}>
      {!editing&&state.agentProfiles?.length>0&&<label>从助手档案填入<select defaultValue="" onChange={e=>{
        const p=state.agentProfiles.find(p=>p.id===e.target.value)
        if(p)change({name:p.name,model:p.model,capability:p.capability,effort:'default'})
      }}><option value="">自定义</option>{state.agentProfiles.filter(p=>p.enabled&&state.models.includes(p.model)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label>名称<input required autoFocus maxLength={40} {...bind('name')}/></label>
      <label>职责<input maxLength={240} placeholder="例如，负责后端接口与测试" {...bind('capability')}/></label>
      <div className="member-options"><label>新会话模型<select required value={form.model} onChange={e=>change({model:e.target.value,effort:'default'})}>
        {!state.models.includes(form.model)&&<option value="">选择模型</option>}{state.models.map(m=><option key={m}>{m}</option>)}</select></label>
        <label>思考强度<select {...bind('effort')}><option value="default">默认</option>{levels.map(v=><option key={v}>{v}</option>)}</select></label>
        <label>新会话权限<select {...bind('permission')}><option value="default">逐项确认</option><option value="inherit">跟随全局设置</option></select></label></div>
      <label>人设 · SOUL.md<textarea rows={3} maxLength={3000} placeholder="工作习惯、表达方式与偏好" {...bind('soul')}/></label>
      <details open={!!form.facts.length}><summary>记忆 · MEMORY.md</summary>
        {form.facts.map(f=><label key={f.id}>用户记录 · 修订 {f.revision}<textarea rows={2} maxLength={1000} value={f.text} placeholder="保存后忘记此条" onChange={e=>change({facts:form.facts.map(x=>x===f?{...x,text:e.target.value}:x)})}/></label>)}
        <label>新增记忆<textarea rows={2} maxLength={1000} {...bind('note')}/></label></details>
      {editing&&<details><summary>绑定技能 · {form.skills.length}</summary>
        {[...new Set([...form.skills,...available.map(i=>i.id)])].map(id=><label className="member-check" key={id}><input type="checkbox" checked={form.skills.includes(id)} onChange={e=>change({skills:e.target.checked?[...form.skills,id]:form.skills.filter(x=>x!==id)})}/>{available.find(i=>i.id===id)?.name||id}</label>)}</details>}
      {!editing&&!state.agentHomes?.length&&<small>首次创建会备份并升级本机加密会话。旧版客户端无法打开升级后的记录。</small>}
    </fieldset>
    {error&&<div role="alert">{error}</div>}
    <footer><button type="button" disabled={saving} onClick={close}>取消</button><button className="primary" disabled={saving}>{editing?'保存':'创建并打开'}</button></footer>
    </form></dialog>,document.body)
}
export const blankMember=model=>({name:'',model:model||'',capability:'',effort:'default',permission:'default',soul:'',facts:[],skills:[]})

export function GitBaseline({state,run}){
  const ref=useRef(null),plan=state.gitSetup
  const [busy,setBusy]=useState(false)
  useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close()},[])
  async function decide(type){
    if(busy)return
    setBusy(true)
    await run(type,{scope:state.rendererScope,projectId:plan.projectId,id:plan.id})
    setBusy(false)
  }
  return createPortal(<dialog className="member-editor discussion" aria-labelledby="git-baseline" ref={ref} onCancel={e=>{e.preventDefault();decide('collaborationCancel')}}>
    <h2 id="git-baseline">确认首次本地提交</h2>
    <p style={{overflowWrap:'anywhere'}}>{plan.root}</p>
    <p>将在此目录创建 Git 仓库，提交以下 {plan.files.length} 个文件。已过滤忽略项、常见凭证、依赖、构建产物和大文件。请检查是否还有敏感文件。</p>
    <pre tabIndex={0} style={{maxHeight:'40vh',overflow:'auto',userSelect:'text'}}>{plan.files.join('\n')||'创建空的初始提交'}</pre>
    <footer><button disabled={busy} onClick={()=>decide('collaborationCancel')}>保持默认模式</button>
      <button id="confirm-baseline" className="primary" disabled={busy} onClick={()=>decide('collaborationConfirm')}>创建本地基线并开启协同</button></footer>
  </dialog>,document.body)
}
