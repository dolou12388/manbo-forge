import React,{useEffect,useRef,useState} from 'react'
import {AlertCircle,ChevronDown,FileText,FileSpreadsheet,Presentation,LoaderCircle,Paperclip,RotateCcw,X} from 'lucide-react'
import {attachmentSize,documentBudget,documentLabel,planDocuments} from './document-input.mjs'
import {isLargeLocalImage} from './image-input.mjs'
import {pruneSessionMap} from './session-delete-ui.mjs'

const api=()=>window.manbo.documents
const blank={working:false,note:'',failed:false}
const failure=(result, fallback)=>result?.error?String(result.error).slice(0,160):fallback
const warnings=ref=>Array.isArray(ref?.warnings)?ref.warnings.filter(x=>typeof x==='string').slice(0,128):[]
const icon=ref=>ref.kind==='xlsx'?FileSpreadsheet:ref.kind==='pptx'?Presentation:FileText
const cardIssue=ref=>{
  if(ref.localReference)return ''
  if(ref.truncated)return '已截断'
  if(!ref.chars)return ref.kind==='pdf'?'无文字 · 未执行 OCR':'无可用文字'
  if(ref.kind==='pdf'&&warnings(ref).some(w=>/第\s*\d+\s*页未提取|页面无可提取文字/.test(w)))return '部分页无文字 · 未执行 OCR'
  // Expected format/extraction notices belong in the preview, not a warning
  // badge on every healthy text file.
  return ''
}
const cardMeta=ref=>{
  if(ref.localReference)return documentLabel(ref)+' · '+attachmentSize(ref.rawBytes)
  const units={pdf:'页',xlsx:'张工作表',pptx:'张幻灯片'}
  const sections=units[ref.kind]&&Number(ref.sectionCount)>0?ref.sectionCount+' '+units[ref.kind]:''
  const chars=Number(ref.chars)>0?Number(ref.chars).toLocaleString('zh-CN')+' 字符':''
  return [sections,chars].filter(Boolean).join(' · ')
}
function checked(result,fallback){if(!result||result.error)throw Object.assign(new Error(),{userMessage:failure(result,fallback)})}

// Renderer receives only safe metadata, and the scoped broker owns actual text.
// Never retain file objects, raw bytes, or extracted text in any global cache.
export function useDocumentComposer(sessionId,refs,validSessions){
  const [local,setLocal]=useState({}),busy=useRef(new Set()),picker=useRef(null),mounted=useRef(true),allowed=useRef(validSessions);allowed.current=validSessions
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const view=local[sessionId]||blank
  const tell=(id,attrs)=>{if(mounted.current&&(!allowed.current||allowed.current.has(id)))setLocal(prev=>({...prev,[id]:{...(prev[id]||blank),...attrs}}))}
  function prune(ids){setLocal(prev=>pruneSessionMap(prev,ids));for(const id of busy.current)if(!ids.has(id))busy.current.delete(id)}
  async function run(fn,{id=sessionId,importing=false}={}){
    if(!id||busy.current.has(id))return false
    busy.current.add(id);tell(id,{working:true,note:importing?'正在添加文件…':'',failed:false})
    try{await fn();tell(id,{working:false,note:'',failed:false});return true}
    catch(e){tell(id,{working:false,note:e.userMessage||'无法处理文件，请重试。',failed:importing});return false}
    finally{busy.current.delete(id)}
  }
  const ingest=(files,localFiles)=>{
    const id=sessionId,count=refs.length
    return run(async()=>{
      let plan
      try{plan=planDocuments(files,count)}catch(e){throw Object.assign(new Error(),{userMessage:e.message})}
      for(const [index,{file,name,reference}] of plan.entries()){
        if(plan.length>1)tell(id,{working:true,note:'正在添加 '+(index+1)+'/'+plan.length+'…',failed:false})
        if(reference||localFiles?.has(file)){
          const result=await api().reference(id,file)
          if(result?.requiresLocalFile===true&&isLargeLocalImage(name,file.size))
            throw Object.assign(new Error(),{userMessage:'图片超过单张 20 MiB，无法直接作为视觉输入。请选择磁盘原文件或从资源管理器拖入，建立本地引用。'})
          checked(result,'无法添加本地引用。')
          continue
        }
        const bytes=new Uint8Array(await file.arrayBuffer())
        let result
        try{result=await api().import(id,{name,bytes})}finally{bytes.fill(0)}
        // A parser refusal alone may fall back to an OS-backed reference.
        // Never repeat on storage/commit, permission or session errors.
        if(result?.canReference===true&&result?.error){
          const fallback=await api().reference(id,file)
          if(!fallback?.error){checked(fallback,'文件引用失败。');continue}
        }
        checked(result,'文件导入失败。')
      }
    },{id,importing:true})
  }
  const remove=index=>run(async()=>checked(await api().draft(sessionId,refs.filter((_,i)=>i!==index).map(r=>r.id)),'未能移除文件。'))
  const reuse=(turnId,id)=>run(async()=>checked(await api().reuse(sessionId,turnId,id),'未能再次引用文件。'))
  return {view,picker,ingest,remove,reuse,prune,isBusy:()=>busy.current.has(sessionId),clear:()=>tell(sessionId,{note:'',failed:false}),
    notice:note=>tell(sessionId,{note,failed:false}),fail:note=>tell(sessionId,{note,failed:true})}
}

