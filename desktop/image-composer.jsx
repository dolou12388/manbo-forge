import React,{useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,ChevronDown,Image as ImageIcon,ImageOff,ImagePlus,LoaderCircle,RotateCcw,X} from 'lucide-react'
import {nextImageIds,planImport,reordered,transferFiles} from './image-input.mjs'

const api=()=>window.manbo.images
const safeError=(result,fallback)=>result?.error?String(result.error).slice(0,160):fallback
const blank={working:false,note:'',failed:false}

// A transaction captures the displayed session, never a mutable global active ID.
export function useImageComposer(sessionId,refs){
  const [local,setLocal]=useState({}),inFlight=useRef(new Set()),[over,drag]=useState(null),depth=useRef(0),picker=useRef(null)
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    depth.current=0;drag(null)
    const prevent=e=>{if(Array.from(e.dataTransfer?.types||[]).includes('Files'))e.preventDefault()}
    const clear=()=>{depth.current=0;drag(null)},finish=e=>{prevent(e);clear()},cancel=e=>{if(e.key==='Escape')clear()}
    window.addEventListener('dragover',prevent);window.addEventListener('drop',finish);window.addEventListener('dragend',clear);window.addEventListener('blur',clear);window.addEventListener('keydown',cancel)
    return()=>{window.removeEventListener('dragover',prevent);window.removeEventListener('drop',finish);window.removeEventListener('dragend',clear);window.removeEventListener('blur',clear);window.removeEventListener('keydown',cancel)}
  },[sessionId])
  const view=local[sessionId]||blank
  const tell=(id,attrs)=>{if(mounted.current)setLocal(prev=>({...prev,[id]:{...(prev[id]||blank),...attrs}}))}
  async function run(fn,{id=sessionId,importing=false}={}){
    if(!id||inFlight.current.has(id))return false
    inFlight.current.add(id);tell(id,{working:true,note:importing?'正在导入图片…':'',failed:false})
    try{await fn();tell(id,{working:false,note:'',failed:false});return true}
    catch(e){tell(id,{working:false,note:e.userMessage||'无法处理图片，请重试。',failed:importing});return false}
    finally{inFlight.current.delete(id)}
  }
  function checked(result,fallback){if(!result||result.error)throw Object.assign(new Error(),{userMessage:safeError(result,fallback)})}
  function ingest(files){
    const id=sessionId,count=refs.length
    return run(async()=>{
      let plan
      try{plan=planImport(files,count)}catch(e){throw Object.assign(new Error(),{userMessage:e.message})}
      for(const {file,mime} of plan){
        const bytes=new Uint8Array(await file.arrayBuffer())
        try{checked(await api().import(id,{mime,bytes}),'图片导入失败。')}finally{bytes.fill(0)}
      }
    },{id,importing:true})
  }
  const items=nextImageIds(refs)
  function change(ids){return run(async()=>checked(await api().draft(sessionId,ids),'未能更改图片顺序。'))}
  function reuse(turnId,id){return run(async()=>checked(await api().reuse(sessionId,turnId,id),'未能引用这张图片。'))}
  function capability(model,status){return run(async()=>checked(await api().capability(sessionId,model,status),'未能保存模型能力。'))}
  function paste(e){
    const files=transferFiles(e.clipboardData)
    if(!files.length)return // Native, including IME, ordinary text and replacement selection.
    e.preventDefault()
    // A file paste may contain a private absolute path or HTML URL as text/plain.
    // Only import the selected pixels; leave the existing typed draft untouched.
    void ingest(files)
  }
  function fileDrag(e){return Array.from(e.dataTransfer?.types||[]).includes('Files')}
  return {view,picker,items,ingest,paste,reuse,capability,clear:()=>tell(sessionId,{note:'',failed:false}),
    notice:note=>tell(sessionId,{note,failed:false}),isBusy:()=>inFlight.current.has(sessionId),
    move:(index,delta)=>{const next=reordered(items,index,index+delta);if(next!==items)return change(next)},
    remove:index=>change(items.filter((_,i)=>i!==index)),
    over:over===sessionId&&!!sessionId,dropProps:{
      onDragEnter:e=>{if(fileDrag(e)){e.preventDefault();depth.current++;drag(sessionId)}},
      onDragOver:e=>{if(fileDrag(e)){e.preventDefault();e.dataTransfer.dropEffect='copy'}},
      onDragLeave:e=>{if(fileDrag(e)){depth.current=Math.max(0,depth.current-1);if(!depth.current)drag(null)}},
      onDrop:e=>{if(!fileDrag(e))return;e.preventDefault();depth.current=0;drag(null);const files=transferFiles(e.dataTransfer);if(files.length)void ingest(files)}
    }}
}

