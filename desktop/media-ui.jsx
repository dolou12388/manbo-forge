import React,{useEffect,useRef,useState} from 'react'
import {ArrowLeft,Check,Download,FolderOpen,Heart,Images,Search,Settings2,X} from 'lucide-react'

const day=t=>new Date(t).toLocaleDateString('sv-SE')
const size=n=>n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(1)+' MB'
const selector=r=>({sessionId:r.sessionId,versionId:r.versionId})
// Queue only visible thumbnails. Full-size previews bypass the queue.
const thumbQueue=new Set()
let reading=0
function pump(){
  while(reading<3&&thumbQueue.size){
    const task=thumbQueue.values().next().value
    thumbQueue.delete(task);reading++
    task().finally(()=>{reading--;pump()})
  }
}
function Picture({sid,row,full=false}){
  const ref=useRef(null),canvasRef=useRef(null),[loaded,setResult]=useState(null)
  const {sessionId,versionId}=row
  const result=loaded?.sid===sid&&loaded?.sessionId===sessionId&&loaded?.versionId===versionId&&loaded?.full===full?loaded.value:null
  useEffect(()=>{
    const canvas=canvasRef.current
    let current,live=true
    function stop(){
      if(current)thumbQueue.delete(current)
      current=null
      if(canvas&&canvas.width)canvas.width=canvas.height=0
    }
    function start(){
      if(current)return
      const task=async()=>{
        let value,bitmap
        try{
          value=await window.manbo.media(full?'preview':'thumb',sid,{sessionId,versionId})
          if(current!==task)return
          if(!full){
            if(!value?.bytes?.byteLength)throw Error()
            bitmap=await createImageBitmap(new Blob([value.bytes],{type:'image/jpeg'}))
            if(current!==task)return
            canvas.width=bitmap.width;canvas.height=bitmap.height
            canvas.getContext('2d').drawImage(bitmap,0,0)
            value={ready:true}
          }
        }catch{value={error:true}}
        finally{bitmap?.close()}
        if(current===task)setResult({sid,sessionId,versionId,full,value})
      }
      current=task
      if(full)void task()
      else{thumbQueue.add(task);pump()}
    }
    if(full){start();return stop}
    const observer=new IntersectionObserver(entries=>{
      if(!live)return
      if(entries.at(-1)?.isIntersecting)start()
      else{stop();setResult(null)}
    },{root:ref.current.closest('.mg-scroll'),rootMargin:'200px 0px'})
    observer.observe(ref.current)
    return ()=>{live=false;stop();observer.disconnect()}
  },[sid,sessionId,versionId,full])
  return <span className="mg-picture" ref={ref}>{!full&&<canvas ref={canvasRef} width={0} height={0} hidden={!result?.ready} role="img" aria-label={row.title}/>}
    {full&&result?.url?<img alt={row.title} src={result.url}/>:result?.error?'图片不可用':null}
    {full&&result?.width&&<small>{result.width} × {result.height} · {size(row.size)}</small>}</span>
}

