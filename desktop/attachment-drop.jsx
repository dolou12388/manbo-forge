import {useEffect,useRef,useState} from 'react'
import {carriesFiles,acceptsFileDrop} from './attachment-drop.mjs'
import {transferFiles} from './image-input.mjs'

// One intake listener on the actual conversation surface (including its
// feed, blank area and composer). The window guard only prevents file-driven
// navigation; it cannot add attachments anywhere.
export function useAttachmentDrop({sessionId,enabled,onFiles}){
  const depth=useRef(0),[overSession,show]=useState(null)
  const clear=()=>{depth.current=0;show(null)}
  useEffect(()=>{
    const prevent=e=>{if(carriesFiles(e.dataTransfer)){e.preventDefault();e.dataTransfer.dropEffect='none'}}
    const finish=e=>{if(carriesFiles(e.dataTransfer)){e.preventDefault();clear()}}
    const cancel=e=>{if(e.key==='Escape')clear()}
    window.addEventListener('dragover',prevent,true)
    window.addEventListener('drop',finish,true)
    window.addEventListener('dragend',clear)
    window.addEventListener('blur',clear)
    window.addEventListener('keydown',cancel)
    return()=>{
      window.removeEventListener('dragover',prevent,true)
      window.removeEventListener('drop',finish,true)
      window.removeEventListener('dragend',clear)
      window.removeEventListener('blur',clear)
      window.removeEventListener('keydown',cancel)
    }
  },[])
  useEffect(()=>clear(),[sessionId,enabled])
  const admit=e=>acceptsFileDrop(e,sessionId,enabled)
  function enter(e){
    if(!carriesFiles(e.dataTransfer))return
    e.preventDefault()
    if(!admit(e)){clear();return}
    depth.current++;show(sessionId)
  }
  function over(e){
    if(!carriesFiles(e.dataTransfer))return
    e.preventDefault()
    if(!admit(e)){clear();e.dataTransfer.dropEffect='none';return}
    e.dataTransfer.dropEffect='copy';show(sessionId)
  }
  function leave(e){
    if(!carriesFiles(e.dataTransfer))return
    e.preventDefault()
    depth.current=Math.max(0,depth.current-1)
    if((e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))||(!e.relatedTarget&&depth.current===0))clear()
  }
  function drop(e){
    if(!carriesFiles(e.dataTransfer))return
    e.preventDefault();e.stopPropagation();clear()
    if(!admit(e))return
    const files=transferFiles(e.dataTransfer)
    if(files.length)void onFiles(files)
  }
  return {over:enabled&&overSession===sessionId&&!!sessionId,props:{onDragEnter:enter,onDragOver:over,onDragLeave:leave,onDrop:drop}}
}
