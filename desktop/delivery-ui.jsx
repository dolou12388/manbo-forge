import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {FileText} from 'lucide-react'

// Only authenticated broker rows can open files. Markdown, model strings and
// local file:// URLs have no part in action routing.
export function DeliveryFiles({sessionId,turnId,revision,permission}){
  const [items,setItems]=useState([]),[error,setError]=useState(''),[menu,setMenu]=useState(null)
  const itemRef=useRef(null),container=useRef(null),popup=useRef(null)
  const api=window.manbo?.deliveries
  useEffect(()=>{
    let active=true;setItems([]);setError('');setMenu(null)
    if(api)api.list(sessionId,turnId).then(rows=>{if(active&&Array.isArray(rows))setItems(rows)}).catch(()=>{})
    return ()=>{active=false}
  },[sessionId,turnId,revision,permission,api])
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
  if(!items.length&&!error)return null
  const act=async(op,it)=>{setError('');setMenu(null);try{const r=await api.act(sessionId,turnId,it.id,op);if(r?.error)setError(r.error)}catch{setError('文件已不可用，请重新核对。')}}
  return <div className="delivery-files" ref={container} aria-label="交付文件">
    {items.map(it=><div className="delivery-item" key={it.id}>
      <button type="button" className="delivery-file" data-delivery-id={it.id} title={it.path}
        onClick={()=>act('open',it)} onContextMenu={e=>show(e,it,true)} onKeyDown={e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')show(e,it,false)}}>
        <FileText size={15} aria-hidden="true"/><span>{it.path}</span>
      </button>
    </div>)}
    {menu&&createPortal(<div ref={popup} className="delivery-options" role="menu" aria-label="文件操作" onKeyDown={e=>{
      if(!['ArrowUp','ArrowDown','Home','End','Tab'].includes(e.key))return
      if(e.key==='Tab'){setMenu(null);return}
      e.preventDefault();const nodes=Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)')),at=nodes.indexOf(document.activeElement)
      nodes[e.key==='Home'?0:e.key==='End'?nodes.length-1:(at+(e.key==='ArrowUp'?-1:1)+nodes.length)%nodes.length]?.focus()
    }}>
        <button type="button" role="menuitem" data-delivery-action="open" disabled={!menu.it.canOpen} onClick={()=>act('open',menu.it)}>打开</button>
        <button type="button" role="menuitem" data-delivery-action="openWith" disabled={!menu.it.canOpen} onClick={()=>act('openWith',menu.it)}>打开方式…</button>
        <button type="button" role="menuitem" data-delivery-action="reveal" onClick={()=>act('reveal',menu.it)}>在文件夹中显示</button>
        <button type="button" role="menuitem" data-delivery-action="copy" onClick={()=>act('copy',menu.it)}>复制路径</button>
      </div>,document.body)}
    {error&&<small role="status">{error}</small>}
  </div>
}
