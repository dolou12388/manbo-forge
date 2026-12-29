import React,{useState,useRef} from 'react'
import {ListFilter,ChevronRight,BookOpen,MessagesSquare,TriangleAlert,Copy,Check,RotateCcw} from 'lucide-react'
import {modes,errorTitle} from './transcript.mjs'

export function ViewMenu({mode,onChange}){
  return <label className="operation-mode workspace-link" title={'对话视图：'+modes[mode]}><ListFilter aria-hidden="true"/><span>{modes[mode]}</span><select aria-label="对话视图" value={mode} onChange={e=>onChange(e.target.value)}>
    {Object.entries(modes).map(([value,name])=><option key={value} value={value}>{name}</option>)}
  </select></label>
}
export function PublicNote({note,turnKey,mode,view,setView}){
  const key=turnKey+':note:'+note.start,open=view[key]??(mode!=='normal')
  return <details className="public-step" open={open}><summary onClick={e=>{e.preventDefault();setView(key,!open)}}><ChevronRight/><MessagesSquare/>思考摘要</summary>
    {open&&<p>{note.text}</p>}</details>
}
export function ToolBundle({group,turnKey,mode,view,setView,renderRow}){
  const first=group.rows[0],key=turnKey+':bundle:'+first.i
  // Keep the row someone is inspecting mounted when the adjacent call lands.
  const forced=group.rows.some(r=>!!view[r.detailKey]),open=view[key]??forced
  return <div className="tool-bundle"><button type="button" aria-expanded={open} title={group.family+' · '+group.rows.length+' 项'} onClick={()=>setView(key,!open)}><ChevronRight className={open?'expanded':''}/><BookOpen/>{group.family}<span>× {group.rows.length}</span></button>
    {open&&<div className="bundle-list">{group.rows.map(r=>renderRow(r,false,true))}</div>}</div>
}
export function OutputBlock({text,live=false,title}){
  const pre=useRef(null),[copied,setCopied]=useState(false)
  async function copy(){
    try{await navigator.clipboard.writeText(String(text));setCopied(true)}
    catch{const el=pre.current;if(!el)return;const s=getSelection(),range=document.createRange();range.selectNodeContents(el);s.removeAllRanges();s.addRange(range);try{if(document.execCommand('copy'))setCopied(true)}catch{}}
  }
  return <><div className="output-head"><small>{title}</small>{!!text&&!live&&<button type="button" aria-label={copied?'已复制':'复制'+title} title={copied?'已复制':'复制'+title} onClick={copy}>{copied?<Check/>:<Copy/>}</button>}</div><pre ref={pre} className={live?'terminal-live-output':undefined}>{text||(live?'正在等待输出…':'')}</pre></>
}
export function TurnError({m,saved}){
  const title=errorTitle(m),text=String(m.error||''),[head,...rest]=text.split('\n'),long=text.length>180||rest.length>0
  const clean=head.replace(/^对话模型请求超时或中断[；：。]?/,'').replace(/^对话模型网络请求失败[；：。]?/,'').replace(/^ManboAPI HTTP \d{3}[；：。]?/,'').trim()
  const meaningful=clean!==title&&clean!==''&&(long?clean.slice(0,155):clean),hasDetail=long
  return <aside className="turn-fault message-error" aria-label={title}><TriangleAlert aria-hidden="true"/><div><strong>{title}</strong>{saved&&<small>图片已保存</small>}
    {meaningful&&<p>{meaningful}{long&&head.length>155?'…':''}</p>}
    {hasDetail&&<details><summary>错误详情</summary><OutputBlock title="详细信息" text={text}/></details>}</div></aside>
}
export function RetryHistory({count}){
  return Number.isSafeInteger(count)&&count>0?<span className="retry-history" title="请求超时后实际发起的重试"><RotateCcw/>{count} 次重试</span>:null
}
