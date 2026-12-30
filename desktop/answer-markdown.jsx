import React,{createContext,memo,useContext} from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {sourceCitations,citationCaution,webDepthLabel} from './research-citations.mjs'

// Each mounted answer owns its parsed tree. No transcript-wide or cross-session cache.
// Keep live authority and source labels out of the cached parse; interactive children
// subscribe to their turn's *current* context, even when the text is unchanged.
const Actions=createContext(null)
const plugins=[gfm]
const components={
  img:()=>null,
  span:function Citation({node,children}){
    const {sources,showCitation}=useContext(Actions)
    const id=node?.properties?.['data-source-citation'],source=sources.find(s=>s.id===id)
    if(node?.properties?.['data-source-unbound'])return <span className="citation-unbound" title="编号与本轮登记的来源不匹配，无法定位">{children} 未匹配</span>
    if(!source)return <span>{children}</span>
    const caution=citationCaution(source,node.properties['data-source-claim'])
    const depth=source.kind==='web'?webDepthLabel(source):''
    const label='查看本轮来源 '+id+'：'+source.title+(depth?' · '+depth:'')+(caution?' · '+caution:'')
    return <><button type="button" className={'source-citation'+(caution?' citation-review':'')} aria-label={label} title={label} onClick={()=>showCitation(id)}>{children}{depth?' '+depth:''}</button>{caution&&(source.excerpt||!caution.startsWith('仅有检索标题'))&&<span className="citation-note"> {caution}</span>}</>
  },
  a:function BrowserLink({href,children}){
    const {onBrowserLink,browserLinkAllowed}=useContext(Actions)
    let url=null;try{const parsed=new URL(href);if(['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)url=parsed.href}catch{}
    return url&&onBrowserLink?<button type="button" className="message-browser-link" title={browserLinkAllowed?'在内置浏览器中打开 '+url:'浏览器不可用或当前任务正在控制浏览器'} disabled={!browserLinkAllowed} onClick={()=>onBrowserLink(url)}>{children}</button>:url?<span>{children}</span>:<span className="message-link-unverified" title="此链接没有可验证的打开目标；本地文件请使用已核验的交付文件卡片">{children}<small className="citation-note"> · 链接不可用</small></span>
  }
}
const MarkdownBody=memo(function MarkdownBody({text,ids}){
  // turnSources validates S1–S12 and binds the registry to the session and turn.
  // Only those IDs affect tokenization; title and URL edits remain live above.
  const registry=ids?ids.split(',').map(token=>token.includes('-')?{id:token.split('-')[0],citeAs:token}:{id:token}):[]
  return <Markdown remarkPlugins={plugins} rehypePlugins={[[sourceCitations,registry]]} components={components}>{text}</Markdown>
})
export function AnswerMarkdown({text,sources,showCitation,onBrowserLink,browserLinkAllowed}){
  return <Actions.Provider value={{sources,showCitation,onBrowserLink,browserLinkAllowed}}>
    <MarkdownBody text={text} ids={sources.map(s=>s.citeAs||s.id).join(',')}/>
  </Actions.Provider>
}