// Decrypt only a small number of visible previews at once, even when multiple
// history groups are expanded beside a full draft. No plaintext preview cache.
const pendingPreviews=[]
let previewCount=0
function localPreview(read,priority){
  return new Promise((resolve,reject)=>{
    const task=async()=>{
      previewCount++
      try{resolve(await read())}catch(e){reject(e)}
      finally{previewCount--;const next=pendingPreviews.shift();next?.()}
    }
    if(previewCount<3)void task()
    else if(priority)pendingPreviews.unshift(task)
    else pendingPreviews.push(task)
  })
}

// Only bounded, already validated thumbnails or normalized images from the broker
// are decoded. Do not expose file paths, create file:// or network URLs, or relax CSP.
function LocalImage({sessionId,id,full=false,label}){
  const ref=useRef(null),[status,show]=useState('loading')
  useEffect(()=>{
    let live=true,bitmap=null,bytes=null
    const canvas=ref.current
    show('loading')
    ;(async()=>{
      const result=await localPreview(()=>live?api().preview(sessionId,id,full):undefined,full)
      if(!live)return
      if(result?.error||!['image/png','image/jpeg','image/webp'].includes(result?.mime))throw Error()
      bytes=new Uint8Array(result.bytes)
      if(!bytes.length||bytes.length>4*1024*1024)throw Error()
      bitmap=await createImageBitmap(new Blob([bytes],{type:result.mime}))
      if(!live)return
      if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>4194304)throw Error()
      canvas.width=bitmap.width;canvas.height=bitmap.height
      canvas.getContext('2d').drawImage(bitmap,0,0);show('ready')
    })().catch(()=>{if(live)show('missing')}).finally(()=>{bitmap?.close();bytes?.fill(0)})
    return()=>{live=false;canvas.width=1;canvas.height=1}
  },[sessionId,id,full])
  return <span className={'mf-local-image '+status}><canvas ref={ref} hidden={status!=='ready'} role="img" aria-label={label}/>
    {status==='loading'&&<LoaderCircle className="spin" aria-label="加载本地图片"/>}
    {status==='missing'&&<span className="mf-missing"><ImageOff/>图片不可用</span>}</span>
}

