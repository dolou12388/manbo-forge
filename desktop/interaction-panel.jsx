import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,AppWindow,Globe2,Hand,Link2,Monitor,Plus,Power,RefreshCw,ShieldCheck,Unplug,X} from 'lucide-react'

const EMPTY=[]
function normalizeURL(value){
  const raw=value.trim()
  if(!raw||raw.length>2048)return null
  try{
    const u=new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw)?raw:'https://'+raw)
    return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null
  }catch{return null}
}
const keyOf=w=>w?.targetId||w?.id||''
const nameOf=w=>w?.label||w?.app||'所选窗口'

export function InteractionPanel({state,run,dock=false,onOpenBrowser,onHideBrowser,onSettings}){
  const browser=state.interaction?.browser,computer=state.interaction?.computer
  const [url,setURL]=useState(''),[newTab,setNewTab]=useState(false),[releaseConfirm,setReleaseConfirm]=useState(false)
  const [choice,choose]=useState(''),[listed,setListed]=useState(false),address=useRef(null)
  const [pending,setPending]=useState(false),[feedback,note]=useState('')
  const busy=useRef(false),active=useRef(state.active);active.current=state.active
  const unlocked=!state.busy
  const globalAllowed=browser?.allowed??browser?.enabled??false
  const legacy=!browser?.embedded
  const canManual=unlocked||!!browser?.takeover
  const tabs=Array.isArray(browser?.tabs)?browser.tabs:EMPTY
  const tabsActive=browser?.activeTab||tabs.find(t=>t.active)?.id
  const tabOrigin=t=>String(t?.origin||'').slice(0,240)||'空白页'
  const wins=Array.isArray(computer?.windows)?computer.windows:EMPTY
  const selected=computer?.target||null,usable=!!computer&&computer.supported!==false
  useEffect(()=>{if(choice&&!wins.some(w=>keyOf(w)===choice))choose('')},[choice,wins])
  useEffect(()=>{if(!browser?.takeover)setReleaseConfirm(false)},[browser?.takeover])
  useEffect(()=>{if(!browser?.open)setNewTab(false)},[browser?.open])
  useEffect(()=>{setURL('')},[tabsActive,state.active])
  async function act(type,value,onSuccess){
    if(busy.current)return false
    const id=active.current
    busy.current=true;setPending(true);note('')
    try{
      const ok=await run(type,value,msg=>{if(active.current===id)note(msg||'操作未完成。')})
      if(ok&&active.current===id)onSuccess?.()
      return ok
    }finally{busy.current=false;if(active.current===id)setPending(false)}
  }
  async function open(e){
    e.preventDefault();if(!browser?.enabled||!canManual||pending)return
    const safe=normalizeURL(url)
    if(!safe){note('请输入 HTTP 或 HTTPS 网址，不要包含账户或密码。');return}
    await act('interactionBrowser',{action:newTab?'newTab':'open',url:safe},()=>{setURL('');setNewTab(false)})
  }
  function browserAction(action,tab){return act('interactionBrowser',{action,...(tab?{tab}:{})},()=>{if(['close','takeover','release'].includes(action))setReleaseConfirm(false);if(action==='switchTab')setNewTab(false)})}
  function startTab(){setNewTab(true);setURL('');requestAnimationFrame(()=>address.current?.focus())}
  async function windows(){
    const ok=await act('interactionComputerList',null,()=>{choose('');setListed(true)})
    if(!ok){setListed(false);choose('')}
  }
  return <section id={dock?"browser-dock-controls":"interaction-panel"} className={"ix-panel"+(dock?" ix-docked":"")} aria-labelledby={dock?"ix-dock-title":"ix-title"}>
    {!dock&&<h1 id="ix-title">浏览器与电脑</h1>}
    <section className="ix-block" aria-labelledby={dock?"ix-dock-title":"ix-browser-heading"}>
      {dock?<header className="ix-dock-header"><span><Globe2/><h2 id="ix-dock-title">{state.approval?.kind==='browser'?'等待审批':browser?.takeover?'手动控制':browser?.open&&!unlocked&&browser.runAccess?'Agent 可操作':'浏览器'}</h2></span><div><button type="button" id="ix-dock-settings" title="浏览器设置" aria-label="浏览器设置" onClick={onSettings}><ShieldCheck/></button><button type="button" id="ix-dock-hide" title="收起浏览器（保留标签）" aria-label="收起浏览器" onClick={onHideBrowser}><X/></button></div></header>:<header className="ix-title"><span className="ix-symbol"><Globe2 aria-hidden="true"/></span><div><h2 id="ix-browser-heading">内置浏览器</h2><p>与系统浏览器登录状态隔离。</p></div>{!legacy&&globalAllowed&&<button type="button" id="ix-open-browser" onClick={onOpenBrowser}><Globe2/>打开浏览器</button>}</header>}
      {!dock&&<label className="ix-row" htmlFor="ix-browser-enable"><b>{legacy?'本会话浏览器':'全局启用'}</b><input className="pref-toggle" type="checkbox" id="ix-browser-enable" aria-label={legacy?'启用本会话浏览器':'允许使用内置浏览器（全局）'} checked={globalAllowed} disabled={pending||!browser||(!unlocked&&!globalAllowed)} onChange={e=>{const next=e.target.checked;act('interactionBrowserEnable',next,()=>{setURL('');setNewTab(false);setReleaseConfirm(false)})}}/></label>}
      {browser?.enabled&&(dock||legacy)&&<div className="ix-browser">
        {browser.open&&<div className="ix-control">
          {!dock&&<div className={'ix-control-status'+(browser.takeover?' taken':'')} role="status"><span className="ix-dot"/>{browser.takeover?'你正在控制浏览器 · Agent 网页操作已暂停':!unlocked&&!browser.runAccess?'本轮 Agent 不可操作 · 下一轮生效':unlocked?'下一轮 Agent 可请求操作 · 逐次审批':'Agent 可请求操作 · 逐次审批'}</div>}
          {browser.takeover?<button type="button" id="ix-release" aria-expanded={releaseConfirm} disabled={pending} onClick={()=>setReleaseConfirm(v=>!v)}><Link2/>释放控制</button>:<button type="button" id="ix-takeover" disabled={pending} onClick={()=>browserAction('takeover')}><Hand/>手动接管</button>}
          {releaseConfirm&&browser.takeover&&<div className="ix-release-confirm"><p>请完成登录并离开敏感页。释放后，本轮 Agent 不会恢复控制；下一轮操作仍需审批。</p><div><button type="button" onClick={()=>setReleaseConfirm(false)}>取消</button><button type="button" id="ix-release-confirm" className="ix-open" disabled={pending} onClick={()=>browserAction('release')}>确认释放</button></div></div>}
        </div>}
        {browser.open&&(!dock||tabs.length>1)&&<div className="ix-tabstrip">
          <ul aria-label="浏览器标签页">{tabs.map(t=><li key={t.id} className={t.id===tabsActive?'ix-tab current':'ix-tab'}>
            <button type="button" className="ix-tab-pick" data-browser-tab={t.id} aria-current={t.id===tabsActive?'page':undefined} disabled={pending||!canManual} aria-label={'浏览器标签页 '+tabOrigin(t)} title={String(t.title||tabOrigin(t)).slice(0,200)+' · '+tabOrigin(t)} onClick={()=>browserAction('switchTab',t.id)}><Globe2/><span className="ix-tab-caption"><strong>{String(t.title||tabOrigin(t).replace(/^https?:\/\//,'')).slice(0,120)}</strong>{t.title&&<small>{tabOrigin(t).replace(/^https?:\/\//,'')}</small>}</span></button>
            <button type="button" className="ix-tab-close" data-browser-tab-close={t.id} disabled={pending||!canManual} aria-label={'关闭标签页 '+tabOrigin(t)} onClick={()=>browserAction('closeTab',t.id)}><X/></button>
          </li>)}</ul>
          <button type="button" id="ix-new-tab" aria-label="新建标签页" title="新建标签页" disabled={pending||!canManual} onClick={startTab}><Plus/></button>
        </div>}
        <form onSubmit={open} className="ix-address"><label htmlFor="ix-url">{newTab?'新标签网址':'网址'}</label><div><input type="text" ref={address} inputMode="url" id="ix-url" autoComplete="off" spellCheck={false} maxLength={2048} aria-label={newTab?'新标签网址':'网址'} placeholder={newTab?'输入新标签网址':browser.address||browser.origin||'输入网址'} value={url} onFocus={e=>{if(!newTab&&!url&&browser.address){setURL(browser.address);requestAnimationFrame(()=>address.current?.select())}}} onChange={e=>setURL(e.target.value)} disabled={!canManual||pending}/><button type="submit" className="ix-open" aria-label={newTab?'新建标签':'打开'} disabled={!url.trim()||!canManual||pending}><ArrowRight/><span>{newTab?'新建标签':'打开'}</span></button>{newTab&&<button type="button" title="取消新建标签" aria-label="取消新建标签" disabled={pending} onClick={()=>setNewTab(false)}><X/></button>}</div></form>
        {browser.open&&<div className="ix-bar"><span id="ix-origin"><Globe2/>{browser.origin||'浏览器窗口'}</span>
          <div className="ix-navigation">{dock&&tabs.length===1&&<button type="button" id="ix-new-tab" aria-label="新建标签页" title="新建标签页" disabled={pending||!canManual} onClick={startTab}><Plus/></button>}{[[ArrowLeft,'back','后退',!browser.canBack],[ArrowRight,'forward','前进',!browser.canForward],[RefreshCw,'reload','刷新页面',false],[AppWindow,'focus','显示窗口',false],[dock?Power:X,'close','关闭浏览器窗口',false]].filter(([,action])=>!dock||action!=='focus').map(([Icon,action,label,disabled])=><button key={action} type="button" aria-label={label} title={label} disabled={pending||disabled||(!canManual&&!['focus','close'].includes(action))} onClick={()=>browserAction(action)}><Icon/></button>)}</div></div>}
        {!dock&&<VisionSwitch {...{browser,pending,unlocked,act}}/>}
        {!dock&&<p className="ix-note">登录或输入隐私信息请先手动接管。可按网站授权本轮读取，其余逐次审批；不开放 Agent 上传、下载或脚本执行。</p>}
      </div>}
      {!dock&&!legacy&&browser?.enabled&&<><VisionSwitch {...{browser,pending,unlocked,act}}/><p className="ix-note">登录或输入隐私信息请先手动接管。可按网站授权本轮读取，其余逐次审批；不开放 Agent 上传、下载或脚本执行。</p></>}
    </section>
    {!dock&&<section className="ix-block" aria-labelledby="ix-computer-heading">
      <header className="ix-title"><span className="ix-symbol"><Monitor aria-hidden="true"/></span><div><h2 id="ix-computer-heading">电脑操控</h2><p>仅连接所选应用窗口，不共享桌面。</p></div></header>
      {selected?<div className="ix-target"><span className="ix-target-name"><Link2/><span><small>已连接</small><strong id="ix-target">{nameOf(selected)}</strong></span></span>
        <button type="button" id="ix-disconnect" disabled={pending} onClick={()=>act('interactionComputerClear',null,()=>{setListed(false);choose('')})}><Unplug/>断开</button></div>:
        <div className="ix-pick"><div className="ix-row"><b>未连接窗口</b><button type="button" id="ix-list" disabled={pending||!unlocked||!usable} onClick={windows}>{listed?<RefreshCw/>:<AppWindow/>}{listed?'刷新列表':'选择窗口'}</button></div>
        {listed&&!!wins.length&&<div className="ix-picker">
          <label htmlFor="ix-window">可连接的窗口</label><div><select id="ix-window" value={choice} onChange={e=>choose(e.target.value)} disabled={pending||!unlocked}><option value="">请选择窗口</option>{wins.map(w=><option key={keyOf(w)} value={keyOf(w)}>{nameOf(w)}</option>)}</select><button id="ix-connect" type="button" disabled={!choice||pending||!unlocked} onClick={()=>act('interactionComputerSelect',{targetId:choice},()=>{setListed(false);choose('')})}>连接</button></div></div>}
        {listed&&!wins.length&&<p id="ix-empty" role="status">没有找到可连接的窗口。先打开记事本或计算器，再刷新列表。</p>}</div>}
      <p className="ix-note">{!usable?'此环境暂不支持窗口操控。':'支持 Windows 记事本与计算器部分控件，不截屏。批准后请切回目标窗口。'}</p>
    </section>}
    {!dock&&<p className="ix-privacy"><ShieldCheck aria-hidden="true"/>经批准读取的页面或控件摘要可能发给当前模型，保存在本地加密会话记录。</p>}
    {feedback&&<p className="ix-error" role="alert">{feedback}</p>}
  </section>
}

function VisionSwitch({browser,pending,unlocked,act}){
  return <label className="ix-row ix-vision" htmlFor="ix-browser-vision"><span><b>网页截图</b><small>逐张审批后发给支持视觉的模型；切换模型或会话时关闭。</small></span><input className="pref-toggle" id="ix-browser-vision" aria-label="允许当前模型接收网页截图" type="checkbox" checked={!!browser?.vision} disabled={pending||!unlocked||!!browser?.takeover} onChange={e=>act('interactionBrowserVision',e.target.checked)}/></label>
}

// Native WebContentsView is managed by main; the renderer only offers a trusted
// layout slot. If hidden (including any modal/approval), detach the child view
// before the next paint without discarding tabs or user takeover state.
export function BrowserDock({state,run,onHide,onSettings,review}){
  const browser=state.interaction?.browser
  const slot=useRef(null)
  useLayoutEffect(()=>{
    const el=slot.current,id=state.active
    if(!el||!browser?.embedded||!browser?.open)return
    let stopped=false,last='',raf=0
    function send(bounds){
      const key=JSON.stringify(bounds);if(key===last)return;last=key
      // No browser page can access this trusted preload bridge.
      window.manbo.invoke('interactionBrowserViewport',bounds,id).catch(()=>{})
    }
    function sync(){
      if(stopped)return
      const rect=el.getBoundingClientRect(),x=Math.ceil(rect.x),y=Math.ceil(rect.y)
      const width=Math.max(0,Math.floor(rect.right)-x),height=Math.max(0,Math.floor(rect.bottom)-y)
      const modal=document.querySelector('dialog[open],.shade,.rail-scrim')
      if(state.approval||browser.hostObscured||width<220||height<150||y<78||rect.right>innerWidth+.5||rect.bottom>innerHeight+.5||modal||document.hidden)send({visible:false})
      else send({visible:true,x,y,width,height})
    }
    const schedule=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(sync)}
    const observer=new ResizeObserver(schedule)
    observer.observe(el);observer.observe(document.body)
    // Dialogs may be opened by controls in other parts of the host app.
    const modalObserver=new MutationObserver(schedule)
    modalObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','class']})
    window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true)
    document.addEventListener('visibilitychange',schedule)
    sync()
    return ()=>{stopped=true;cancelAnimationFrame(raf);observer.disconnect();modalObserver.disconnect();window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);document.removeEventListener('visibilitychange',schedule);send({visible:false})}
    // Native OS dialogs are not visible in the DOM, so main publishes its
  // obscured state/epoch. A fresh effect invalidates geometry dedupe on close.
  },[state.active,browser?.open,browser?.embedded,browser?.activeTab,state.approval?.id,browser?.hostObscured,browser?.viewportEpoch])
  return <aside id="browser-dock" className="ix-dock" aria-label="内置浏览器">
    <div className="ix-dock-chrome"><InteractionPanel key={state.active} state={state} run={run} dock onHideBrowser={onHide} onSettings={onSettings}/></div>
    {browser.siteRead&&<button type="button" id="revoke-site-read" className="site-read" onClick={()=>run('revokeSiteRead',browser.siteRead)}>撤销本轮读取 · {browser.siteRead.origin}</button>}
    {review}
    <div hidden={!!review} ref={slot} id="browser-viewport" className="ix-native-slot">
      {!browser?.open?<div className="ix-dock-empty"><Globe2/><p>输入网址，或让 Agent 打开网页。</p></div>:!browser.embedded?<div className="ix-dock-empty"><AppWindow/><p>网页显示在独立的浏览器窗口。</p><button type="button" onClick={()=>run('interactionBrowser',{action:'focus'})}>显示窗口</button></div>:<div className="ix-dock-empty"><Globe2/><p>{state.approval?'等待审批 · 网页画面暂时隐藏。':browser.hostObscured?'审批或系统对话框打开时，网页暂时隐藏。':browser.nativeVisible?'浏览器正在显示。':'正在显示网页…'}</p>{!state.approval&&!browser.hostObscured&&!browser.nativeVisible&&<small>若网页未显示，请扩大窗口或返回对话。</small>}</div>}
    </div>
  </aside>
}
