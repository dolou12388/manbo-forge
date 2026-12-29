import React from 'react'
import {linkedDoi,webDepthLabel} from './research-citations.mjs'
import {ChevronRight,ArrowUpRight,CornerDownLeft} from 'lucide-react'

const types={repository:'仓库数据',readme:'README 自述',candidate:'候选仓库',web:'搜索摘要'}
const repoName=/^[a-z\d](?:[a-z\d-]{0,38})\/(?!\.{1,2}$)[a-z\d._-]{1,100}$/i
const idPattern=/^S(?:[1-9]|1[0-2])$/
export function turnSources(message,sessionId){
  if(message?.role!=='assistant'||!sessionId||!message.turnId||!Array.isArray(message.sources))return []
  const ids=new Set()
  return message.sources.slice(0,12).filter(source=>{
    if(!source||source.sessionId!==sessionId||source.turnId!==message.turnId||
      !Object.hasOwn(types,source.kind)||!idPattern.test(source.id)||ids.has(source.id)||
      typeof source.title!=='string'||!source.title.trim())return false
    if(source.citeAs!==undefined&&(source.kind!=='web'||typeof source.citeAs!=='string'||!/^S(?:[1-9]|1[0-2])-[0-9a-f]{10}$/.test(source.citeAs)||!source.citeAs.startsWith(source.id+'-')))return false
    ids.add(source.id);return true
  })
}
function publicLink(raw){
  if(typeof raw!=='string'||!raw||raw.length>2048)return null
  try{const u=new URL(raw);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null}catch{return null}
}
function formatDate(raw,withTime=false){
  if(typeof raw!=='string')return null
  const d=new Date(raw)
  if(!Number.isFinite(d.getTime()))return null
  return new Intl.DateTimeFormat('zh-CN',withTime?{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}:{year:'numeric',month:'2-digit',day:'2-digit'}).format(d)
}
function RepositoryData({repo}){
  if(!repo)return null
  const rows=[['星标',Number.isSafeInteger(repo.stars)&&repo.stars>=0?repo.stars.toLocaleString('zh-CN'):null],
    ['语言',repo.language],['许可证',repo.license],['最近推送',formatDate(repo.pushed)],['创建',formatDate(repo.created)]]
  return <dl className="source-metrics">{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'未核实'}</dd></div>)}{repo.archived===true&&<div><dt>状态</dt><dd>已归档</dd></div>}</dl>
}
export function SourceList({sources,overflow,onBrowserLink,linkAllowed,onCandidate,draftLength,detailsRef}){
  if(!sources.length)return null
  return <details className="research-sources" ref={detailsRef}>
    <summary><ChevronRight aria-hidden="true"/><span>来源 · {sources.length}</span>{overflow&&<small>另有结果未列出</small>}</summary>
    <p className="source-disclaimer">来源记录可核对，不代表所有结论已通过事实核验。</p>
    <ol className="source-list">{sources.map(source=>{
      const {repo}=source, url=publicLink(source.url),date=formatDate(source.checkedAt,true)
      const doi=linkedDoi(source)
      const candidate=source.kind==='candidate'&&repoName.test(repo?.fullName||'')&&onCandidate
      const tooLong=candidate&&draftLength>0&&draftLength+1+repo.fullName.length>24000
      return <li key={source.id} className="source-card" data-source={source.id} tabIndex={-1}>
        <span className="source-index">{source.id}</span>
        <div className="source-content"><div className="source-heading">
          {url&&onBrowserLink?<button type="button" className="source-open" title={source.title+' · '+(linkAllowed?'在内置浏览器打开':'浏览器不可用或正在等待审批')} disabled={!linkAllowed} onClick={()=>onBrowserLink(url)}><strong>{source.title}</strong><ArrowUpRight aria-hidden="true"/></button>:<strong className="source-title" title={source.title}>{source.title}</strong>}
        </div>
        <div className="source-origin"><span>{source.kind==='web'?(source.paper?webDepthLabel(source)+' · 未读取全文':source.excerpt?'搜索摘要 · 未读取全文':'仅有检索标题'):types[source.kind]}</span>{source.site&&<span>{source.site}</span>}{date?<time dateTime={source.checkedAt} title={source.checkedAt}>获取于 {date}</time>:<span>获取时间未核实</span>}</div>
        {source.titleChanged&&<p className="source-note">同一链接的检索标题有变化，已保留首次记录，请核对版本。</p>}
        {source.paper&&<p className="source-note">{source.paper.match==='candidate'?'候选题录 · ':''}{source.paper.authors.join('、')}{source.paper.authorsLimited?' 等':''}{source.paper.year?' · '+source.paper.year:''}{source.paper.doi?' · DOI '+source.paper.doi:''}</p>}
        {doi&&!source.paper&&<p className="source-note">链接中的 DOI {doi} · 题名与版本未核实</p>}
        {source.excerpt&&<p className="source-excerpt">{source.excerpt}</p>}
        {['repository','candidate'].includes(source.kind)&&<RepositoryData repo={repo}/>}
        {source.readmeUnavailable&&<p className="source-note">README 正文未获取{source.readmeNote?'（'+source.readmeNote+'）':''}，仅可核对仓库数据。</p>}
        {source.incomplete&&<p className="source-note">候选结果不完整。</p>}
        {candidate&&<button type="button" className="source-candidate" disabled={tooLong} title={tooLong?'草稿已接近长度上限':draftLength?'保留现有草稿，在末尾追加仓库全名，不发送':'将 /github '+repo.fullName+' 填入输入框，不发送'} onClick={()=>onCandidate(repo.fullName)}><CornerDownLeft aria-hidden="true"/>{draftLength?'追加仓库名到草稿':'填入查询草稿'}</button>}
        </div>
      </li>
    })}</ol>
    {overflow&&<p className="source-overflow">本轮仅保留前 12 个不重复来源。</p>}
  </details>
}