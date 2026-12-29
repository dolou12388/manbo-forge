import React,{useLayoutEffect,useRef} from 'react'

// These sidebar menus are not adjacent to their triggers in tab order.
// Chromium handles button activation; navigation must never run an action.
export function NavigationMenu({trigger,close,children,...props}){
  const root=useRef(null)
  const items=()=>Array.from(root.current.querySelectorAll('[role="menuitem"]:not(:disabled)'))
  useLayoutEffect(()=>{items()[0]?.focus({preventScroll:true})},[])
  function keyDown(e){
    if(e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing)return
    if(e.key==='Escape'||e.key==='Tab'){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation()}
      // Native Tab continues from the trigger rather than the end of the sidebar.
      trigger?.focus({preventScroll:true});close()
      return
    }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    const list=items(),i=list.indexOf(document.activeElement),n=list.length
    if(!n)return
    e.preventDefault();e.stopPropagation()
    const idx=e.key==='Home'?0:e.key==='End'?n-1:(i+(e.key==='ArrowDown'?1:-1)+n)%n
    list[idx].focus({preventScroll:true});list[idx].scrollIntoView({block:'nearest'})
  }
  return <div {...props} role="menu" ref={root} onKeyDown={keyDown}>{children}</div>
}
