import React from 'react'

export function WebLinkButton({url,mode='embedded',allowed,open,className,label,children}){
  // The alternative destination remains accessible if internal navigation
  // is temporarily unavailable; it does not change the saved preference.
  const menu=e=>{e.preventDefault();e.stopPropagation();open(url,'menu')}
  const hint=allowed?(mode==='system'?'在系统默认浏览器中打开':'在内置浏览器中打开'):'内置浏览器不可用，可右键选择打开方式'
  const keyMenu=e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))menu(e)}
  return <span onContextMenu={menu} tabIndex={allowed?undefined:0} onKeyDown={keyMenu}><button type="button" className={className} disabled={!allowed} style={!allowed?{pointerEvents:'none'}:undefined}
    aria-disabled={!allowed} title={(label?label+' · ':'')+hint+' · '+url}
    onClick={()=>{if(allowed)open(url)}}>
    {children}</button></span>
}
