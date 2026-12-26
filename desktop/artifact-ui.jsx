import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
// The non-minified classic-script build publishes icon module variables at top
// level. Do not load Lucide's File or Image modules: they shadow DOM constructors.
import {AlertCircle,ChevronDown,ChevronLeft,ChevronRight,Code2,Download,ExternalLink,FileCode2,FileImage,FilePlus2,FileText,GitCompareArrows,Layers,LoaderCircle,PanelRightClose,Pencil} from 'lucide-react'

// Only fixed React elements and text nodes. No URL from a file is navigable;
// only image bytes already decoded by the main-process adapter are displayable.
const plain=(v,n=1024)=>typeof v==='string'?v.slice(0,n):''
const imageUrl=v=>typeof v==='string'&&v.length<=24*1024*1024&&/^data:image\/(?:png|jpeg);base64,[A-Za-z\d+/]+={0,2}$/.test(v)?v:undefined
const BLOCK={h1:'h2',h2:'h3',h3:'h4',p:'p',li:'p',pre:'pre',quote:'blockquote',row:'p'}
const SAFE_TAGS=new Set('article section div p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code strong em table caption thead tbody tfoot tr th td br hr sup sub'.split(' '))
function staticTree(nodes){
  let budget=4096,chars=65536
  function render(xs,depth){
    const rows=[]
    if(depth>80||!Array.isArray(xs))return rows
    for(let i=0;i<xs.length&&budget>0&&chars>0;i++){
      const n=xs[i];budget--
      if(n?.tag==='text'){const t=plain(n.text,chars);chars-=t.length;rows.push(t)}
      else if(SAFE_TAGS.has(n?.tag)){
        const Tag=n.tag
        rows.push(Tag==='br'||Tag==='hr'?<Tag key={i}/>:<Tag key={i}>{render(n.children,depth+1)}</Tag>)
      }
    }
    return rows
  }
  return render(nodes,0)
}
let inlineQueue=Promise.resolve()
function inlineRead(fn){
  const p=inlineQueue.then(fn,fn)
  inlineQueue=p.then(()=>{},()=>{})
  return p
}
// Generated images appear inline using only the same main-process validated
// immutable artifact handles as P72. Never interpret model Markdown/URLs.
export function StudioImageCard({sessionId,item,onEdit,locked}){
  const host=useRef(null),active=useRef(true),busyRef=useRef(false)
  const [near,setNear]=useState(false),[value,setValue]=useState(null),[retry,again]=useState(0),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    active.current=true
    const el=host.current
    const observer=new IntersectionObserver(entries=>setNear(entries.some(x=>x.isIntersecting)),{rootMargin:'320px 0px'})
    observer.observe(el)
    return()=>{active.current=false;observer.disconnect()}
  },[])
  useEffect(()=>{
    let live=true
    setValue(null)
    if(near)inlineRead(()=>live?window.manbo.artifacts.preview(sessionId,item.id,item.versionId,1):null).then(r=>{
      if(!live)return
      const src=r?.preview?.kind==='image'?imageUrl(r.preview.dataUrl):null
      setValue(src?{src}:{error:true})
    }).catch(()=>{if(live)setValue({error:true})})
    return()=>{live=false}
  },[near,sessionId,item.id,item.versionId,retry])
  async function useArtifact(op){
    if(busyRef.current)return
    busyRef.current=true;setBusy(true);setNotice('')
    try{const r=await window.manbo.artifacts[op](sessionId,item.id,item.versionId);if(r?.error&&active.current)setNotice(plain(r.error,200))}
    catch{if(active.current)setNotice('当前成果不可用，请从成果面板查看。')}
    finally{busyRef.current=false;if(active.current)setBusy(false)}
  }
  return <figure className="studio-chat-image" ref={host} data-studio-version={item.versionId}>
    <button type="button" className="studio-chat-visual" aria-label={'查看生成的图片 · v'+item.number} title="查看原图" disabled={busy} onClick={()=>useArtifact('open')}>
      {value?.src?<img src={value.src} alt={'生成的图片 · v'+item.number}/>:<span>{value?.error?'预览不可用':near?<LoaderCircle className="spin" aria-label="加载生成图片"/>:null}</span>}
    </button>
    <figcaption><span>v{item.number}</span><div>
      {value?.error&&<button type="button" title="重新加载预览" onClick={()=>again(n=>n+1)}>重新加载</button>}
      <button type="button" data-studio-export aria-label="导出 PNG" title="导出 PNG" disabled={busy} onClick={()=>useArtifact('export')}><Download/></button>
      <button type="button" data-studio-edit aria-label="继续编辑图片" title="继续编辑图片" disabled={busy||locked} onClick={()=>onEdit?.(item.reference)}><Pencil/></button>
    </div></figcaption>
    {notice&&<Notice error>{notice}</Notice>}
  </figure>
}
const sizes=n=>!Number.isSafeInteger(n)||n<0?'':n<1024?n+' B':n<1024*1024?+(n/1024).toFixed(1)+' KB':+(n/(1024*1024)).toFixed(1)+' MB'
const versionName=v=>'v'+v.number
function fileIcon(format){
  if(/^(png|jpe?g|webp)$/i.test(format))return FileImage
  if(/^(html?|tsx?|jsx?|py|css|json|go|rs|java|cpp|c|sh|yaml|yml)$/i.test(format))return FileCode2
  return FileText
}
function Notice({children,error=false,busy=false}){
  return <div role="status" className={'af-notice'+(error?' af-warning':'')}>{busy?<LoaderCircle className="spin"/>:error?<AlertCircle/>:null}{children}</div>
}
function PdfPages({page,pages,onPage}){
  return <div className="af-pages" aria-label="PDF 翻页"><span>PDF</span><button id="artifact-page-prev" aria-label="上一页" disabled={page<=1} onClick={()=>onPage(page-1)}><ChevronLeft/></button><output>{page} / {pages}</output><button id="artifact-page-next" aria-label="下一页" disabled={page>=pages} onClick={()=>onPage(page+1)}><ChevronRight/></button></div>
}
// Line numbers are generated by CSS, not copied into the source text. Bound
// the DOM cost of very long/minified source: those files use one text node.
const CodeView=React.memo(function CodeView({text}){
  const lines=text.length<=98304?text.split('\n',1601):null
  return <pre className="af-source af-code"><code>{!text?'（空文件）':!lines||lines.length>1600?text:lines.map((line,i)=><React.Fragment key={i}><span className="af-code-line">{line}</span>{i<lines.length-1?'\n':''}</React.Fragment>)}</code></pre>
})
function PreviewContent({value,file,page}){
  const kind=value?.kind,src=imageUrl(value?.dataUrl)
  const warnings=Array.isArray(value?.warnings)?value.warnings.slice(0,8).map(x=>plain(x,240)).filter(Boolean):[]
  return <div id="artifact-preview" data-artifact-kind={kind}>
    {(value.truncated||warnings.length>0)&&<Notice>{[...(value.truncated?['仅显示部分内容']:[]),...warnings].join(' · ')}</Notice>}
    {kind==='code'?<CodeView text={plain(value.text,1024*1024)}/>
    :kind==='text'?<pre className="af-source af-text"><code>{plain(value.text,1024*1024)||'（空文件）'}</code></pre>
    :kind==='image'||kind==='pdf'?src?<div className={'af-raster af-'+kind}><img src={src} alt={kind==='pdf'?file.name+' · 第 '+page+' 页':file.name}/></div>:<Notice error>未能显示本地画面。</Notice>
    :kind==='html'?<article className="af-paper af-web" aria-label="静态网页预览">{!value.tree?.length&&!value.blocks?.length&&<p>没有可显示的静态内容。</p>}{value.tree?.length?staticTree(value.tree):(Array.isArray(value.blocks)?value.blocks:[]).slice(0,2000).map((b,i)=>{
      const tag=Object.hasOwn(BLOCK,b?.type)?b.type:'p',Tag=BLOCK[tag]
      return <Tag className={'af-block-'+tag} key={i}>{plain(b?.text,65536)}</Tag>
    })}</article>
    :kind==='document'?<article className="af-paper af-office" aria-label="文档文字预览">{!(value.sections?.length)&&<p>没有可显示的文字。</p>}{(Array.isArray(value.sections)?value.sections:[]).slice(0,160).map((s,i)=><section key={i}><h3>{plain(s?.label,256)}</h3><pre>{plain(s?.text,262144)}</pre></section>)}</article>
    :<Notice error>此格式暂不支持预览。</Notice>}
    {kind==='pdf'&&!!value.text&&<details className="af-extract"><summary>本页文字</summary><pre>{plain(value.text,262144)}</pre></details>}
  </div>
}
function VersionDiff({result}){
  const lines=Array.isArray(result.lines)?result.lines.slice(0,3000):[]
  return <div id="artifact-diff">{result.truncated&&<Notice>仅显示部分差异。</Notice>}
    {!lines.length?<Notice>{result.truncated?'差异超出预览范围。':'未发现可显示的差异。'}</Notice>:<div className="af-diff-lines">{lines.map((line,i)=>{
      const k=['add','remove','same'].includes(line?.kind)?line.kind:'same'
      return <div data-diff-kind={k} key={i}><span aria-label={k==='add'?'新增':k==='remove'?'删除':undefined}>{k==='add'?'+':k==='remove'?'−':' '}</span><code>{plain(line?.text,65536)||' '}</code></div>
    })}</div>}
  </div>
}
function VisualPair({sessionId,item,from,to}){
  const [pair,setPair]=useState(null)
  useEffect(()=>{
    let live=true
    Promise.all([from,to].map(id=>window.manbo.artifacts.preview(sessionId,item.id,id,1))).then(rows=>{
      if(live)setPair(rows.map(r=>imageUrl(r?.preview?.dataUrl)))
    }).catch(()=>{if(live)setPair([])})
    return()=>{live=false}
  },[sessionId,item.id,from,to])
  return !pair?<Notice busy>正在读取两个版本…</Notice>:<div className="af-pair">{[from,to].map((id,i)=><figure key={id}><figcaption>{i?'对比版本':'基准版本'} · {versionName(item.versions.find(v=>v.id===id))}</figcaption>{pair[i]?<img src={pair[i]} alt={i?'对比版本':'基准版本'}/>:<p>该版本无可用画面</p>}</figure>)}</div>
}

