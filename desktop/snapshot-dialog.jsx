import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {AppWindow,ArrowLeft,ArrowUpRight,Check,ChevronRight,Globe,LoaderCircle,MousePointer2,Pencil,Redo2,ScanLine,Square,Trash2,Undo2,X} from 'lucide-react'
import {COLORS,SHAPE_LIMIT,blankHistory,drawShape,extendShape,hitShape,meaningful,pointAt,pushHistory,seekHistory,shapeBounds,shifted,startShape,validSnapshotFrame} from './snapshot-shapes.mjs'

const kinds=[['region','区域',ScanLine],['window','窗口',AppWindow],['browser','内置浏览器',Globe]]
const tools=[['select','选择与移动',MousePointer2],['rect','矩形',Square],['arrow','箭头',ArrowUpRight],['pen','画笔',Pencil]]
const colorNames=['朱红','蓝色','深绿']
const MAX_BYTES=20*1024*1024
const displayError=(e,fallback)=>String(e?.error||e?.message||fallback).slice(0,160)
const fail=s=>{throw Error(s)}
const asBytes=v=>v instanceof Uint8Array?v:new Uint8Array(v)
function ToolButton({name,active,children,...other}){
  return <button type="button" aria-label={name} title={name} {...(active===undefined?{}:{'aria-pressed':active})} {...other}>{children}</button>
}
function SourcePicker({sources,kind,setKind,take,loading,error,sourceNotice,reload}){
  const list=sources.filter(s=>s.kind===kind)
  return <div className="snap-picker">
    <div className="snap-kinds" role="group" aria-label="截图来源">{kinds.map(([k,name,Icon])=><button type="button" data-capture-kind={k} key={k} aria-pressed={k===kind} onClick={()=>setKind(k)}><Icon/>{name}</button>)}</div>
    <div className="snap-source-list" aria-busy={loading}>
      {loading?<span className="snap-state" role="status"><LoaderCircle className="spin"/>正在读取画面…</span>:
        error?<div className="snap-state" role="alert"><span>{error}</span><button type="button" onClick={reload}>重新选择</button></div>:
        list.length?list.map(s=>{
          const Icon=kinds.find(x=>x[0]===s.kind)?.[2]||AppWindow
          return <button type="button" key={s.id} className="snap-source" data-capture-source="" data-kind={s.kind} title={s.label} onClick={()=>take(s)}><span className="snap-source-icon"><Icon/></span><span>{s.label}</span><ChevronRight/></button>
        }):<span className="snap-state">{kind==='browser'?'当前会话没有打开的浏览器。':kind==='window'?'没有可截取的窗口。':(sourceNotice||'没有可选的屏幕。')}</span>}
      {!loading&&!error&&sourceNotice&&kind==='region'&&list.length>0&&<span className="snap-state" role="status">{sourceNotice}</span>}
    </div></div>
}
async function pngFile(image,shapes,valid){
  const out=document.createElement('canvas')
  try{
    let w=image.width,h=image.height
    for(let n=0;n<4;n++){
      if(!valid())return null
      out.width=w;out.height=h;const ctx=out.getContext('2d')
      ctx.setTransform(w/image.width,0,0,h/image.height,0,0);ctx.drawImage(image,0,0)
      shapes.forEach(s=>drawShape(ctx,s))
      const blob=await new Promise(resolve=>out.toBlob(resolve,'image/png'))
      if(!blob)fail('无法导出这张截图。')
      if(blob.size<=MAX_BYTES)return new File([blob],'截图.png',{type:'image/png'})
      w=Math.max(1,Math.floor(w*.76));h=Math.max(1,Math.floor(h*.76))
    }
    fail('截图超过 20 MiB，请缩小选择区域。')
  }finally{out.width=1;out.height=1}
}
function Editor({image,submit,back,busy,notice,alive}){
  const [history,setHistory]=useState(blankHistory),[tool,setTool]=useState('rect'),[color,setColor]=useState(COLORS[0]),[selected,select]=useState(-1)
  const surface=useRef(null),canvas=useRef(null),drag=useRef(null),cursor=useRef(null),raf=useRef(0),latest=useRef(null)
  const shapes=history.items[history.at],w=image.width,h=image.height
  latest.current={shapes,selected}
  function paint(){
    raf.current=0
    const c=canvas.current;if(!c||!alive()||!image.width||!image.height)return
    const ctx=c.getContext('2d'),z=c.width/w
    ctx.setTransform(c.width/w,0,0,c.height/h,0,0);ctx.clearRect(0,0,w,h);ctx.drawImage(image,0,0)
    const {shapes:ss,selected:j}=latest.current,op=drag.current
    ss.forEach((s,i)=>drawShape(ctx,op?.mode==='move'&&op.index===i?op.draft:s))
    if(op?.mode==='draw')drawShape(ctx,op.draft)
    if(cursor.current){const {x,y}=cursor.current,rad=6/z;ctx.save();ctx.strokeStyle='#fff';ctx.lineWidth=3/z;ctx.beginPath();ctx.moveTo(x-rad,y);ctx.lineTo(x+rad,y);ctx.moveTo(x,y-rad);ctx.lineTo(x,y+rad);ctx.stroke();ctx.strokeStyle='#333';ctx.lineWidth=1/z;ctx.stroke();ctx.restore()}
    const cur=j>=0&&(op?.mode==='move'?op.draft:ss[j])
    if(cur){const b=shapeBounds(cur),pad=cur.size+2/z
      ctx.save();ctx.strokeStyle='#fff';ctx.lineWidth=2/z;ctx.strokeRect(b.left-pad,b.top-pad,b.right-b.left+2*pad,b.bottom-b.top+2*pad)
      ctx.setLineDash([4/z,4/z]);ctx.strokeStyle='#344139';ctx.lineWidth=1/z;ctx.strokeRect(b.left-pad,b.top-pad,b.right-b.left+2*pad,b.bottom-b.top+2*pad);ctx.restore()
    }
  }
  function queue(){if(!raf.current)raf.current=requestAnimationFrame(paint)}
  useLayoutEffect(()=>{
    const el=surface.current,c=canvas.current
    function fit(){
      const ratio=Math.min(1,(Math.max(10,el.clientWidth-24)*Math.min(devicePixelRatio||1,2))/w,(Math.max(10,el.clientHeight-24)*Math.min(devicePixelRatio||1,2))/h,2048/w,2048/h)
      c.width=Math.max(1,Math.round(w*ratio));c.height=Math.max(1,Math.round(h*ratio));paint()
    }
    fit();const ro=new ResizeObserver(fit);ro.observe(el)
    return()=>{ro.disconnect();cancelAnimationFrame(raf.current);raf.current=0;drag.current=null;c.width=1;c.height=1}
  },[image])
  useLayoutEffect(()=>{paint()},[history,selected,image])
  function setShapes(ss){setHistory(prev=>pushHistory(prev,ss))}
  function seek(step){drag.current=null;select(-1);setHistory(prev=>seekHistory(prev,step))}
  function remove(){if(selected<0||busy)return;setShapes(shapes.filter((_,i)=>i!==selected));select(-1)}
  function pickTool(v){drag.current=null;cursor.current=null;setTool(v);if(v!=='select')select(-1);queue()}
  function pickColor(v){setColor(v);if(tool==='select'&&selected>=0&&shapes[selected]?.color!==v)setShapes(shapes.map((s,i)=>i===selected?{...s,color:v}:s))}
  const xy=e=>pointAt(e.clientX,e.clientY,canvas.current.getBoundingClientRect(),w,h)
  function down(e){
    if(busy||e.button!==0||e.isPrimary===false)return
    if(drag.current?.kbd)drag.current=null
    if(drag.current)return
    cursor.current=null
    const p=xy(e);if(!p)return
    e.currentTarget.focus();const j=tool==='select'?hitShape(shapes,p,Math.max(3,6*w/e.currentTarget.getBoundingClientRect().width)):-1
    if(tool==='select'){
      select(j);if(j<0)return
      setColor(shapes[j].color);drag.current={mode:'move',start:p,index:j,base:shapes[j],draft:shapes[j],changed:false,id:e.pointerId}
    }else{
      if(shapes.length>=SHAPE_LIMIT){notice('标注已达上限。');return}
      select(-1);drag.current={mode:'draw',draft:startShape(tool,p,color,w,h),id:e.pointerId}
    }
    e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();queue()
  }
  function advance(e){
    const op=drag.current;if(!op||op.id!==e.pointerId)return
    const p=xy(e);if(!p)return
    if(op.mode==='draw')op.draft=extendShape(op.draft,p)
    else{op.draft=shifted(op.base,p.x-op.start.x,p.y-op.start.y,w,h);op.changed=p.x!==op.start.x||p.y!==op.start.y}
  }
  function up(e){const op=drag.current;if(!op||op.id!==e.pointerId)return;advance(e);drag.current=null
    if(op.mode==='draw'&&meaningful(op.draft))setShapes([...shapes,op.draft])
    if(op.mode==='move'&&op.changed)setShapes(shapes.map((s,i)=>i===op.index?op.draft:s))
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)
    queue()
  }
  function keys(e){
    if(busy||(drag.current&&!drag.current.kbd)||e.altKey||e.isComposing)return
    const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey
    if(mod&&(key==='z'||key==='y')){e.preventDefault();seek(key==='y'||e.shiftKey?1:-1);return}
    if(mod||e.target!==canvas.current)return
    if(/^([1-4])$/.test(key)){e.preventDefault();pickTool(tools[Number(key)-1][0]);return}
    if(key==='delete'||key==='backspace'){e.preventDefault();remove();return}
    if(tool==='select'&&(key==='['||key===']')&&shapes.length){e.preventDefault();select((selected+(key===']'?1:-1)+shapes.length)%shapes.length);return}
    const delta={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[key]
    if(tool==='select'){
      if(!delta||selected<0)return;e.preventDefault();setShapes(shapes.map((s,i)=>i===selected?shifted(s,delta[0]*(e.shiftKey?10:1),delta[1]*(e.shiftKey?10:1),w,h):s));return
    }
    if(key==='escape'&&drag.current?.kbd){e.preventDefault();e.stopPropagation();drag.current=null;cursor.current=null;queue();return}
    let p=cursor.current||{x:Math.floor(w/2),y:Math.floor(h/2)}
    if(delta){e.preventDefault();const step=Math.max(1,Math.round(3*w/canvas.current.getBoundingClientRect().width))*(e.shiftKey?10:1)
      cursor.current={x:Math.max(0,Math.min(w-1,p.x+step*delta[0])),y:Math.max(0,Math.min(h-1,p.y+step*delta[1]))}
      if(drag.current?.kbd)drag.current.draft=extendShape(drag.current.draft,cursor.current)
      queue();return
    }
    if(key!=='enter'&&key!==' ')return
    e.preventDefault();if(e.repeat)return
    if(drag.current?.kbd){const s=drag.current.draft;drag.current=null;if(meaningful(s))setShapes([...shapes,s])}
    else if(shapes.length<SHAPE_LIMIT){cursor.current=p;drag.current={mode:'draw',kbd:true,draft:startShape(tool,p,color,w,h)}}
    else notice('标注已达上限。')
    queue()
  }
  return <section className="snap-editor" onKeyDown={keys}>
    <div className="snap-surface" ref={surface}>
      <canvas ref={canvas} data-snapshot-canvas="" data-tool={tool} tabIndex={0} role="group" aria-label="截图标注画布" aria-description="1 至 4 切换工具。方向键定位，回车开始或完成标注。在选择模式下用方括号选择标注，方向键微移。" title="拖动绘制；键盘方向键定位，回车开始或完成标注。" onBlur={()=>{if(drag.current?.kbd){drag.current=null}cursor.current=null;queue()}} onPointerDown={down} onPointerMove={e=>{if(drag.current){advance(e);queue()}}} onPointerUp={up} onPointerCancel={()=>{drag.current=null;queue()}} onLostPointerCapture={()=>{if(drag.current){drag.current=null;queue()}}}/>
    </div>
    <div className="snap-tools" role="group" aria-label="标注工具">
      <span className="snap-toolset">{tools.map(([id,label,Icon])=><ToolButton key={id} name={label} data-snapshot-tool={id} active={tool===id} disabled={busy} onClick={()=>pickTool(id)}><Icon/></ToolButton>)}</span>
      <span className="snap-toolset snap-colors">{COLORS.map((v,i)=><ToolButton key={v} name={colorNames[i]} active={color===v} disabled={busy} onClick={()=>pickColor(v)}><i className={'snap-swatch sw'+i}/></ToolButton>)}</span>
      <span className="snap-toolset"><ToolButton name="撤销标注" disabled={busy||history.at===0} onClick={()=>seek(-1)}><Undo2/></ToolButton>
        <ToolButton name="重做标注" disabled={busy||history.at===history.items.length-1} onClick={()=>seek(1)}><Redo2/></ToolButton>
        <ToolButton name="删除标注" disabled={busy||selected<0} onClick={remove}><Trash2/></ToolButton></span>
    </div>
    <footer><button type="button" className="snap-secondary" onClick={back} disabled={busy}><ArrowLeft/>重新截取</button>
      <button type="button" className="snap-confirm" data-snapshot-attach="" disabled={busy} onClick={()=>submit(()=>pngFile(image,shapes,alive))}>{busy?<LoaderCircle className="spin"/>:<Check/>}添加到草稿</button></footer>
  </section>
}
export function SnapshotComposer({sessionId,onClose,onAttach}){
  // Parent keys this dialog by account, project and conversation, including unsent drafts.
  return <SnapshotSession key={sessionId} sessionId={sessionId} onClose={onClose} onAttach={onAttach}/>
}
function SnapshotSession({sessionId,onClose,onAttach}){
  const box=useRef(null),live=useRef(false),seq=useRef(0),ticket=useRef(null),image=useRef(null),pending=useRef(false)
  const [sources,setSources]=useState([]),[sourceNotice,setSourceNotice]=useState(''),[kind,setKind]=useState('region'),[bitmap,setBitmap]=useState(null),[stage,stageTo]=useState('loading'),[error,setError]=useState('')
  const bridge=()=>window.manbo.capture
  const alive=()=>live.current
  function dropTicket(t){if(t)Promise.resolve().then(()=>bridge().cancel(sessionId,{ticket:t})).catch(()=>{})}
  function clearImage(){const im=image.current;image.current=null;im?.close()}
  async function list(){
    const n=++seq.current;dropTicket(ticket.current);ticket.current=null;clearImage()
    setBitmap(null);setSources([]);setError('');stageTo('loading');pending.current=true
    try{
      const r=await bridge().list(sessionId)
      if(!live.current||seq.current!==n){dropTicket(r?.ticket);return}
      if(r?.error||!r?.ticket||!Array.isArray(r.sources))fail(displayError(r,'无法读取截图来源。'))
      ticket.current=r.ticket;setSourceNotice(typeof r.notice==='string'?r.notice:'');setSources(r.sources);setKind(old=>r.sources.some(s=>s.kind===old)?old:r.sources[0]?.kind||'region');stageTo('sources')
    }catch(e){if(live.current&&seq.current===n){setError(displayError(e,'无法读取截图来源。'));stageTo('sources')}}
    finally{if(seq.current===n)pending.current=false}
  }
  async function take(s){
    if(!ticket.current||pending.current)return
    const n=++seq.current;pending.current=true;stageTo('taking');setError('')
    let bytes,im
    try{
      const r=await bridge().take(sessionId,{ticket:ticket.current,id:s.id})
      if(r?.bytes)bytes=asBytes(r.bytes)
      if(!live.current||seq.current!==n)return
      ticket.current=null
      if(r?.cancelled){await list();return}
      if(r?.error||r?.mime!=='image/png'||!bytes?.length||bytes.length>MAX_BYTES)fail(displayError(r,'无法读取所选画面。'))
      if(!validSnapshotFrame(bytes,r.width,r.height))fail('截图尺寸不可用。')
      im=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      if(!live.current||seq.current!==n)return
      if(im.width!==r.width||im.height!==r.height)fail('截图尺寸不一致。')
      image.current=im;setBitmap(im);im=null;stageTo('editing')
    }catch(e){if(live.current&&seq.current===n){dropTicket(ticket.current);ticket.current=null;setError(displayError(e,'无法读取所选画面。'));stageTo('sources');setSources([])}}
    finally{im?.close();try{bytes?.fill(0)}catch{/* detached IPC buffer */}if(seq.current===n)pending.current=false}
  }
  async function submit(makeFile){
    if(pending.current||stage!=='editing')return
    pending.current=true;const n=seq.current;stageTo('importing');setError('')
    try{
      const file=await makeFile();if(!file||!live.current||seq.current!==n)return
      if(await onAttach(file)===false)fail('未能将截图加入草稿。')
      if(live.current&&seq.current===n)onClose()
    }catch(e){if(live.current&&seq.current===n){setError(displayError(e,'未能将截图加入草稿。'));stageTo('editing')}}
    finally{if(seq.current===n)pending.current=false}
  }
  useLayoutEffect(()=>{const d=box.current;live.current=true;d.showModal();return()=>{
    live.current=false;seq.current++;dropTicket(ticket.current);ticket.current=null;clearImage();d.close()
  }},[sessionId])
  useEffect(()=>{void list()},[sessionId])
  const editing=!!bitmap
  return <dialog ref={box} className={'snapshot-dialog '+(editing?'is-editor':'is-picker')} aria-label="截取画面" onCancel={e=>{e.preventDefault();if(stage!=='importing')onClose()}}>
    <header className="snap-header"><div><ScanLine/><strong>{editing?'标注截图':'截取画面'}</strong></div><ToolButton name="关闭截图" disabled={stage==='importing'} onClick={onClose}><X/></ToolButton></header>
    {editing?<>{!!error&&<div className="snap-error" role="alert">{error}</div>}<Editor image={bitmap} alive={alive} submit={submit} back={()=>void list()} busy={stage==='importing'} notice={setError}/></>:
      <SourcePicker sources={sources} sourceNotice={sourceNotice} kind={kind} setKind={setKind} take={take} loading={stage==='loading'||stage==='taking'} reload={()=>void list()} error={error}/>}
  </dialog>
}
