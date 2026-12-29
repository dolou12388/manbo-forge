import React,{useState} from 'react'

export function SkillFileEditor({sid,mode,project,disabled,close,onSaved}){
  const create=mode==='create'
  const [scope,setScope]=useState(project?'project':'global'),[name,setName]=useState(''),[description,setDescription]=useState(''),[body,setBody]=useState('')
  const [busy,setBusy]=useState(false),[issue,setIssue]=useState('')
  async function submit(e){
    e.preventDefault();if(busy||disabled)return
    setBusy(true);setIssue('')
    try{
      const r=await window.manbo.skillFiles(sid,mode,scope,create?{name,description,body}:undefined)
      if(!r||r.error)throw Error(r?.error||'技能未保存')
      if(!r.canceled)onSaved(r.name)
    }catch(e){setIssue(e.message||'技能未保存')}
    finally{setBusy(false)}
  }
  return <form aria-label={create?'创建技能':'从本地安装技能'} className="skill-file-editor" onSubmit={submit}>
    <fieldset disabled={busy||disabled}><legend>{create?'创建技能':'从本地安装技能'}</legend>
    <div className="skill-file-first">{create&&<label>名称<input autoFocus required id="skill-new-name" placeholder="my-skill" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={64} value={name} onChange={e=>setName(e.target.value)}/></label>}
      <label>保存到<select aria-label="技能保存范围" id="skill-write-scope" value={scope} onChange={e=>setScope(e.target.value)}>{project&&<option value="project">当前项目</option>}<option value="global">全局技能</option></select></label></div>
      {create&&<><label>用途<input id="skill-new-description" maxLength={1024} required placeholder="何时使用此技能" value={description} onChange={e=>setDescription(e.target.value)}/></label>
        <label>技能正文<textarea id="skill-new-body" maxLength={98304} required rows="4" placeholder="写下要遵循的步骤…" value={body} onChange={e=>setBody(e.target.value)}/></label></>}
      {issue&&<p role="alert">{issue}</p>}<div className="skill-file-buttons"><button type="button" onClick={close}>取消</button><button id="skill-write-submit" type="submit">{create?'保存技能':'选择技能目录…'}</button></div>
    </fieldset></form>
}