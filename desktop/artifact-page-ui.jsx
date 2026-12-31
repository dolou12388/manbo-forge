import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Plus,RotateCw,X,Globe} from 'lucide-react'
import {recordPreview} from './delivery-evidence.mjs'

// This component only hosts the guest's geometry and controls. Never put a
// local page's markup, scripts, or resource URLs into the privileged renderer.
export function HtmlPanel({sessionId,id,versionId,turnId,deliveryId,historical,mode,tools,onClose}){
  const slot=useRef(null),current=useRef(null),busy=useRef(false),order=useRef(0)
  const [data,setData]=useState(null),[note,setNote]=useState(''),[pending,setPending]=useState(false)
  const [address,setAddress]=useState(null)
  const source=mode==='source'
  // A live page is bound to the receipt/path, not to the newest snapshot id.
  // A pinned version is a different object. Never silently replace either.
  const pinned=historical?versionId:null,idScope=deliveryId&&!historical?null:id
  useLayoutEffect(()=>{
    const api=window.manbo.artifacts,token=crypto.randomUUID()
    const options={historical:!!historical,...(deliveryId?{turnId,deliveryId}:{})}
    current.current=token;busy.current=false;setData(null);setNote('');setPending(false);setAddress(null)
    let live=true,closed=false,ready=false,frame=0,timer,resize,observer,waiting=false,geometry=''
    function close(){if(!closed&&!source){closed=true;api.pageClose(sessionId,token).catch(()=>{})}}
    function stop(){ready=false;clearInterval(timer);cancelAnimationFrame(frame);resize?.disconnect();observer?.disconnect()
      window.removeEventListener('scroll',schedule,true);document.removeEventListener('visibilitychange',schedule)}
    function observeFirst(report,error){
      const version=historical?versionId:deliveryId?'live:'+deliveryId:null
      if(source||!version)return
      const status=error?'网页加载失败':report?.missing?'找不到文件':report?.activeId&&report.loaded>0?
        (report.issue?'部分内容未加载':historical?'历史网页已加载':'已打开此路径'):null
      if(status)recordPreview(sessionId,turnId,version,status)
    }
    function fail(message){if(!live)return;if(!ready)observeFirst(null,message||'error');stop();close();setData({error:message||'网页预览已失效'})}
    async function update(force){
      if(!live||!ready||waiting||busy.current||!slot.current)return
      const el=slot.current,r=el.getBoundingClientRect(),x=Math.ceil(r.x),y=Math.ceil(r.y)
      const covered=Array.from(document.querySelectorAll('dialog[open],.shade,.rail-scrim,.delivery-options')).some(d=>!d.contains(el))
      const bounds={x,y,width:Math.max(0,Math.floor(r.right)-x),height:Math.max(0,Math.floor(r.bottom)-y),visible:!document.hidden&&!covered}
      const next=JSON.stringify(bounds);if(!force&&geometry===next)return
      geometry=next;waiting=true;const ticket=order.current
      try{
        const ack=await api.pageBounds(sessionId,token,bounds)
        if(!live||ticket!==order.current)return
        if(ack?.error||ack?.expired){fail(ack?.error);return}
        if(ack?.report)setData(prev=>JSON.stringify(prev?.report)===JSON.stringify(ack.report)?prev:{report:ack.report})
      }catch{fail('网页预览已失效')}finally{waiting=false}
    }
    function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>update(false))}
    async function start(){
      const result=source?await api.source(sessionId,idScope,versionId,options):await api.page(sessionId,idScope,versionId,token,options)
      if(!live){if(!source)api.pageClose(sessionId,token).catch(()=>{});return}
      if(!result||result.error){fail(result?.error);return}
      setData(result)
      if(source)return
      // A different tab or later address must never supply evidence for this delivery.
      observeFirst(result.report);ready=true
      resize=new ResizeObserver(schedule);resize.observe(slot.current);resize.observe(document.body)
      observer=new MutationObserver(schedule);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','class']})
      window.addEventListener('scroll',schedule,true);document.addEventListener('visibilitychange',schedule)
      timer=setInterval(()=>update(true),1500);schedule()
    }
    start().catch(e=>fail(e?.message))
    return()=>{live=false;current.current=null;order.current++;stop();close()}
  },[sessionId,idScope,pinned,deliveryId,deliveryId?turnId:null,source])
  const report=data?.report
  async function control(action,value){
    const token=current.current;if(!token||busy.current)return
    busy.current=true;order.current++;setNote('');setPending(true)
    try{
      const ack=await window.manbo.artifacts.pageControl(sessionId,token,action,value)
      if(current.current!==token)return
      if(ack?.error||!ack?.report)throw Error(ack?.error||'浏览器操作未完成')
      setData({report:ack.report});setAddress(null)
      if(action==='closeTab'&&ack.report.tabs?.length===0)onClose?.()
    }catch(e){if(current.current===token)setNote(e?.message||'浏览器操作未完成')}
    finally{if(current.current===token){busy.current=false;setPending(false)}}
  }
  if(source)return data?.error?<div className="af-notice af-warning" role="status">{data.error}</div>:data?<pre className="af-text af-html-source"><code>{data.text}</code></pre>:<div className="af-notice" role="status">正在读取源码…</div>
  const tabs=Array.isArray(report?.tabs)?report.tabs:[]
  return <div className="af-page">
    <div className={'af-browser-toolbar'+(tabs.length>1?' af-browser-multiple':'')}>
    <div className="af-site-tabs" aria-label="网页标签">
      <div className="af-site-track">
      {tabs.map(tab=><div key={tab.id} className={'af-site-chip'+(tab.id===report.activeId?' active':'')}>
        <button type="button" data-page-action="switchTab" data-tab-id={tab.id} aria-label={tab.title||tab.address||'网页'} aria-pressed={tab.id===report.activeId} title={tab.address} disabled={pending} onClick={()=>control('switchTab',tab.id)}>{tab.title||tab.address||'网页'}</button>
        <button type="button" className="af-icon" data-page-action="closeTab" data-tab-id={tab.id} aria-label={'关闭 '+(tab.title||'标签页')} title={'关闭 '+(tab.title||'标签页')} disabled={pending} onClick={()=>control('closeTab',tab.id)}><X/></button>
      </div>)}
      </div><button className="af-icon" type="button" data-page-action="newTab" aria-label="新建网页标签" title="新建网页标签" disabled={pending||!report} onClick={()=>control('newTab')}><Plus/></button>
    </div>
    <form className="af-site-bar" onSubmit={e=>{e.preventDefault();const dest=(address??report?.address??'').trim();if(dest)control('navigate',dest)}}>
      <button type="button" data-page-action="back" aria-label="后退" title="后退" disabled={pending||!report?.canBack} onClick={()=>control('back')}><ArrowLeft/></button>
      <button type="button" data-page-action="forward" aria-label="前进" title="前进" disabled={pending||!report?.canForward} onClick={()=>control('forward')}><ArrowRight/></button>
      <button type="button" data-page-action="reload" aria-label="刷新网页" title="刷新网页" disabled={pending||!report} onClick={()=>control('reload')}><RotateCw/></button>
      <label><Globe/><input id="artifact-browser-address" aria-label="网页地址" title={report?.address} dir="auto" spellCheck={false} disabled={!report} value={address??report?.address??''} onChange={e=>setAddress(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setAddress(null);e.currentTarget.blur()}}}/></label>
    </form>
    {tools}
    </div>
    {!data?.error&&(!report||historical||report.updated||report.issue||note)&&<div className="af-page-status" role="status">
      {!report?'正在打开网页…':<>{historical&&<span title="HTML 为所选历史版本，引用资源来自当前磁盘" aria-label="历史 HTML 版本，引用资源来自当前磁盘">历史版本</span>}{report.updated&&<button type="button" data-page-updated disabled={pending} onClick={()=>control('reload')}>文件已更新 · 刷新</button>}{(note||report.issue)&&<span>{note||report.issue}</span>}</>}
    </div>}
    {data?.error?<div className="af-notice af-warning" role="status">{data.error}</div>:<div className="af-page-slot ix-native-slot" ref={slot} id="artifact-browser-viewport"/>}
  </div>
}