export function ImagePicker({images}){
  return <><input ref={images.picker} id="image-picker" type="file" tabIndex={-1} hidden multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)void images.ingest(files)}}/>
    <button type="button" className="mf-add-image" title="添加图片（也可粘贴或拖入）" aria-label="添加图片" disabled={images.view.working} onClick={()=>images.picker.current?.click()}><ImagePlus/></button></>
}
export function ImageDraft({refs,sessionId,images,preview,capability,model,command,team}){
  const [confirm,setConfirm]=useState(false)
  useEffect(()=>setConfirm(false),[model,sessionId,capability?.status,refs.length])
  return <>
    {images.over&&<div className="mf-drop-hint" role="status"><ImagePlus/>松开以添加图片</div>}
    {refs.length>0&&<>
      <div className="mf-draft-images" aria-label="待发送图片">{refs.map((r,i)=><div key={r.id} className="mf-draft-tile" data-image-id={r.id}>
        <button className="mf-thumb" aria-label={'查看图 '+(i+1)} title="本地预览 · Alt + 左右键排序，Delete 移除" onClick={()=>preview(r,i)} onKeyDown={e=>{
          if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();images.move(i,e.key==='ArrowLeft'?-1:1)}
          else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();images.remove(i)}
        }}><LocalImage sessionId={sessionId} id={r.id} label={'图 '+(i+1)}/><span className="mf-image-index">{i+1}</span></button>
        <button className="mf-remove" aria-label={'移除图 '+(i+1)} title="移除图片" disabled={images.view.working} onClick={()=>images.remove(i)}><X/></button>
        {refs.length>1&&<div className="mf-arrange"><button aria-label={'将图 '+(i+1)+' 前移'} disabled={!i||images.view.working} onClick={()=>images.move(i,-1)}><ArrowLeft/></button><button aria-label={'将图 '+(i+1)+' 后移'} disabled={i===refs.length-1||images.view.working} onClick={()=>images.move(i,1)}><ArrowRight/></button></div>}
      </div>)}</div>
      {command?<p className="mf-image-note warn">图片不会发给搜索引擎。请移除图片，或改为普通对话。</p>:
       <div className={'mf-image-note '+(capability?.status==='supported'?'':'warn')}>
         {capability?.status==='supported'?<>{team?'仅主模型接收本轮图片，助手只接收文字任务。':'本轮图片仅发送给当前模型。'}{capability?.source==='manual'&&<button disabled={images.view.working} onClick={()=>images.capability(model,'unknown')}>撤销手动标记</button>}</>:
          capability?.status==='unsupported'?<>当前模型不支持图片，请切换模型或移除图片。{capability?.source==='manual'&&<button disabled={images.view.working} onClick={()=>images.capability(model,'unknown')}>撤销手动标记</button>}</>:
          <>{confirm?<><span>仅将当前账号的 {model} 标记为支持图片，不会发送测试请求。</span><button disabled={images.view.working} onClick={()=>images.capability(model,'supported')}>确认此模型支持图片</button><button onClick={()=>setConfirm(false)}>取消</button></>:
          <><span>视觉能力未确认，请切换模型。</span>{model&&<button onClick={()=>setConfirm(true)}>标记为支持视觉</button>}</>}</>}
       </div>}
    </>}
    {images.view.note&&<div className={'mf-image-note '+(images.view.working?'':'warn')} role="status">{images.view.working&&<LoaderCircle className="spin"/>}{images.view.note}{!images.view.working&&<button aria-label="关闭图片提示" onClick={images.clear}>知道了</button>}</div>}
  </>
}

export function HistoryImages({refs=[],sessionId,turnId,reuse,preview}){
  const [open,setOpen]=useState(false),[pending,wait]=useState(false),[note,tell]=useState('')
  if(!refs.length)return null
  async function add(id){wait(true);const ok=await reuse(turnId,id);wait(false);tell(ok?'已加入当前草稿，尚未发送。':'未能加入草稿，请查看输入框提示。')}
  return <details className="history-images" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><ImageIcon/>{refs.length} 张图片<ChevronDown/></summary>
    {open&&<div className="mf-history-grid">{refs.map((r,i)=><div key={r.id} className="mf-history-tile">
      <button className="mf-thumb" aria-label={'查看图 '+(i+1)} onClick={()=>preview(r,i)}><LocalImage sessionId={sessionId} id={r.id} label={'历史图 '+(i+1)}/><span className="mf-image-index">{i+1}</span></button>
      <button disabled={pending} aria-label={'再次引用图 '+(i+1)} title="加入当前草稿，不会立即发送" onClick={()=>add(r.id)}><RotateCcw/>再次引用</button>
    </div>)}{note&&<small role="status">{note}</small>}</div>}
  </details>
}
export function ImageLightbox({sessionId,item,close}){
  const dialog=useRef(null)
  useEffect(()=>{const el=dialog.current;el.showModal();return()=>el.close()},[])
  return <dialog className="mf-lightbox" aria-label="图片预览" ref={dialog} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current)close()}}>
    <div className="mf-lightbox-shell"><header><strong>图 {item.index+1}</strong><span>{item.ref.width} × {item.ref.height} · 本地预览</span><button autoFocus aria-label="关闭图片预览" onClick={close}><X/></button></header>
      <LocalImage sessionId={sessionId} id={item.ref.id} full label="大图预览"/>
    </div>
  </dialog>
}
