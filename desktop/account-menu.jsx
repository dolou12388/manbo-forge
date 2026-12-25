import React,{useState,useEffect,useRef} from 'react'
import {Settings,Wallet,LogOut,UserRound,KeyRound,ChevronUp,ArrowUpCircle,Download} from 'lucide-react'
import {updateBadge} from './update-badge.mjs'
export function Avatar({name}){
  return <span className="identity">{name?Array.from(name).slice(0,2).join('').toUpperCase():<KeyRound/>}</span>
}
export function AccountMenu({state,locked,navigate,run}){
  const [open,toggle]=useState(false),ref=useRef()
  useEffect(()=>{
    function close(e){if(e.key==='Escape'||(!e.key&&!ref.current?.contains(e.target)))toggle(false)}
    document.addEventListener('pointerdown',close)
    document.addEventListener('keydown',close)
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close)}
  },[])
  function go(page){toggle(false);navigate(page)}
  const name=state.account||'API Key'
  const badge=updateBadge(state.updates)
  return <div className="identity-footer" ref={ref}>
    {open&&<div className="identity-menu">
      <div><Avatar name={state.account}/><strong>{name}</strong></div>
      <button onClick={()=>go('profile')}><UserRound/>个人资料</button>
      <button id="usage-open" disabled={locked} onClick={()=>go('account')}><Wallet/>余额与用量</button>
      <button onClick={()=>go('general')}><Settings/>设置<small>Ctrl+,</small></button>
      <button disabled={locked} onClick={()=>{toggle(false);run('logout')}}><LogOut/>退出登录</button>
    </div>}
    <button id="wallet" aria-expanded={open} onClick={()=>toggle(!open)}><Avatar name={state.account}/><span>{name}</span><ChevronUp/></button>
    {badge&&<button id="account-update-badge" type="button" className={'account-update-badge '+badge.status} title={badge.title} aria-label={badge.title} onClick={()=>go('updates')}>
      {badge.status==='downloading'?<Download aria-hidden="true"/>:<ArrowUpCircle aria-hidden="true"/>}<span>{badge.label}</span>
    </button>}
    <button id="settings-open" aria-label="设置" title="设置 (Ctrl+,)" onClick={()=>go('general')}><Settings/></button>
  </div>
}
export function RailResize(){
  function resize(el,n){el.parentElement.style.setProperty('--rail',Math.max(220,Math.min(n,380,innerWidth*.4))+'px')}
  return <div className="rail-resize" role="separator" aria-label="调整侧栏宽度" aria-orientation="vertical" tabIndex={0}
    onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))resize(e.currentTarget,e.clientX)}}
    onKeyDown={e=>{if(['ArrowLeft','ArrowRight'].includes(e.key))resize(e.currentTarget,e.currentTarget.parentElement.offsetWidth+(e.key==='ArrowLeft'?-12:12))}}/>
}
