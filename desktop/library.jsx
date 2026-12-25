import React,{useEffect,useMemo,useRef,useState} from 'react'
import {Search,Archive,Folder,MessageSquare,ArrowUpRight,ArchiveRestore,ArrowLeft,PanelLeft,ChevronRight,X,Trash2,AlertCircle,CheckCircle2} from 'lucide-react'
import {libraryRows,matchingRows,restoreTarget} from './library-state.mjs'
import {deletePlanMatches,sessionDeletionPlan} from './session-delete-ui.mjs'

const time=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'})
function date(n){return n>0&&Number.isFinite(n)?time.format(n):''}
const safeError=msg=>typeof msg==='string'&&msg.trim()?msg.slice(0,180):'未能删除会话，请重试。'

function DeleteConfirm({plan,state,name,run,close,complete,inline=false}){
  const [pending,setPending]=useState(false),[error,setError]=useState('')
  const mounted=useRef(true),inFlight=useRef(false),cancel=useRef(null)
  useEffect(()=>{mounted.current=true;cancel.current?.focus();return()=>{mounted.current=false}},[])
  const bulk=plan?.payload?.scope==='archived'
  const valid=deletePlanMatches(plan,state)
  async function perform(){
    if(inFlight.current||!valid)return
    inFlight.current=true;setPending(true);setError('')
    try{
      const ok=await run(plan.type,plan.payload,msg=>{if(mounted.current)setError(safeError(msg))})
      if(mounted.current){if(ok)complete?.(plan.payload.count);else setError(old=>old||'未能删除会话，请重试。')}
    }finally{inFlight.current=false;if(mounted.current)setPending(false)}
  }
  return <div className={'delete-confirm-body'+(inline?' inline-delete-confirm':'')} role={inline?'group':undefined} aria-labelledby="delete-confirm-title">
    <header><AlertCircle aria-hidden="true"/><h2 id="delete-confirm-title">{bulk?'永久删除归档会话？':'永久删除会话？'}</h2></header>
    {bulk?<p>永久删除当前账号全部 <strong>{plan.payload.count} 条单独归档的会话</strong>及其记录、附件，不受当前筛选限制。随项目归档但未单独归档的会话、项目本身均保留。</p>:<p>永久删除「<strong>{name||'此会话'}</strong>」的会话记录及其附件。</p>}
    <p className="delete-risk"><strong>无法撤销。</strong> 不会删除项目文件、独立项目记忆或其他会话，也不会回滚已执行的操作。</p>
    {!valid&&<p className="delete-error" role="alert">会话状态已变化或当前不可删除，请取消后重新确认。</p>}
    {error&&<p className="delete-error" role="alert">{error}</p>}
    <footer><button type="button" id="delete-cancel" ref={cancel} disabled={pending} onClick={close}>取消</button><button type="button" id={bulk?'delete-archived-confirm':'delete-session-confirm'} className="delete-primary" disabled={pending||!valid} onClick={perform}>{pending?'删除中…':bulk?'删除 '+plan.payload.count+' 条会话':'永久删除'}</button></footer>
  </div>
}

export function PermanentDeleteDialog({target,state,run,close}){
  // Freeze the scope once when the confirmation is opened. A newer state can
  // invalidate the confirmation, never expand or silently replace its target.
  const captured=useRef(target.plan||sessionDeletionPlan(state,{id:target.id}))
  const dialog=useRef(null)
  useEffect(()=>{const d=dialog.current;d.showModal();return()=>d.close()},[])
  const plan=captured.current
  return <dialog ref={dialog} className="permanent-delete-dialog" aria-label="永久删除会话" onCancel={e=>{e.preventDefault();if(!dialog.current.querySelector('#delete-cancel')?.disabled)close()}}>
    {plan.payload?<DeleteConfirm {...{plan,state,name:state.sessions?.find(s=>s.id===target.id)?.title||target.name,run,close,complete:close}}/>:<div className="delete-confirm-body"><h2>无法删除会话</h2><p className="delete-error" role="alert">{plan.reason}</p><footer><button type="button" id="delete-cancel" autoFocus onClick={close}>关闭</button></footer></div>}
  </dialog>
}

