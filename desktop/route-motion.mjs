import {useLayoutEffect,useRef} from 'react'

// Animate only local settings/task panels after React commits them. Do not cross-fade
// two live chats, defer navigation, clone controls, remount the composer,
// force layout or subscribe to streaming revisions / status counters.
export function useRouteMotion(route,{enter=false,offset=0}={}){
  const node=useRef(null),previous=useRef(enter?null:route)
  useLayoutEffect(()=>{
    const changed=previous.current!==route
    previous.current=route
    const target=node.current
    if(!changed||route==null||!target||typeof target.animate!=='function')return
    const media=window.matchMedia('(prefers-reduced-motion: reduce)')
    if(media.matches)return
    // Never animate the persistent main input surface: Chromium can lose its
    // entire hit-test/accessibility subtree after an opacity animation and a
    // native dialog or route transition. Keep motion local to these panels.
    const frames=offset?[{opacity:.78,transform:'translateY('+offset+'px)'},{opacity:1,transform:'none'}]:[{opacity:.78},{opacity:1}]
    const anim=target.animate(frames,{duration:145,easing:'cubic-bezier(.2,.65,.25,1)'})
    const stop=()=>{if(media.matches)anim.cancel()}
    media.addEventListener('change',stop)
    const detach=()=>media.removeEventListener('change',stop)
    anim.addEventListener('finish',detach,{once:true})
    return ()=>{detach();anim.cancel()}
  },[route,offset])
  return node
}