export function DocumentPicker({documents,blocked,intake,showLabel=false}){
  return <><input ref={documents.picker} id="document-picker" type="file" hidden tabIndex={-1} multiple onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)void intake(files)}}/>
    <button type="button" className="mf-add-document" aria-label="添加文件" title="添加文件（也可粘贴或拖入）" disabled={blocked||documents.view.working} onClick={()=>documents.picker.current?.click()}><Paperclip/>{showLabel&&<span>添加文件</span>}</button></>
}

function FileCard({refItem,index,preview,remove,reuse,disabled}){
  const Icon=icon(refItem),issue=cardIssue(refItem),meta=cardMeta(refItem)
  return <div className="mf-doc-card" data-document-id={refItem.id}>
    <button type="button" className="mf-doc-preview" aria-label={'查看文件 '+(index+1)} title={refItem.name} onClick={()=>preview(refItem,index)}>
      <Icon/><span className="mf-doc-label"><strong>{refItem.name}</strong><small className="mf-doc-meta">{meta}{issue&&<span className="mf-doc-caution"><AlertCircle/>{issue}</span>}</small></span>
    </button>
    {remove&&<button type="button" className="mf-doc-remove" aria-label={'移除文件 '+(index+1)} title="移除文件" disabled={disabled} onClick={()=>remove(index)}><X/></button>}
    {reuse&&<button type="button" className="mf-doc-reuse" disabled={disabled} aria-label={'再次引用文件 '+(index+1)} title="加入当前草稿，不会发送" onClick={()=>reuse(refItem.id)}><RotateCcw/><span>引用</span></button>}
  </div>
}

export function DocumentDraft({refs,documents,preview,blocked}){
  return <>
    {!!refs.length&&<>
      <div className="mf-draft-documents" aria-label="待发送文件">{refs.map((r,i)=><FileCard key={r.id} refItem={r} index={i} preview={preview} remove={documents.remove} disabled={blocked||documents.view.working}/>)}</div>
    </>}
    {documents.view.note&&<div className={'mf-document-note '+(documents.view.working?'':'warn')} role="status">{documents.view.working&&<LoaderCircle className="spin"/>}{documents.view.note}{!documents.view.working&&<button type="button" aria-label="关闭文件提示" title="关闭提示" onClick={documents.clear}><X/></button>}</div>}
  </>
}

// One contextual notice for the entire mixed draft. No repeated type-by-type
// descriptions; keep model routing, data reduction, incompatibility and
// truncation visible precisely when those conditions matter.
export function AttachmentNotice({images,documents,capability,command,team}){
  if(!images.length&&!documents.length)return null
  const notes=[]
  if(command)notes.push('搜索命令不会发送附件，请移除附件或改为普通对话。')
  else{
    if(images.length&&capability?.status==='unsupported')notes.push('当前模型不支持图片，请切换模型或移除图片。')
    else if(images.length&&capability?.status!=='supported')notes.push('视觉能力未知；发送失败保留草稿，不自动换模型或重试。')
    if(documents.length&&documentBudget(documents))notes.push('文件文字超过 30,000 字符，发送时截断。')
  }
  const routing=command?'':team?'仅主模型接收附件 · 助手仅接收文字任务':'附件仅发给当前模型'
  const extract=command||!documents.length?'':documents.some(r=>r.localReference)?'本地引用只发送路径，不上传原文件':'文件仅发送提取文字（≤30,000 字符）'
  return <div className="attachment-notice" aria-live="polite">
    {!!notes.length&&<span className="attachment-warning" role="status"><AlertCircle/>{notes.join(' ')}</span>}
    {routing&&<span className="attachment-route" title="只有主动发送才会将该轮附件提供给模型；后续轮次不会自动附上原图和文件提取区。图片能力未知时不会自动发探测请求。">{[routing,extract].filter(Boolean).join(' · ')}</span>}
  </div>
}

export function HistoryDocuments({refs=[],sessionId,turnId,reuse,preview,blocked}){
  const [open,setOpen]=useState(false),[pending,wait]=useState(false),[note,tell]=useState('')
  if(!refs.length)return null
  async function add(id){wait(true);try{const ok=await reuse(turnId,id);tell(ok?'已加入草稿':'文件不可用或未能加入草稿，请查看文件提示。')}finally{wait(false)}}
  return <details className="history-documents" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><Paperclip/>{refs.length} 个文件<ChevronDown/></summary>
    {open&&<div className="mf-history-documents">{refs.map((r,i)=><FileCard key={r.id} refItem={r} index={i} preview={preview} reuse={add} disabled={blocked||pending}/>)}{note&&<small role="status">{note}</small>}</div>}
  </details>
}

