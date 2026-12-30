import React,{useEffect,useState} from 'react'

export function Unread({count}){
  if(!count)return null
  const label=count+' 条协同未读'
  return <i className="collab-unread" aria-label={label} title={label}>{count>99?'99+':count}</i>
}

export function RecordDetails({kind,row,state,s,run,children}){
  const [open,toggle]=useState(false)
  const [page,set]=useState(null)
  const {id,version}=row,scope=state.rendererScope,session=s.id
  useEffect(()=>{
    if(!open)return
    let live=true
    const value={kind,id,version,scope,session}
    window.manbo.invoke('collaborationDetail',value,session).then(reply=>{
      if(!live)return
      if(!reply?.detail){set({version,error:reply?.error||'无法加载，请重新展开'});return}
      set({version,data:reply.detail})
      if(row.unread)void run('collaborationSeen',value)
    }).catch(()=>{if(live)set({version,error:'加载失败，请重新展开'})})
    return ()=>{live=false}
  },[open,kind,id,version,scope,session])
  return <>
    <button className="collab-expand" data-detail={id} aria-expanded={open} onClick={()=>{set(null);toggle(!open)}}>
      {open?'收起详情':kind==='worker'?'查看变更明细':'查看讨论'} <Unread count={row.unread?1:0}/>
    </button>
    {open&&(page?.version!==version?<small>加载中…</small>:page.error?<p role="alert">{page.error}</p>:children(page.data))}
  </>
}

export function RecordJump({rows,more}){
  const pending=rows.findIndex(r=>r.pending)
  const index=pending<0?rows.findIndex(r=>r.unread):pending
  if(index<0)return null
  const row=rows[index]
  return <button className="collab-jump" onClick={()=>{
    more(n=>Math.max(n,index+1))
    requestAnimationFrame(()=>{
      const el=document.querySelector('[data-'+(row.pending?'visit':'detail')+'="'+CSS.escape(row.id)+'"]')
      el?.scrollIntoView({block:'center'})
      el?.focus({preventScroll:true})
    })
  }}>定位{row.pending?'待审批':'未读'} ↓</button>
}

export function WorkerDiff({row,state,s}){
  const [output,set]=useState(null)
  async function inspect(staged){
    set({busy:true})
    const value={kind:'worker',scope:state.rendererScope,session:s.id,id:row.id,version:row.version,staged}
    try{set(await window.manbo.invoke('collaborationDiff',value,s.id))}
    catch{set({error:'读取差异失败，请重试'})}
  }
  return <>
    <button data-diff={row.id} disabled={output?.busy} onClick={()=>inspect(false)}>Git Diff</button>
    <button disabled={output?.busy} onClick={()=>inspect(true)}>暂存区差异</button>
    {output&&<pre className="collab-diff">{output.busy?'读取中…':output.error||output.text}</pre>}
  </>
}
