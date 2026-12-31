import {Grid} from './artifact-office.jsx'
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {configTree,configFormats} from './artifact-config.mjs'

const components={img:({alt})=><span>{alt||'图片'}</span>,a:({children})=><span>{children}</span>,input:({checked})=><span>{checked?'☑':'☐'}</span>}
const markdownPlugins=[gfm]
const keywords=new Set(('as async await break case catch class const continue def default do else enum export extends false finally for from func function if import in interface let new null of package private public return static switch this throw true try typeof undefined var void while yield None True False fn pub struct impl use int double float bool char string long select where insert into update delete join group by order and or not').split(' '))
function highlight(line,format,budget){
  if(!budget.left||line.length>4096)return line
  const hash=['yaml','yml','toml','py','sh','ps1','rb','ini','conf'].includes(format)
  const matcher=/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\/\/.*|\/\*.*?\*\/|#.*|--.*|\b\d+(?:\.\d+)?\b|[a-zA-Z_$][\w$]*/g
  const parts=[]
  let start=0
  for(const m of line.matchAll(matcher)){
    const word=m[0],c=word[0]
    const kind=c==='/'||c==='#'&&hash||c==='-'&&format==='sql'?'comment':
      c==='"'||c==="'"||c==='`'?'string':/\d/.test(c)?'number':keywords.has(format==='sql'?word.toLowerCase():word)?'keyword':null
    if(!kind)continue
    if(m.index>start)parts.push(line.slice(start,m.index))
    parts.push(<span className={'af-token-'+kind} key={m.index}>{word}</span>)
    start=m.index+word.length
    if(!--budget.left)break
  }
  parts.push(line.slice(start))
  return parts
}
function Source({slice,wrap}){
  const {text,firstLine,match,length}=slice,budget={left:1800}
  let start=0
  return <pre className={'af-source af-code'+(wrap?' af-text':'')}><code style={{counterReset:'artifact-line '+(firstLine-1)}}>
    {!text?'（空文件）':text.split(/(\r\n?|\n)/).map((line,i)=>{
      const at=start;start+=line.length
      if(i%2)return line
      if(at===text.length)return null
      const pos=match-at
      return <span key={i} className="af-code-line" data-line={firstLine+i/2}>{pos>=0&&pos<line.length?
        <>{line.slice(0,pos)}<mark>{line.slice(pos,pos+length)}</mark>{line.slice(pos+length)}</>:
        slice.kind==='code'?highlight(line,slice.format,budget):line}</span>
    })}
  </code></pre>
}
function Branch({node,depth=0}){
  if(!node.children)return <div className="af-leaf"><b>{node.label}</b> <code>{node.value}</code></div>
  return <details open={depth<2}><summary>{node.label} <small>{node.children.length}</small></summary>
    {node.children.map((child,i)=><Branch key={i} node={child} depth={depth+1}/>)}</details>
}
class MarkdownBoundary extends React.Component{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    return this.state.failed?<><div className="af-notice">排版失败，已显示原文。</div>
      <Source slice={this.props.slice} wrap/></>:this.props.children
  }
}
export function TextPreview({initial,sessionId,id,versionId}){
  const [slice,setSlice]=useState(initial),[query,setQuery]=useState(''),[error,setError]=useState('')
  const [wrap,setWrap]=useState(initial.kind==='text'),[pending,setPending]=useState(false)
  const rich=initial.pages===1&&['md','markdown'].includes(initial.format)
  const config=initial.pages===1&&configFormats.has(initial.format)
  const grid=initial.grid?.rows.length?initial.grid:null
  const [mode,setMode]=useState(grid?'grid':rich?'markdown':'raw')
  const tree=useMemo(()=>config&&mode==='tree'?configTree(initial.format,initial.text):null,[config,mode,initial])
  const host=useRef(null),ticket=useRef(0)
  useEffect(()=>()=>{ticket.current++},[])
  useLayoutEffect(()=>{
    const box=host.current?.querySelector('.af-text-content')
    if(!box)return
    box.scrollTop=0;box.scrollLeft=0
    box.querySelector('mark')?.scrollIntoView({block:'center',inline:'center'})
  },[slice,mode])
  async function request(page,q,hit=1){
    const n=++ticket.current
    setPending(true);setError('')
    try{
      const r=await window.manbo.artifacts.text(sessionId,id,versionId,page,q,hit)
      if(n!==ticket.current)return
      if(!r?.preview)throw Error(r?.error||'无法读取该分段')
      setSlice(r.preview)
    }catch(e){if(n===ticket.current)setError(e.message)}
    finally{if(n===ticket.current)setPending(false)}
  }
  useEffect(()=>{
    if(!query)return
    const t=setTimeout(()=>request(1,query),220)
    return()=>clearTimeout(t)
  },[query])
  function changeQuery(q){
    ticket.current++;setQuery(q);setPending(!!q);setMode('raw');setError('')
    if(!q)setSlice(initial)
  }
  function move(dir){
    const n=slice.total
    if(query&&n)request(1,query,((slice.hit-1+dir+n)%n)+1)
  }
  function show(next){changeQuery('');setMode(next)}
  return <div ref={host} id="artifact-preview" className="af-reader" data-artifact-kind={slice.kind}>
    <div className="af-text-tools">
      {rich&&<button aria-pressed={mode==='markdown'} onClick={()=>show('markdown')}>排版</button>}
      {config&&<button id="artifact-tree" aria-pressed={mode==='tree'} onClick={()=>show('tree')}>结构</button>}
      {grid&&<button id="artifact-grid" aria-pressed={mode==='grid'} onClick={()=>show('grid')}>表格</button>}
      {(rich||config||grid)&&<button id="artifact-raw" aria-pressed={mode==='raw'} onClick={()=>show('raw')}>原文</button>}
      <input id="artifact-search" aria-label="查找原文" placeholder="查找原文" type="search" maxLength={160} value={query}
        onChange={e=>changeQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!pending&&!e.nativeEvent.isComposing)move(e.shiftKey?-1:1)}}/>
      {query&&!error&&<><small role="status">{pending?'查找中':slice.total?slice.hit+' / '+slice.total:'无匹配'}</small>
        <button disabled={pending||!slice.total} aria-label="上一处" onClick={()=>move(-1)}>↑</button>
        <button disabled={pending||!slice.total} aria-label="下一处" onClick={()=>move(1)}>↓</button></>}
      {mode==='raw'&&<button aria-pressed={wrap} onClick={()=>setWrap(x=>!x)}>换行</button>}
    </div>
    {mode==='raw'&&slice.pages>1&&<div className="af-segments"><button disabled={pending||slice.page===1} onClick={()=>{setQuery('');request(slice.page-1,'')}}>上一段</button>
      <span>原文第 {slice.page} / {slice.pages} 段 · 从第 {slice.firstLine} 行开始</span>
      <button disabled={pending||slice.page===slice.pages} onClick={()=>{setQuery('');request(slice.page+1,'')}}>下一段</button></div>}
    <div className="af-text-content" tabIndex="0" aria-busy={pending}>
      {error?<div className="af-notice" role="alert">{error}</div>:mode==='grid'?<Grid grid={grid}/>:mode==='markdown'?
        <MarkdownBoundary slice={initial}><article className="af-paper af-markdown"><Markdown skipHtml remarkPlugins={markdownPlugins} components={components}>{initial.text}</Markdown></article></MarkdownBoundary>:
        tree?<div className="af-tree"><Branch node={tree}/></div>:
        <>{'grid' in initial&&!grid&&<div className="af-notice">无法生成表格，已显示原文。</div>}{mode==='tree'&&<div className="af-notice">文件格式无效或超出结构预览范围，已显示原文。</div>}<Source slice={slice} wrap={wrap}/></>}
    </div>
  </div>
}
