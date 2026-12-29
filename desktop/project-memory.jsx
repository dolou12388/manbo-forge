import React,{useEffect,useRef,useState} from 'react'
import {BookOpen,Bookmark,ChevronRight,AlertCircle,Plus,Pencil,Trash2,X} from 'lucide-react'
import {equalMemorySource,formatMemoryTime,memoryKinds,memoryRecordIssue,memorySourceLabel,memorySourceOptions} from './context-memory-format.mjs'

const safeError=e=>typeof e==='string'&&e.trim()?e.slice(0,180):'操作未完成，请重试。'
function SourceField({draft,change,sourceOptions,initial,state,projectId,disabled}){
  const same=sourceOptions.find(x=>equalMemorySource(x.source,draft.source))
  const sourceChoice=draft.source?.type==='manual'?'manual':same?.id||'original'
  return <label className="memory-field">来源<select id="memory-source" value={sourceChoice} disabled={disabled} onChange={e=>{
    const value=e.target.value
    if(value==='manual')change('source',{type:'manual'})
    else if(value==='original'&&initial?.source)change('source',{...initial.source})
    else{
      const option=sourceOptions.find(x=>x.id===value)
      if(option)change('source',{...option.source})
    }
  }}>
    <option value="manual">手动记录</option>
    {sourceChoice==='original'&&<option value="original">{initial?.sourceValid===false?'原来源已不可用':memorySourceLabel(draft.source,state,projectId)}</option>}
    {!!sourceOptions.length&&<optgroup label="当前会话的已完成对话">{sourceOptions.map(o=><option value={o.id} key={o.id}>{o.label}</option>)}</optgroup>}
  </select></label>
}
function MemoryEditor({state,session,data,original,suggestion,scope,close,run}) {
  const [draft,setDraft]=useState(()=>suggestion?{...suggestion}:({kind:original?.kind||'fact',title:original?.title||'',content:original?.content||'',source:{...(original?.source||{type:'manual'})}}))
  const [pending,setPending]=useState(false),[error,setError]=useState('')
  const version=useRef(data.revision),inFlight=useRef(false),mounted=useRef(true),title=useRef(null)
  useEffect(()=>{mounted.current=true;title.current?.focus();return()=>{mounted.current=false}},[])
  const wrongScope=scope!==session.projectId||!data.available
  const stale=data.revision!==version.current||wrongScope
  const blocked=!!state.busy||!!state.approval||!!state.tasks?.length
  const options=memorySourceOptions(session,state)
  const originalInvalid=original?.sourceValid===false&&equalMemorySource(draft.source,original.source)
  const change=(k,v)=>{setDraft(prev=>({...prev,[k]:v}));setError('')}
  async function save(e){
    e.preventDefault()
    if(inFlight.current||stale||blocked||originalInvalid)return
    const issue=memoryRecordIssue(draft)
    if(issue){setError(issue);return}
    inFlight.current=true;setPending(true);setError('')
    try{
      const ok=await run('memorySave',{...(original?{id:original.id}:{}),kind:draft.kind,title:draft.title.trim(),content:draft.content.trim(),source:draft.source,revision:version.current},msg=>{if(mounted.current)setError(safeError(msg))})
      if(mounted.current){if(ok)close(true);else setError(previous=>previous||'未保存，请重试。')}
    }finally{inFlight.current=false;if(mounted.current)setPending(false)}
  }
  return <form id="memory-editor" className="memory-editor" onSubmit={save} aria-label={original?'编辑项目记忆':'新建项目记忆'}>
    <header><h3>{original?'编辑记忆':'新建记忆'}</h3><button type="button" className="icon-btn" title="取消编辑" aria-label="取消编辑记忆" disabled={pending} onClick={()=>close(false)}><X/></button></header>
    <div className="memory-fields">
      <label className="memory-field memory-kind">类别<select id="memory-kind" disabled={pending||blocked} value={draft.kind} onChange={e=>change('kind',e.target.value)}>{Object.entries(memoryKinds).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label className="memory-field">标题<input id="memory-title" ref={title} value={draft.title} maxLength={80} disabled={pending||blocked} onChange={e=>change('title',e.target.value)} required placeholder="例如：数据库迁移约定"/></label>
      <label className="memory-field memory-full">内容<textarea id="memory-content" rows={4} maxLength={1200} value={draft.content} disabled={pending||blocked} onChange={e=>change('content',e.target.value)} required/></label>
      <SourceField draft={draft} change={change} sourceOptions={options} initial={original} state={state} projectId={scope} disabled={pending||blocked}/>
    </div>
    <p className="cm-note">请勿记录密钥或绝对路径；使用脱敏描述和项目相对路径。</p>
    {originalInvalid&&<p className="cm-note warn" role="status"><AlertCircle/>原来源已不可用，请选择有效来源或手动记录。</p>}
    {stale&&<p className="cm-note warn" role="alert"><AlertCircle/>{wrongScope?'当前项目已变化，草稿不会提交到其他项目。':'记忆已更新，草稿保留。请重新打开编辑。'}</p>}
    {blocked&&<p className="cm-note" role="status">任务运行期间不能修改项目记忆。</p>}
    {error&&<p className="cm-note warn" role="alert"><AlertCircle/>{error}</p>}
    <footer><button type="button" onClick={()=>close(false)} disabled={pending}>取消</button><button type="submit" id="memory-save" className="primary" disabled={pending||blocked||stale||originalInvalid||!draft.title.trim()||!draft.content.trim()}>{pending?'保存中…':'保存'}</button></footer>
  </form>
}

function MemoryRow({entry,state,scope,blocked,edit,remove,confirm,clear,pending,mutate,revision}){
  return <div className="memory-row" data-memory-id={entry.id}>
    <div className="memory-row-main">
      <details className="memory-entry"><summary><ChevronRight/><span className="memory-kind-tag">{memoryKinds[entry.kind]||'记忆'}</span><strong>{entry.title}</strong></summary>
        <div className="memory-entry-content"><p>{entry.content}</p><small>{memorySourceLabel(entry.source,state,scope)}{entry.sourceValid===false?'（原来源不可用，请核对内容）':''}{formatMemoryTime(entry.updatedAt)&&' · '+formatMemoryTime(entry.updatedAt)}</small></div>
      </details>
      <div className="memory-action-buttons"><button type="button" className="icon-btn" data-memory-edit={entry.id} aria-label={'编辑 '+entry.title} title="编辑记忆" disabled={blocked} onClick={()=>edit(entry)}><Pencil/></button><button type="button" className="icon-btn" data-memory-remove={entry.id} aria-label={'删除 '+entry.title} title="删除记忆" disabled={blocked} onClick={()=>remove(entry.id)}><Trash2/></button></div>
    </div>
    {entry.sourceValid===false&&<small className="cm-note warn">原来源不可用</small>}
    {confirm?.id===entry.id&&<div className="memory-confirm" role="group" aria-label="确认删除记忆">
      <p>{confirm.revision!==revision?'项目记忆已更新，请重新选择。':'删除“'+entry.title+'”？已发送的会话记录不会改变。'}</p><div><button type="button" onClick={clear} disabled={pending}>取消</button><button type="button" className="memory-danger" id="memory-remove-confirm" disabled={blocked||confirm.revision!==revision} onClick={()=>mutate('memoryRemove',{id:entry.id,revision:confirm.revision})}>确认删除</button></div>
    </div>}
  </div>
}

export function ProjectMemoryPanel({state,session,run}){
  const data=state.projectMemory||{available:false,enabled:false,revision:0,entries:[]}
  const scope=useRef(session.projectId),sameScope=scope.current===session.projectId
  const project=state.projects?.find(p=>p.id===scope.current)
  const [editor,setEditor]=useState(null),[confirm,setConfirm]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState('')
  const inFlight=useRef(false),mounted=useRef(true),list=useRef(null),add=useRef(null)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const blocked=pending||!sameScope||!data.available||!!state.busy||!!state.approval||!!state.tasks?.length
  const entries=sameScope&&data.available?data.entries||[]:[]
  function edit(entry){setConfirm(null);setError('');setEditor({entry})}
  function closeEditor(){const id=editor?.entry?.id;setEditor(null);requestAnimationFrame(()=>{const target=id?[...list.current?.querySelectorAll('[data-memory-edit]')||[]].find(e=>e.dataset.memoryEdit===id):null;(target||add.current)?.focus({preventScroll:true})})}
  async function mutate(type,value){
    if(inFlight.current||blocked)return false
    inFlight.current=true;setPending(true);setError('')
    try{
      const ok=await run(type,value,msg=>{if(mounted.current)setError(safeError(msg))})
      if(mounted.current){if(ok)setConfirm(null);else setError(old=>old||'操作未完成，请重试。')}
      return ok
    }finally{inFlight.current=false;if(mounted.current)setPending(false)}
  }
  return <section id="project-memory-panel" className="project-memory-panel" aria-labelledby="project-memory-title">
    <header className="cm-panel-head"><div><h2 id="project-memory-title"><Bookmark/>项目记忆</h2>{project?.name&&<small>{project.name}</small>}</div>{sameScope&&data.available&&<button type="button" id="memory-add" ref={add} disabled={blocked||!!editor||entries.length>=100} onClick={()=>edit(null)}><Plus/>添加</button>}</header>
    {!sameScope||!data.available?<p className="cm-note">{sameScope?'当前会话没有可用的项目记忆。':'项目已变化，请重新打开设置。'}</p>:
      <div className="pref-row cm-memory-enable"><div><label htmlFor="project-memory-enabled">使用项目记忆</label><small id="memory-enable-note">仅此项目。启用后，相关记忆文字可能随本项目的模型请求发送；不会自动保存对话。</small></div><input className="pref-toggle" type="checkbox" id="project-memory-enabled" aria-describedby="memory-enable-note" checked={!!data.enabled} disabled={blocked||!!editor} onChange={e=>mutate('memoryEnable',{enabled:e.target.checked,revision:data.revision})}/></div>}
    {data.storageFault===true&&<p className="cm-note warn" role="status"><AlertCircle/>保存失败，项目记忆已暂停。</p>}
    {error&&<p className="cm-note warn" role="alert"><AlertCircle/>{error}</p>}
    {entries.length>=100&&<p className="cm-note">本项目已保存 100 条记忆。</p>}
    {!editor&&sameScope&&data.enabled&&data.available&&!data.storageFault&&data.suggestions?.length>0&&<div className="memory-suggestions">
      <small>来自本会话的记忆建议 · 确认后保存</small>
      {data.suggestions.map(note=><button type="button" key={note.source.turnId} disabled={blocked} onClick={()=>{setConfirm(null);setError('');setEditor({suggestion:note})}}>
        <span>{note.kind==='todo'?'待办':'决策'}</span><span>{note.content}</span><span>审阅</span>
      </button>)}
    </div>}
    {editor&&<MemoryEditor suggestion={editor.suggestion} key={editor.entry?.id||'new'} state={state} session={session} data={data} original={editor.entry} scope={scope.current} close={closeEditor} run={run}/>}
    {sameScope&&data.available&&(entries.length?<div className="memory-list" ref={list}>{entries.map(entry=><MemoryRow key={entry.id} {...{entry,state,scope:scope.current,blocked:blocked||!!editor,edit,confirm,clear:()=>setConfirm(null),remove:id=>{setError('');setConfirm({id,revision:data.revision})},pending,mutate,revision:data.revision}}/>)}</div>:!editor&&<div className="memory-empty"><BookOpen/>还没有项目记忆</div>)}
  </section>
}

// Display only reference metadata that the trusted broker attached to THIS
// answer. Never parse model-authored syntax into these indicators.
export function MemoryRefs({refs}){
  if(!Array.isArray(refs)||!refs.length)return null
  const items=refs.filter(r=>r&&typeof r.id==='string'&&typeof r.title==='string'&&Object.hasOwn(memoryKinds,r.kind)).slice(0,20)
  if(!items.length)return null
  return <details className="memory-refs"><summary title="本轮提供给模型的项目记忆；不代表内容已核实"><Bookmark/>项目记忆 {items.length} 项<ChevronRight/></summary>
    <ul>{items.map(r=><li key={r.id}><span>{memoryKinds[r.kind]}</span><strong>{r.title}</strong><small>{r.source?.type==='session'?'历史对话':'手动记录'}{formatMemoryTime(r.updatedAt)&&' · '+formatMemoryTime(r.updatedAt)}</small></li>)}</ul>
  </details>
}
