import React,{useLayoutEffect,useRef,useState} from 'react'
import {RotateCcw,RotateCw} from 'lucide-react'

// Keep the rotated bounds in normal flow so both edges remain reachable
// when a landscape preview is taller than its viewport after a quarter turn.
export function ImagePreview({src,name,width,height}){
  const viewport=useRef(null)
  const [box,setBox]=useState({width:0,height:0})
  const [turn,setTurn]=useState(0),[zoom,setZoom]=useState(0)
  const [failed,setFailed]=useState(false)
  useLayoutEffect(()=>{
    setBox({width:viewport.current.clientWidth,height:viewport.current.clientHeight})
    const observer=new ResizeObserver(([entry])=>setBox(entry.contentRect))
    observer.observe(viewport.current)
    return ()=>observer.disconnect()
  },[])
  const w=turn%2?height:width,h=turn%2?width:height
  const scale=zoom?zoom/100:Math.max(0,Math.min((box.width-24)/w,(box.height-24)/h))
  useLayoutEffect(()=>{
    const el=viewport.current
    el.scrollTo((el.scrollWidth-el.clientWidth)/2,(el.scrollHeight-el.clientHeight)/2)
  },[turn,scale])
  return <div id="artifact-preview" data-artifact-kind="image" className="af-image-reader">
    <div className="af-pages af-image-tools">
      <output title="预览图尺寸">{width} × {height}</output>
      <select aria-label="图片缩放" id="artifact-image-zoom" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>
        <option value="0">适合窗口</option>
        {[25,50,75,100,150,200,300,400].map(n=><option key={n} value={n}>{n}%</option>)}
      </select>
      <button aria-label="向左旋转" title="向左旋转 90°" onClick={()=>setTurn((turn+3)%4)}><RotateCcw/></button>
      <button aria-label="向右旋转" title="向右旋转 90°" onClick={()=>setTurn((turn+1)%4)}><RotateCw/></button>
      <button disabled={!turn&&!zoom} onClick={()=>{setTurn(0);setZoom(0)}}>复位</button>
    </div>
    <div ref={viewport} tabIndex="0" className="af-image-scroll" aria-label="图片预览">
      {failed?<div role="alert" className="af-notice">预览图解码失败。</div>:
        <div className="af-image-stage"><div className="af-image-frame" style={{width:w*scale,height:h*scale}}>
          <img src={src} alt={name} draggable={false} onError={()=>setFailed(true)}
            style={{width:width*scale,height:height*scale,transform:'translate(-50%,-50%) rotate('+turn*90+'deg)'}}/>
        </div></div>}
    </div>
  </div>
}
