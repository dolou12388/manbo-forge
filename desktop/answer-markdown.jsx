import React,{createContext,memo,useContext} from 'react'
import {DeliveryContext} from './delivery-ui.jsx'
import {webLink} from './web-link-policy.mjs'
import {WebLinkButton} from './web-link-button.jsx'
import Markdown,{defaultUrlTransform} from 'react-markdown'
import gfm from 'remark-gfm'
import {sourceCitations,citationCaution,webDepthLabel} from './research-citations.mjs'

// Each mounted answer owns its parsed tree. No transcript-wide or cross-session cache.
// Keep live authority and source labels out of the cached parse; interactive children
// subscribe to their turn's *current* context, even when the text is unchanged.
const Actions=createContext(null)
const plugins=[gfm]
// A local destination can only select an existing receipt. No URL is passed
// to the shell or IPC. Keep ambiguous historical versions on separate cards.
function localDestination(href){
  if(typeof href!=='string'||href.length>24576||!/^(?:file:\/\/\/[a-z]:\/|\/?[a-z]:)/i.test(href)||/[?#]/.test(href))return
  let path
  try{path=decodeURIComponent(href)}catch{return}
  path=path.replace(/^file:\/\/\//i,'').replace(/^\/(?=[a-z]:\/)/i,'').replaceAll('/','\\')
  if(!/^[a-z]:\\/i.test(path)||/[\p{Cc}\p{Cf}]/u.test(path)||path.slice(3).split('\\').some(x=>!x||x==='.'||x==='..'))return
  return path
}
function transform(url,key,node){
  if(key==='href'&&node.tagName==='a'&&localDestination(url))return url
  return defaultUrlTransform(url)
}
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
    const {onBrowserLink,browserLinkAllowed,browserOpenMode}=useContext(Actions)
    const delivery=useContext(DeliveryContext),target=localDestination(href)
    if(target&&delivery){
      const matches=delivery.items.filter(row=>row.path===target)
      if(matches.length===1){
        const item=matches[0]
        return <button type="button" className="message-delivery-link" {...delivery.controls(item)}>
          {children}{children!==item.name&&<small> · {item.name}</small>}{item.state&&<small> · 历史路径</small>}
        </button>
      }
    }
    const url=webLink(href)
    return url&&onBrowserLink?<WebLinkButton className="message-browser-link" url={url} mode={browserOpenMode} allowed={browserLinkAllowed} open={onBrowserLink}>{children}</WebLinkButton>:url?<span>{children}</span>:<span className="message-link-unverified" title="此链接没有可验证的打开目标；本地文件请使用已核验的交付文件卡片">{children}<small className="citation-note"> · 链接不可用</small></span>
  }
}
const MarkdownBody=memo(function MarkdownBody({text,ids}){
  // turnSources validates S1–S12 and binds the registry to the session and turn.
  // Only those IDs affect tokenization; title and URL edits remain live above.
  const registry=ids?ids.split(',').map(token=>token.includes('-')?{id:token.split('-')[0],citeAs:token}:{id:token}):[]
  return <Markdown urlTransform={transform} remarkPlugins={plugins} rehypePlugins={[[sourceCitations,registry]]} components={components}>{text}</Markdown>
})
export function AnswerMarkdown({text,sources,showCitation,onBrowserLink,browserLinkAllowed,browserOpenMode}){
  return <Actions.Provider value={{sources,showCitation,onBrowserLink,browserLinkAllowed,browserOpenMode}}>
    <MarkdownBody text={text} ids={sources.map(s=>s.citeAs||s.id).join(',')}/>
  </Actions.Provider>
}