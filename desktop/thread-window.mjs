import {useLayoutEffect,useRef,useState} from 'react'

const page=40
const rowSelector=i=>'[data-message-index="'+i+'"]'

// Keep the live tail mounted. A distant reference opens a separate reading
// window, not every Markdown row between the reference and the last answer.
export function useThreadWindow(id,total){
  const feed=useRef(null),follow=useRef(true),pending=useRef(null),gap=useRef(null)
  const tail=total>100?total-page:0
  const [range,setRange]=useState({id,tail,start:tail,end:tail})
  const first=range.id===id?Math.min(range.start,tail):tail
  const end=range.id===id?Math.min(tail,first+2*page,Math.max(first,range.end===range.tail?tail:range.end)):tail
  const indices=[]
  for(let i=first;i<end;i++)indices.push(i)
  if(end<tail)indices.push(null)
  for(let i=tail;i<total;i++)indices.push(i)

  function move(start,stop,anchorIndex,selector,focus=true){
    const el=feed.current
    if(!el||pending.current)return
    const anchor=anchorIndex!=null&&el.querySelector(rowSelector(anchorIndex))
    pending.current={id,el,anchor,focus,top:anchor?anchor.getBoundingClientRect().top:0,selector}
    follow.current=false
    setRange({id,tail,start,end:stop})
  }
  function earlier(){
    if(first)move(Math.max(0,first-page),Math.min(end,first+page),first)
  }
  function reveal(target,takeFocus=true){
    follow.current=false
    target.scrollIntoView({block:'center'})
    if(!takeFocus)return
    const focus=target.matches('[data-bg-task]')?target.querySelector('button'):target
    focus?.focus({preventScroll:true})
  }
  function jumpReply(index,selector=rowSelector(index)){
    if(!Number.isSafeInteger(index)||index<0||index>=total)return
    const target=feed.current?.querySelector(selector)
    if(target)return reveal(target)
    if(index>=tail||index>=first&&index<end)return
    const start=Math.max(0,index-page/2)
    move(start,Math.min(tail,start+page),null,selector)
  }
  useLayoutEffect(()=>{
    const jump=pending.current
    pending.current=null
    if(range.id!==id||range.tail!==tail||range.start!==first||range.end!==end){
      setRange({id,tail,start:first,end})
    }
    if(!jump||jump.id!==id||jump.el!==feed.current)return
    const target=jump.selector&&jump.el.querySelector(jump.selector)
    if(target)reveal(target,jump.focus)
    else if(jump.anchor?.isConnected)jump.el.scrollTop+=jump.anchor.getBoundingClientRect().top-jump.top
  },[id,range,first,end,tail])

  // A host update can commit before the next native scroll event or pointer
  // release. Stop following as soon as the reader starts a real interaction;
  // otherwise a small wheel step is lost and a clicked row can move away.
  function wheelHistory(e){
    if(!e.ctrlKey&&e.deltaY<0&&e.currentTarget.scrollHeight>e.currentTarget.clientHeight+1)follow.current=false
  }
  function pointerHistory(e){
    if(e.button===0&&e.target?.closest?.('[data-message-index]'))follow.current=false
  }
  function scrollHistory(e){
    const el=e.currentTarget
    if(pending.current)return
    const bottom=el.scrollHeight-el.scrollTop-el.clientHeight
    // Only the actual tail resumes following, allowing fractional-DPI rounding.
    follow.current=bottom<=2
    if(follow.current){
      if(first!==tail)setRange({id,tail,start:tail,end:tail})
      return
    }
    if(first&&el.scrollTop<120)return earlier()
    if(!gap.current)return
    const {top,bottom:edge}=gap.current.getBoundingClientRect()
    const viewport=el.getBoundingClientRect()
    if(top>viewport.bottom+400||edge<viewport.top-400)return
    // A scrollbar drag may skip the entire current page. Its estimated
    // height is only for navigation. Normal paging uses real DOM anchors.
    if(top<viewport.top-100&&edge>viewport.bottom+100){
      const index=end+Math.floor((tail-end)*(viewport.top-top)/(edge-top))
      const start=Math.max(0,index-page/2)
      move(start,Math.min(tail,start+page),null,rowSelector(index),false)
    }else if(top>=viewport.top-100){
      move(Math.max(first,end-page),Math.min(tail,end+page),end-1)
    }else{
      move(Math.max(0,tail-page),tail,tail)
    }
  }
  return {feed,follow,indices,first,earlier,scrollHistory,wheelHistory,pointerHistory,jumpReply,gap,space:Math.min(8000000,(tail-end)*200)}
}