// This component is keyed by account/session/workspace at its mounting site.
// Requests are single-flight per poll. Late results cannot repopulate another
// selection, another page, a closed dock, or a different conversation.
export function ArtifactDock({sessionId,canPick,canEditStudio=true,overlay,close,onEditImage}){
  const broker=window.manbo.artifacts,host=useRef(null),live=useRef(false),generation=useRef(0),action=useRef(false)
  const [catalog,update]=useState(null),[listError,listFailed]=useState(''),[chosen,choose]=useState('')
  const [pin,pinVersion]=useState(''),[basePin,pinBase]=useState(''),[compare,setCompare]=useState(false),[page,setPage]=useState(1)
  const [content,receive]=useState(null),[pending,setPending]=useState(''),[notice,tell]=useState(''),[retry,setRetry]=useState(0)
  const items=catalog?.items||[],item=items.find(x=>x.id===chosen)||items[0],versions=item?.versions||[]
  const latest=versions.find(v=>v.id===item?.latestVersionId)||versions[0],v=versions.find(x=>x.id===pin)||latest
  const other=versions.filter(x=>x.id!==v?.id),base=other.find(x=>x.id===basePin)||other.find(x=>Number(x.number)<Number(v?.number))||other[0],diff=compare&&!!base
  const [pageKey,setPageKey]=useState(''),[pdfMeta,setPdfMeta]=useState(null),versionKey=JSON.stringify([item?.id,v?.id]),currentPage=pageKey===versionKey?page:1
  const key=JSON.stringify([item?.id,v?.id,diff?base?.id:null,currentPage,diff,retry])
  const selected=content?.key===key?content:null
  const FileIcon=fileIcon(item?.format),Panel=overlay?'dialog':'aside'
  const signature=useRef(''),actionContext=useRef(key);actionContext.current=key
  function accept(result){
    if(!Array.isArray(result?.items))throw Error(result?.error||'无法读取成果列表。')
    const next={items:result.items,truncated:!!result.truncated},sig=JSON.stringify(next)
    if(sig!==signature.current){signature.current=sig;update(next)}
    listFailed('')
  }
  useEffect(()=>{
    let running=true,timer
    live.current=true
    const poll=async()=>{
      const ticket=++generation.current
      try{const r=await broker.list(sessionId);if(running&&ticket===generation.current)accept(r)}
      catch(e){if(running&&ticket===generation.current){signature.current='';update(null);listFailed(plain(e.message,240)||'无法读取成果列表。')}}
      finally{if(running)timer=setTimeout(poll,1600)}
    }
    poll()
    return()=>{running=false;live.current=false;generation.current++;clearTimeout(timer)}
  },[sessionId,broker,canPick])
  useLayoutEffect(()=>{
    const el=host.current
    if(overlay&&!el.open)el.showModal()
    return()=>{if(overlay&&el.open)el.close()}
  },[overlay])
  useEffect(()=>{
    receive(null)
    if(!item||!v)return
    let active=true
    ;(async()=>{
      const r=diff?await broker.compare(sessionId,item.id,base.id,v.id):await broker.preview(sessionId,item.id,v.id,currentPage)
      if(!active)return
      if(r?.error||!(diff?Array.isArray(r?.lines):r?.preview?.kind))throw Error(r?.error||'当前版本无法预览。')
      if(!diff&&r.preview.kind==='pdf'&&Number.isSafeInteger(r.preview.pageCount)&&r.preview.pageCount>0)setPdfMeta({versionKey,pages:r.preview.pageCount})
      receive({key,data:diff?r:r.preview})
    })().catch(e=>{if(active)receive({key,error:plain(e.message,320)||'当前版本无法预览。'})})
    return()=>{active=false}
  },[key,sessionId,broker])
  function chooseFile(id){choose(id);pinVersion('');pinBase('');setCompare(false);setPage(1);setPageKey('');tell('')}
  async function pick(){
    if(action.current||!canPick)return
    action.current=true;setPending('pick');tell('')
    const old=new Map(items.map(x=>[x.id,x.latestVersionId]))
    try{
      const r=await broker.pick(sessionId)
      if(!live.current||r?.cancelled)return
      if(r?.error)throw Error(r.error)
      generation.current++;accept(r)
      const id=r.selectedId||r.items.find(x=>!old.has(x.id)||old.get(x.id)!==x.latestVersionId)?.id
      if(id)chooseFile(id)
    }catch(e){if(live.current)tell(plain(e.message,300)||'未能添加文件。')}
    finally{action.current=false;if(live.current)setPending('')}
  }
  async function perform(name){
    if(!item||!v||action.current)return
    const owner=key
    action.current=true;setPending(name);tell('')
    try{
      const r=await broker[name](sessionId,item.id,v.id)
      if(!live.current||owner!==actionContext.current||r?.cancelled)return
      if(r?.error||!r?.ok)throw Error(r?.error||'操作未完成。')
      tell(name==='export'?'已导出所选版本。':'已在只读窗口打开。')
    }catch(e){if(live.current&&owner===actionContext.current)tell(plain(e.message,300)||'操作未完成。')}
    finally{action.current=false;if(live.current)setPending('')}
  }
  function versionSelect(id){choose(item.id);pinVersion(id===latest?.id?'':id);pinBase('');tell('')}
  const variant=selected?.data?.kind
  return <Panel ref={host} id="artifact-dock" className={'af-dock'+(overlay?' af-overlay':'')} aria-labelledby="artifact-heading" onKeyDown={e=>{if(!overlay&&e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();close()}}} onCancel={overlay?e=>{e.preventDefault();close()}:undefined}>
    <header className="af-header"><button id="artifact-close" className="af-icon" aria-label="收起成果面板" title="收起成果面板" onClick={close}><PanelRightClose/></button><h2 id="artifact-heading">成果</h2>{items.length>0&&<span className="af-count">{items.length}</span>}
      <button id="artifact-pick" aria-label="从项目添加文件" title={canPick?'从项目添加文件':'请先选择工作区'} disabled={!canPick||!!pending} onClick={pick}><FilePlus2/><span>添加</span></button></header>
    {item&&v?<><div className="af-controls"><div className="af-file-select"><FileIcon/><select id="artifact-file" aria-label="选择成果文件" value={item.id} onChange={e=>chooseFile(e.target.value)} title={item.path}>{items.map(x=><option key={x.id} value={x.id}>{x.path||x.name}{x.source==='picked'?' · 手动添加':''}</option>)}</select><ChevronDown/></div>
      <div className="af-version-bar"><div className="af-tabs" aria-label="查看方式"><button type="button" id="artifact-preview-tab" aria-pressed={!diff} onClick={()=>setCompare(false)}>预览</button><button type="button" id="artifact-compare" aria-pressed={diff} title={base?'比较两个版本':'需要至少两个版本'} disabled={!base} onClick={()=>{choose(item.id);setCompare(!diff)}}><GitCompareArrows/>对比</button></div>
      <div className="af-versions">{diff&&<><select id="artifact-base" aria-label="基准版本" value={base.id} onChange={e=>pinBase(e.target.value)}>{other.map(x=><option key={x.id} value={x.id}>{versionName(x)}</option>)}</select><span aria-hidden="true">→</span></>}
      <select id="artifact-version" aria-label={diff?'对比版本':'预览版本'} value={v.id} onChange={e=>versionSelect(e.target.value)}>{versions.map(x=><option key={x.id} value={x.id}>{x.state==='workspace'?'工作区当前文件':versionName(x)+(x.id===latest?.id?' · 最新':'')}</option>)}</select></div></div></div>
      <div className="af-body" key={versionKey+(diff?':diff':'')} tabIndex="0" aria-label={diff?'版本差异内容':'文件预览内容'}>
      {!diff&&pdfMeta?.versionKey===versionKey&&<PdfPages page={currentPage} pages={pdfMeta.pages} onPage={n=>{choose(item.id);setPageKey(versionKey);setPage(n)}}/>}
      {!selected?<Notice busy>正在读取{diff?'差异':'预览'}…</Notice>:selected.error?<><Notice error>{selected.error}</Notice><button className="af-retry" onClick={()=>setRetry(n=>n+1)}>重试</button></>:diff?<><VersionDiff result={selected.data}/>{/^(png|jpe?g|webp)$/i.test(item.format)&&<VisualPair key={key} sessionId={sessionId} item={item} from={base.id} to={v.id}/>}</>:<PreviewContent value={selected.data} file={item} page={currentPage}/>}</div>
      <footer className="af-footer"><span className="af-info" title={item.path}>{variant==='code'?<Code2/>:<FileText/>}{[variant==='html'?'静态网页':variant==='document'?'文档文字':plain(item.format,12).toUpperCase(),sizes(v.size)].filter(Boolean).join(' · ')}</span>
        {item.source==='studio'&&v.reference&&onEditImage&&<button id="artifact-edit-image" disabled={!!pending||!canEditStudio} onClick={()=>onEditImage(v.reference)}>继续编辑</button>}
        <button id="artifact-open" disabled={!!pending} onClick={()=>perform('open')} title="在只读窗口打开所选版本"><ExternalLink/>打开</button><button id="artifact-export" disabled={!!pending} onClick={()=>perform('export')} title="导出所选版本"><Download/>导出</button></footer></>
      :listError?<Notice error>{listError}</Notice>:catalog?<div id="artifact-empty" className="af-empty"><Layers/><h3>还没有成果</h3><p>{canPick?'此对话写入的文件会出现在这里，也可以从项目添加。':'在会话中生成的图片会出现在这里。'}</p></div>:<Notice busy>正在读取成果…</Notice>}
    {catalog?.truncated&&<Notice>仅列出最近的部分成果。</Notice>}{notice&&<Notice>{notice}</Notice>}
  </Panel>
}
