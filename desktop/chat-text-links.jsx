import React,{memo} from 'react'
import {webLink} from './web-link-policy.mjs'
import {WebLinkButton} from './web-link-button.jsx'

// Only link plain, absolute URLs. Do not reinterpret user prose as Markdown.
export const ChatTextLinks=memo(function ChatTextLinks({text,open,allowed,mode}){
  if(!open||typeof text!=='string'||!text.includes('://'))return text
  const children=[];let start=0
  for(const match of text.matchAll(/https?:\/\/[^\s<>"，。！？、；【】]+/gi)){
    if(match[0].length>2048)continue
    let raw=match[0].replace(/[.,;:!?]+$/,'')
    const closeCount=raw.match(/\)+$/)?.[0].length||0
    if(closeCount){const extra=(raw.match(/\)/g)||[]).length-(raw.match(/\(/g)||[]).length;if(extra>0)raw=raw.slice(0,-Math.min(closeCount,extra))}
    const url=webLink(raw)
    if(!url)continue
    children.push(text.slice(start,match.index),<WebLinkButton key={match.index} className="message-browser-link" url={url} allowed={allowed} mode={mode} open={open}>{raw}</WebLinkButton>)
    start=match.index+raw.length
  }
  return children.length?<>{children}{text.slice(start)}</>:text
})