// Preview is an explicit local read. It is mounted only for the currently displayed
// session. Render untrusted text as React text, never HTML, Markdown, scripts, URLs,
// file paths, embedded PDF/Office contents, formulas or external links.
export function DocumentPreview({sessionId,item,close}){
  const dialog=useRef(null),[view,setView]=useState(null),[pages,setPages]=useState([0]),[locateError,setLocateError]=useState('')
  const r=item.ref,isRef=r.localReference===true,isPaged=isRef&&r.kind==='text',offset=pages[pages.length-1]
  useEffect(()=>{const el=dialog.current;el.showModal();return()=>el.close()},[])
  useEffect(()=>{
    let live=true;setView(null)
    ;(async()=>{
      if(isPaged){
        const page=await api().chunk(sessionId,r.id,offset)
        if(!live)return
        if(page?.error){
          if(/UTF-8/.test(page.error)){setView({encoding:true});return}
          throw Error()
        }
        if(typeof page?.text!=='string'||page.offset!==offset||!(page.nextOffset>offset)||page.nextOffset>r.rawBytes)throw Error()
        setView({page});return
      }
      const result=await api().preview(sessionId,item.ref.id)
      if(!live)return
      if(result?.error||!Array.isArray(result?.sections))throw Error()
      let chars=0
      const sections=result.sections.slice(0,128).map(s=>{
        if(typeof s?.text!=='string'||typeof s?.label!=='string')throw Error()
        const label=s.label.slice(0,256),available=Math.max(0,65536-chars),text=s.text.slice(0,available)
        chars+=text.length;return {label,text,truncated:s.truncated||text.length<s.text.length}
      })
      setView({sections,warnings:warnings(result),truncated:result.truncated||result.sections.length>128||chars>=65536})
    })().catch(()=>{if(live)setView({missing:true})})
    return()=>{live=false}
  },[sessionId,r.id,offset,isPaged])
  return <dialog className="mf-document-preview" aria-label="文件预览" ref={dialog} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current)close()}}>
    <header><FileText/><div><strong>{r.name}</strong><small>{documentLabel(r)}{!isRef&&' · 本地文字预览'}</small></div><button type="button" autoFocus aria-label="关闭文件预览" title="关闭预览" onClick={close}><X/></button></header>
    {!isRef&&<p className="mf-doc-safety">仅提取文字，不执行内容或外链。每轮发送上限 30,000 字符。</p>}
    <div className="mf-doc-sections">
      {!view?<p role="status"><LoaderCircle className="spin"/>正在读取本地文字…</p>:view.missing?<p role="status"><AlertCircle/>{isRef?'文件不可用或已变化，请重新选择原文件。':'本地文件不可用，仍可查看历史消息文字。'}</p>:view.encoding?<p role="status">无法按 UTF-8 预览此段。仍可发送本地路径，由模型按现有权限处理。</p>:isPaged?<section><div className="mf-ref-paging"><button type="button" aria-label="上一段" disabled={pages.length<2} onClick={()=>setPages(p=>p.slice(0,-1))}>上一段</button><small>{offset.toLocaleString('zh-CN')}–{view.page.nextOffset.toLocaleString('zh-CN')} 字节</small><button type="button" aria-label="下一段" disabled={view.page.eof} onClick={()=>setPages(p=>p[p.length-1]===offset?[...p,view.page.nextOffset]:p)}>下一段</button></div><pre>{view.page.text}</pre></section>:isRef?<section><p>未提取正文。发送后，本轮主模型会收到所选文件的本机路径，可按现有权限尝试读取。</p></section>:<>
        {(view.truncated||warnings(view).some(w=>!w.startsWith('内容按纯文字读取：')))&&<div className="mf-doc-warnings" role="status">{view.truncated&&<p><AlertCircle/>提取文字已截断。</p>}{warnings(view).filter(w=>!w.startsWith('内容按纯文字读取：')&&!(view.truncated&&w.startsWith('提取内容已按本地预算截断'))).map((w,i)=><p key={i}>{w}</p>)}</div>}
        {!view.sections.length&&<p>未提取到可用文字。</p>}
        {view.sections.map((s,i)=><section key={i}><h3>{s.label}{s.truncated&&' · 已截断'}</h3><pre>{s.text||'（本节未提取到文字）'}</pre></section>)}
      </>}
    </div>
    {isRef&&<footer><button type="button" disabled={!view||view.missing} onClick={async()=>{try{const x=await api().locate(sessionId,r.id);if(x?.error)throw Error();setLocateError('')}catch{setLocateError('文件不可用或已变化，请重新选择。')}}}>在文件夹中显示</button>{locateError&&<small role="status">{locateError}</small>}</footer>}
  </dialog>
}
