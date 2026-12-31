import {observeEvidence,previewEvidence,recordPreview,deliveryEvidence} from './delivery-evidence.mjs'
import {isHtmlDelivery as isHtml,deliveryPrimary,deliveryStatus} from './artifact-page-routing.mjs'
import {deliveryFallback} from './artifact-formats.mjs'
import {openExportVersion} from './artifact-presentation.mjs'
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {FileText} from 'lucide-react'

// Only authenticated broker rows can open files. Markdown, model strings and
// local file:// URLs have no part in action routing.
function DeliveryChecks({item,sessionId,turnId,act}){
  const version=item.previewId||item.versionId
  const preview=React.useSyncExternalStore(observeEvidence,()=>previewEvidence(sessionId,turnId,version),()=>undefined)
  const currentPage=React.useSyncExternalStore(observeEvidence,()=>previewEvidence(sessionId,turnId,'live:'+item.id),()=>undefined)
  const evidence=deliveryEvidence(item,preview,item.goal)
  return <details className="delivery-checks" data-check-id={item.id}>
    <summary>交付核验</summary>
    <dl>
      <dt>交付路径</dt><dd>{evidence.file}</dd>
      <dt>文件内容</dt><dd>{evidence.content}</dd>
      {currentPage&&<><dt>当前路径预览</dt><dd>{currentPage}</dd></>}
      <dt>交付版渲染</dt><dd>{evidence.render}</dd>
      <dt>用户目标</dt><dd>{evidence.goal}</dd>
    </dl>
    <div className="delivery-review">
      <button type="button" data-check="verify" onClick={()=>act('recheck',item)}>重新核验文件</button>
      {evidence.verified&&<>
        <button type="button" data-check="yes" aria-pressed={item.goal==='yes'} onClick={()=>act('yes',item)}>符合要求</button>
        <button type="button" data-check="no" aria-pressed={item.goal==='no'} onClick={()=>act('no',item)}>未达要求</button>
      </>}
    </div>
    <small>文件状态以上次核验为准。目标确认仅用于当前卡片。</small>
  </details>
}
export const DeliveryContext=React.createContext(null)
export function DeliveryFiles({sessionId,turnId,revision,permission,enabled,onHtmlVersion,browserOpenMode,children}){
  const [items,setItems]=useState([]),[error,setError]=useState(''),[menu,setMenu]=useState(null)
  const generation=useRef(0),itemRef=useRef(null),container=useRef(null),popup=useRef(null)
  const api=window.manbo?.deliveries
  useEffect(()=>{
    if(!enabled)return
    let active=true;setItems([]);setError('');setMenu(null)
    if(api)api.list(sessionId,turnId).then(rows=>{if(active&&Array.isArray(rows))setItems(rows)}).catch(()=>{})
    return ()=>{active=false;generation.current++}
  },[sessionId,turnId,revision,permission,api,enabled])
  useEffect(()=>{
    if(!menu)return
    const away=e=>{if(!popup.current?.contains(e.target)&&!container.current?.contains(e.target))setMenu(null)}
    const key=e=>{if(e.key==='Escape'){setMenu(null);itemRef.current?.focus()}}
    window.addEventListener('pointerdown',away,true);window.addEventListener('keydown',key)
    return ()=>{window.removeEventListener('pointerdown',away,true);window.removeEventListener('keydown',key)}
  },[menu])
  useLayoutEffect(()=>{
    if(!menu||!popup.current)return
    const el=popup.current,box=el.getBoundingClientRect(),gap=6
    const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
    el.style.left=clamp(menu.x,gap,window.innerWidth-box.width-gap)+'px'
    el.style.top=clamp(menu.y+box.height<=window.innerHeight-gap?menu.y:menu.y-box.height,gap,window.innerHeight-box.height-gap)+'px'
    el.querySelector('button:not(:disabled)')?.focus({preventScroll:true})
  },[menu])
  const show=(e,it,mouse)=>{e.preventDefault();itemRef.current=e.currentTarget
    const r=e.currentTarget.getBoundingClientRect(),pointer=mouse&&(e.clientX||e.clientY)
    setMenu({it,x:pointer?e.clientX:r.x+12,y:pointer?e.clientY:r.bottom+2})
  }
  const act=async(op,it)=>{
    const current=++generation.current
    setError('');setMenu(null)
    let checkedVersion=false
    try{
      const html=isHtml(it),review=op==='yes'||op==='no'
      const htmlPage=html&&(op==='page'||op==='default'||op==='history')
      const system=html&&(op==='systemBrowser'||op==='default'&&browserOpenMode==='system')
      const preview=!html&&(op==='history'||op==='preview')
      const dispatch=system?'systemBrowser':htmlPage?'current':review||preview?'recheck':op
      if(htmlPage&&!system&&op==='history'){
        if(!it.versionId||!onHtmlVersion)throw Error('该历史版本不可用')
        await onHtmlVersion({turnId,deliveryId:it.id,versionId:it.versionId,name:it.name,historical:true})
        return
      }
      let r=await api.act(sessionId,turnId,it.id,dispatch)
      if(current!==generation.current)return
      if(htmlPage&&!system&&!r?.error){
        if(!r?.ok||r.item?.id!==it.id||!onHtmlVersion)throw Error('无法打开网页')
        setItems(rows=>rows.map(row=>row.id===it.id?{...r.item,...(!r.item.state&&r.item.state===it.state?{goal:it.goal,contentVerified:it.contentVerified}:{})}:row))
        await onHtmlVersion({turnId,deliveryId:it.id,versionId:it.previewId||it.versionId,name:it.name})
        return
      }
      if(op==='current'&&r?.ok&&r.item?.id===it.id){
        const row=r.item
        setItems(rows=>rows.map(x=>x.id===it.id?row:x))
        if(row.canOpen)r=await api.act(sessionId,turnId,row.id,'open')
        else if(row.previewId)r=await openExportVersion(window.manbo.artifacts,sessionId,turnId,row.previewId,()=>current===generation.current)
      }
      if(preview&&!r?.error){
        const field=op==='history'?'versionId':'previewId'
        if(!it[field]||r?.id!==it.id||r[field]!==it[field])throw Error('交付版本不可用')
        const checked={...r,goal:r.contentVerified?it.goal:undefined},version=checked[field]
        setItems(rows=>rows.map(row=>row.id===it.id?checked:row))
        checkedVersion=true
        r=await openExportVersion(window.manbo.artifacts,sessionId,turnId,version,()=>current===generation.current)
        if(current===generation.current)recordPreview(sessionId,turnId,version,r?.ok?'只读页已加载':'预览未完成')
      }
      if(current!==generation.current)return
      if(r?.error){
        setError(r.error)
        if(!checkedVersion){
          const rows=await api.list(sessionId,turnId)
          if(current===generation.current&&Array.isArray(rows)){
            setItems(rows.map(row=>row.id===it.id?{...row,checkFailed:true}:row))
            if(r.error==='找不到文件'&&rows.some(row=>row.id===it.id&&row.state==='missing'))setError('')
          }
        }
      }else if((op==='recheck'||review)&&r?.id===it.id){
        const goal=r.contentVerified?(review?op:it.goal):undefined
        setItems(rows=>rows.map(row=>row.id===it.id?{...r,goal}:row))
      }
    }catch(e){
      if(current===generation.current){
        setItems(rows=>rows.map(row=>row.id===it.id?{...row,contentVerified:false,goal:undefined,checkFailed:true}:row))
        setError(e?.message||'文件操作未完成')
      }
    }
  }
  const controls=it=>({
    title:it.path+(deliveryStatus(it)?' · '+deliveryStatus(it):isHtml(it)?' · '+(browserOpenMode==='system'?'系统默认浏览器':'内置浏览器'):!it.canOpen&&it.previewId?' · 只读预览交付版本':!it.canOpen?' · 此格式不支持直接打开，可定位或复制路径':''),
    onClick:e=>{const op=deliveryPrimary(it,browserOpenMode);if(op==='menu')show(e,it,false);else act(op,it)},
    onContextMenu:e=>show(e,it,true),
    onKeyDown:e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')show(e,it,false)}
  })
  return <DeliveryContext.Provider value={enabled?{items,controls}:null}>
    {children}
    {enabled&&(items.length>0||error)&&<div className="delivery-files" ref={container} aria-label="交付文件">
    {items.map(it=><div className="delivery-item" key={it.id} data-file-state={it.state||'present'}>
      <button type="button" className="delivery-file" data-delivery-id={it.id}
        {...controls(it)}>
        <FileText size={15} aria-hidden="true"/><span>{it.path}</span>
      </button>
      <DeliveryChecks item={it} sessionId={sessionId} turnId={turnId} act={act}/>
      {deliveryFallback(it)&&<small className="delivery-status">{deliveryFallback(it)}</small>}
      {it.previewId&&!isHtml(it)&&<small className="delivery-status">
        <button type="button" data-preview-version={it.previewId} onClick={()=>act('preview',it)}>预览交付版</button>
      </small>}
      {it.versionId&&<small className="delivery-status">
        <button type="button" data-delivery-version={it.versionId} title={it.versionId} onClick={()=>act('history',it)}>查看导出版本 {it.versionId.slice(0,8)}</button>
      </small>}
      {deliveryStatus(it)&&<small className="delivery-status" role="status">{deliveryStatus(it)}
        <button type="button" onClick={()=>act('copy',it)}>复制路径</button>
      </small>}
    </div>)}
    {enabled&&menu&&createPortal(<div ref={popup} className="delivery-options" role="menu" aria-label="文件操作" onKeyDown={e=>{
      if(!['ArrowUp','ArrowDown','Home','End','Tab'].includes(e.key))return
      if(e.key==='Tab'){setMenu(null);return}
      e.preventDefault();const nodes=Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)')),at=nodes.indexOf(document.activeElement)
      nodes[e.key==='Home'?0:e.key==='End'?nodes.length-1:(at+(e.key==='ArrowUp'?-1:1)+nodes.length)%nodes.length]?.focus()
    }}>
        {isHtml(menu.it)?<><button type="button" role="menuitem" data-delivery-action="page" onClick={()=>act('page',menu.it)}>在内置浏览器打开</button><button type="button" role="menuitem" data-delivery-action="systemBrowser" onClick={()=>act('systemBrowser',menu.it)}>在系统默认浏览器打开</button></>:<button type="button" role="menuitem" data-delivery-action="open" disabled={!menu.it.canOpen} onClick={()=>act('open',menu.it)}>打开</button>}
        <button type="button" role="menuitem" data-delivery-action="openWith" disabled={menu.it.state==='missing'||!menu.it.canOpen&&!isHtml(menu.it)} onClick={()=>act('openWith',menu.it)}>打开方式…</button>
        <button type="button" role="menuitem" data-delivery-action="reveal" disabled={menu.it.state==='missing'} onClick={()=>act('reveal',menu.it)}>在文件夹中显示</button>
        <button type="button" role="menuitem" data-delivery-action="copy" onClick={()=>act('copy',menu.it)}>复制路径</button>
      </div>,document.body)}
    {error&&<small role="status">{error}</small>}
  </div>}
  </DeliveryContext.Provider>
}
