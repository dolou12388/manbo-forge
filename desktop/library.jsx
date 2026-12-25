import React,{useEffect,useMemo,useRef,useState} from 'react'
import {Search,Archive,Folder,MessageSquare,ArrowUpRight,ArchiveRestore,ArrowLeft,PanelLeft,ChevronRight,X} from 'lucide-react'
import {libraryRows,matchingRows,restoreTarget} from './library-state.mjs'

const time=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'})
function date(n){return n>0&&Number.isFinite(n)?time.format(n):''}
export function Library({mode,state,run,back,toggle,pick,focusKey,notice}){
  const archive=mode==='archive'
  const [query,queryTo]=useState(''),[kind,setKind]=useState('all'),[project,into]=useState(null),[working,work]=useState(false)
  const input=useRef(),rows=useMemo(()=>libraryRows(state.projects,state.sessions),[state.projects,state.sessions])
  useEffect(()=>{queryTo('');setKind('all');into(null);input.current?.focus()},[mode,focusKey])
  const group=rows.find(r=>r.kind==='project'&&r.id===project)
  const all=matchingRows(rows,{mode,query,project}),shown=all.filter(r=>kind==='all'||r.kind===kind)
  const counts=k=>all.filter(r=>k==='all'||r.kind===k).length
  async function restore(r){
    const target=restoreTarget(r)
    if(!target||working)return
    work(true)
    try{if(await run(target.type,{id:target.id,archived:false})){
      notice('已恢复'+(target.type==='archiveProject'?'项目「':'对话「')+target.name+'」'+(r.own&&r.parentArchived?'，这条对话仍可单独恢复。':''))
      if(target.type==='archiveProject'&&archive&&project)into(null)
    }}finally{work(false)}
  }
  return <section className="library-view" aria-label={archive?'归档库':'搜索项目和对话'}>
    <header className="main-header library-header"><button className="icon-btn sidebar-toggle" aria-label="切换侧栏" onClick={toggle}><PanelLeft/></button><button className="library-back" id="library-back" onClick={back}><ArrowLeft/>返回对话</button></header>
    <div className="library-scroll"><div className="library-content">
      <div className="library-title"><div className="library-symbol">{archive?<Archive/>:<Search/>}</div><h1>{archive?'归档':'搜索'}</h1></div>
      {archive&&<p className="library-intro">归档不会删除内容。恢复后，可以从原来的位置继续对话。</p>}
      <div className="library-find"><Search/><input ref={input} id="library-query" aria-label="搜索项目名或对话标题" placeholder={archive?'搜索归档的项目或对话':'搜索所有项目和对话，包括归档'} value={query} onChange={e=>queryTo(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){if(query)queryTo('');else back()}}}/>{query&&<button className="icon-btn" aria-label="清除搜索" onClick={()=>{queryTo('');input.current?.focus()}}><X/></button>}</div>
      {group?<button className="library-group-back" onClick={()=>into(null)}><ArrowLeft/>{group.name} · 项目内对话</button>:<div className="library-tabs" role="group" aria-label="筛选类型">{[['all','全部'],['project','项目'],['chat','对话']].map(([key,label])=><button key={key} data-library-kind={key} aria-pressed={kind===key} onClick={()=>setKind(key)}>{label}<small>{counts(key)}</small></button>)}</div>}
      <div className="library-rows" role="list">{shown.map(r=>{
        const isProject=r.kind==='project',target=restoreTarget(r),day=date(r.date),icon=isProject?<Folder/>:<MessageSquare/>
        const meta=[isProject?r.count+' 条对话':r.projectName,r.parentArchived?(r.own?'已单独归档 · 项目也已归档':'随项目归档'):!archive&&r.archived?'已归档':'',day].filter(Boolean).join(' · ')
        const browse=()=>{if(isProject){into(r.id);setKind('all');queryTo('')}else if(!r.archived)pick(r.id)}
        return <div role="listitem" className="library-row" key={r.kind+r.id} data-library-row={r.id}>
          <span className={'library-row-icon '+r.kind}>{icon}</span>
          {isProject||!r.archived?<button className="library-info" onClick={browse} title={isProject?'查看项目中的对话':'打开对话'}><strong>{r.name}{isProject&&<ChevronRight/>}</strong><small>{meta}</small></button>:<div className="library-info"><strong>{r.name}</strong><small>{meta}</small></div>}
          {target?<button className="restore-button" data-restore-row={r.id} disabled={working||!!state.tasks.length} title={state.tasks.length?'请等待运行中的任务结束':r.parentArchived?'先恢复所属项目；单独归档的对话会保留':'恢复到侧栏原位置'} onClick={()=>restore(r)}><ArchiveRestore/>{r.parentArchived?'恢复项目':'恢复'}</button>:!isProject&&<button className="library-open" onClick={browse} aria-label={'打开'+r.name}><ArrowUpRight/></button>}
        </div>
      })}</div>
      {!shown.length&&<div className="library-empty">{archive&&!query?<Archive/>:<Search/>}<h2>{query?'没有匹配的结果':group?'这个项目没有可显示的对话':archive?'这里还没有归档内容':'暂时没有内容'}</h2><p>{query?'试试对话标题或项目名称。':archive?'从侧栏对话或项目旁的「···」选择归档。':'新建对话后，它会出现在这里。'}</p></div>}
    </div></div>
  </section>
}