export function Library({mode,state,run,back,toggle,pick,focusKey,notice,embedded=false}){
  const archive=mode==='archive'
  const [query,queryTo]=useState(''),[kind,setKind]=useState('all'),[project,into]=useState(null),[working,work]=useState(false),[confirmation,setConfirmation]=useState(null)
  const input=useRef(),rows=useMemo(()=>libraryRows(state.projects,state.sessions),[state.projects,state.sessions])
  useEffect(()=>{queryTo('');setKind('all');into(null);setConfirmation(null);input.current?.focus()},[mode,focusKey])
  const group=rows.find(r=>r.kind==='project'&&r.id===project)
  const all=matchingRows(rows,{mode,query,project}),shown=all.filter(r=>kind==='all'||r.kind===kind)
  const counts=k=>all.filter(r=>k==='all'||r.kind===k).length
  const deleting=!!confirmation
  const bulk=sessionDeletionPlan(state,{scope:'archived'}),archiveCount=state.sessionDeletion?.archivedCount||0
  function requestDelete(row){
    const proposed=sessionDeletionPlan(state,row?{id:row.id}:{scope:'archived'})
    if(!proposed.payload)return
    setConfirmation({plan:proposed,name:row?.name})
  }
  async function restore(r){
    const target=restoreTarget(r)
    if(!target||working||deleting)return
    work(true)
    try{if(await run(target.type,{id:target.id,archived:false})){
      notice('已恢复'+(target.type==='archiveProject'?'项目「':'对话「')+target.name+'」'+(r.own&&r.parentArchived?'，这条对话仍可单独恢复。':''))
      if(target.type==='archiveProject'&&archive&&project)into(null)
    }}finally{work(false)}
  }
  return <section className={'library-view'+(embedded?' embedded-archive':'')} aria-label={archive?'归档库':'搜索项目和对话'}>
    {!embedded&&<header className="main-header library-header"><button className="icon-btn sidebar-toggle" aria-label="切换侧栏" onClick={toggle}><PanelLeft/></button><button className="library-back" id="library-back" onClick={back}><ArrowLeft/>返回对话</button></header>}
    <div className="library-scroll"><div className="library-content">
      <div className="library-title">{!embedded&&<div className="library-symbol">{archive?<Archive/>:<Search/>}</div>}<h1>{archive?'归档':'搜索'}</h1>
        {archive&&state.sessionDeletion&&<button type="button" id="delete-archived-all" className="archive-delete-all" disabled={!bulk.payload||working||deleting} title={bulk.reason||'删除全部单独归档会话，不受筛选限制'} onClick={()=>requestDelete(null)}><Trash2/>删除归档会话{archiveCount>0&&<span>{archiveCount}</span>}</button>}
      </div>
      {archive&&<p className="library-intro">归档内容可恢复；永久删除不可撤销。</p>}
      {archive&&state.sessionDeletion?.pendingCleanupCount>0&&<p className="archive-cleanup-note" role="status"><AlertCircle/>有 {state.sessionDeletion.pendingCleanupCount} 项本地清理待下次启动重试；已删除会话不会恢复。</p>}
      {archive&&archiveCount>0&&!bulk.payload&&state.sessionDeletion?.available&&!state.sessionDeletion?.busy&&<p className="archive-cleanup-note" role="status"><AlertCircle/>{bulk.reason}</p>}
      {confirmation&&<DeleteConfirm key={confirmation.plan.payload.scope==='archived'?'bulk':confirmation.plan.payload.id} plan={confirmation.plan} name={confirmation.name} state={state} run={run} inline close={()=>setConfirmation(null)} complete={count=>{setConfirmation(null);notice('已永久删除 '+count+' 条会话')}}/>}
      <div className="library-find"><Search/><input ref={input} id="library-query" aria-label="搜索项目名或对话标题" placeholder={archive?'搜索归档的项目或对话':'搜索所有项目和对话，包括归档'} value={query} onChange={e=>queryTo(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){if(query){e.preventDefault();e.stopPropagation();queryTo('')}else if(!embedded)back()}}}/>{query&&<button className="icon-btn" aria-label="清除搜索" onClick={()=>{queryTo('');input.current?.focus()}}><X/></button>}</div>
      {group?<button className="library-group-back" onClick={()=>into(null)}><ArrowLeft/>{group.name} · 项目内对话</button>:<div className="library-tabs" role="group" aria-label="筛选类型">{[['all','全部'],['project','项目'],['chat','对话']].map(([key,label])=><button key={key} data-library-kind={key} aria-pressed={kind===key} onClick={()=>setKind(key)}>{label}<small>{counts(key)}</small></button>)}</div>}
      <div className="library-rows" role="list">{shown.map(r=>{
        const isProject=r.kind==='project',target=restoreTarget(r),day=date(r.date),icon=isProject?<Folder/>:<MessageSquare/>
        const deletable=archive&&!isProject&&state.sessionDeletion
        const plan=deletable?sessionDeletionPlan(state,{id:r.id}):null
        const meta=[isProject?r.count+' 条对话':r.projectName,r.parentArchived?(r.own?'已单独归档 · 项目也已归档':'随项目归档'):!archive&&r.archived?'已归档':'',day].filter(Boolean).join(' · ')
        const browse=()=>{if(isProject){into(r.id);setKind('all');queryTo('')}else if(!r.archived)pick?.(r.id)}
        return <div role="listitem" className="library-row" key={r.kind+r.id} data-library-row={r.id}>
          <span className={'library-row-icon '+r.kind}>{icon}</span>
          {isProject||!r.archived?<button className="library-info" onClick={browse} title={isProject?'查看项目中的对话':'打开对话'}><strong>{r.name}{isProject&&<ChevronRight/>}</strong><small>{meta}</small></button>:<div className="library-info"><strong>{r.name}</strong><small>{meta}</small></div>}
          <div className="library-row-actions">{target?<button className="restore-button" data-restore-row={r.id} disabled={working||deleting||!!state.tasks.length} title={state.tasks.length?'请等待运行中的任务结束':r.parentArchived?'先恢复所属项目；单独归档的对话会保留':'恢复到侧栏原位置'} onClick={()=>restore(r)}><ArchiveRestore/>{r.parentArchived?'恢复项目':'恢复'}</button>:!isProject&&<button className="library-open" onClick={browse} aria-label={'打开'+r.name}><ArrowUpRight/></button>}
            {deletable&&<button type="button" className="archive-delete-row" data-delete-row={r.id} aria-label={'永久删除 '+r.name} title={plan.reason||'永久删除会话'} disabled={!plan.payload||working||deleting} onClick={()=>requestDelete(r)}><Trash2/></button>}
          </div>
        </div>
      })}</div>
      {!shown.length&&<div className="library-empty">{archive&&!query?<Archive/>:<Search/>}<h2>{query?'没有匹配的结果':group?'这个项目没有可显示的对话':archive?'这里还没有归档内容':'暂时没有内容'}</h2><p>{query?'试试对话标题或项目名称。':archive?'从侧栏对话或项目旁的「···」选择归档。':'新建对话后，它会出现在这里。'}</p></div>}
    </div></div>
  </section>
}
export function ArchiveSettings({state,run}){
  const [feedback,setFeedback]=useState('')
  useEffect(()=>{if(!feedback)return;const timeout=setTimeout(()=>setFeedback(''),5000);return()=>clearTimeout(timeout)},[feedback])
  return <div className="archive-settings">
    <Library mode="archive" state={state} run={run} embedded notice={setFeedback}/>
    {feedback&&<div className="archive-feedback" role="status"><CheckCircle2/>{feedback}</div>}
  </div>
}