export function MediaLibrary({sid,back,jump,canEdit}){
  const [data,set]=useState(null),[query,search]=useState(''),[favorite,star]=useState(false),[date,filterDay]=useState(''),[project,filterProject]=useState('')
  const [selected,select]=useState([]),[current,open]=useState(''),[notice,tell]=useState(''),[busy,wait]=useState(false),[settings,manage]=useState(false)
  const request=useRef(0)
  const api=(op,p)=>window.manbo.media(op,sid,p)
  async function load(){
    const id=++request.current,r=await api('list')
    if(id!==request.current)return
    if(r.error)tell(r.error)
    else set(r)
  }
  useEffect(()=>{set(null);open('');select([]);load();return ()=>{request.current++}},[sid])
  useEffect(()=>{
    const key=e=>{if(e.key==='Escape'&&!e.isComposing){if(current)open('');else if(settings)manage(false);else back()}}
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  const all=data?.rows||[],u=data?.usage,row=all.find(x=>x.versionId===current)
  const visible=all.filter(x=>(!favorite||x.favorite)&&(!date||day(x.createdAt)===date)&&(!project||x.projectId===project)&&
    [x.title,x.project,x.message,x.model,x.reference,day(x.createdAt)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const groups=Map.groupBy(visible,x=>day(x.createdAt))
  async function perform(op,payload){
    if(busy)return
    wait(true);tell('')
    try{
      const result=await api(op,payload)
      if(result?.error)tell(result.error)
      else if(op==='new'||op==='attach'){back();return}
      else tell(result?.message||'')
      if(op!=='new')await load()
    }catch{tell('媒体库操作未完成，请重试')}finally{wait(false)}
  }
  const marked=visible.filter(x=>selected.includes(x.versionId))
  const save=rows=>perform('export',rows.map(selector))
  const heart=x=><button title={x.favorite?'取消收藏':'收藏'} aria-pressed={x.favorite} onClick={()=>perform('favorite',selector(x))}><Heart fill={x.favorite?'currentColor':'none'}/></button>
  return <section className="mg" aria-label="媒体库" aria-busy={busy}>
    <header><button onClick={()=>row?open(''):back()} aria-label="返回"><ArrowLeft/></button><h2>媒体库</h2>
      <span>{visible.length} 张</span><div className="mg-grow"/>
      {row?<><button onClick={()=>save([row])}><Download/>导出</button>{heart(row)}</>:<>
        {!!marked.length&&<><button onClick={()=>select([])}>取消选择</button><button disabled={marked.length>100} onClick={()=>save(marked)}><Download/>导出 {marked.length} 张</button></>}
        <button onClick={()=>manage(!settings)} aria-pressed={settings}><Settings2/>存储</button></>}
    </header>
    {notice&&<div className="mg-note" role="status">{notice}<button onClick={()=>tell('')}><X/></button></div>}
    {row?<div className="mg-detail">
      <Picture key={current} sid={sid} row={row} full/>
      <aside><h3>{row.title}</h3><span>{row.project} · {new Date(row.createdAt).toLocaleString()}</span>
        <p>{row.model||'未记录模型'} · v{row.number}</p>
        <h4>原始用户消息</h4><p>{row.message||'未记录'}</p>
        <div className="mg-controls">{all.filter(x=>x.id===row.id).map(x=><button key={x.versionId} aria-pressed={current===x.versionId} onClick={()=>open(x.versionId)}>v{x.number}</button>)}</div>
        <button className="mg-primary" onClick={()=>perform('attach',selector(row))}>添加到当前对话</button>
        <button onClick={()=>perform('new',selector(row))}>用图片新建对话</button>
        <button disabled={!canEdit} title="在原会话中准备编辑指令" onClick={()=>jump(row,true)}>继续编辑</button>
        <button onClick={()=>jump(row,false)}>定位原消息</button>
      </aside></div>:<>
      {settings&&u&&<div className="mg-storage"><strong>已用 {size(u.bytes)} / {size(u.limit)}</strong>
        <p>新图片目录 · {u.root}</p>{u.offline>0&&<p>有 {u.offline} 个目录不可用，请重新连接。</p>}
        <div className="mg-controls"><button onClick={()=>perform('location')}><FolderOpen/>更改目录</button>
          {!!u.inline&&<button onClick={()=>perform('migrate')}>迁移 {u.inline} 张旧图</button>}
          {u.restore&&<button onClick={()=>perform('restore')}>恢复旧图到会话</button>}
          <button disabled={!u.unused} onClick={()=>perform('clean')}>清理无引用文件 ({u.unused})</button></div></div>}
      <div className="mg-controls"><label><Search/><input type="search" placeholder="搜索会话、消息或模型" value={query} onChange={e=>search(e.target.value)}/></label>
        <select aria-label="项目" value={project} onChange={e=>filterProject(e.target.value)}><option value="">全部项目</option>
          {[...new Map(all.map(x=>[x.projectId,x.project]))].filter(([id])=>id).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
        <input aria-label="日期" type="date" value={date} onChange={e=>filterDay(e.target.value)}/>
        <button aria-pressed={favorite} onClick={()=>star(!favorite)}><Heart/>收藏</button>
      </div>
      {!visible.length&&data&&<div className="mg-empty"><Images/>{all.length?'没有匹配的图片':'生成的图片会显示在这里'}</div>}
      <div className="mg-scroll">{[...groups].map(([date,rows])=><div key={date}><h3>{date}</h3>
        <div className="mg-grid">{rows.map(x=>{
          const id=x.versionId,on=selected.includes(id)
          return <div key={id} className={on?'mg-card marked':'mg-card'}>
            <button className="mg-tile" onClick={()=>{open(id);tell('')}}><Picture sid={sid} row={x}/><span>{x.title} · v{x.number}</span></button>
            <button aria-label="选择图片" aria-pressed={on} onClick={()=>select(on?selected.filter(k=>k!==id):[...selected,id])}>{on&&<Check/>}</button>{heart(x)}
          </div>
        })}</div></div>)}</div>
    </>}
  </section>
}
