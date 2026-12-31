// Real Chromium browser for a single explicitly enabled conversation.
// Main host owns every guest, the isolated proxy/session, observations and plans.
import {randomUUID} from 'node:crypto'
import {publicBrowserURL} from './browser-runtime.mjs'
import {createBrowserProxy} from './browser-proxy.mjs'
import {webLink} from './web-link-policy.mjs'
import {manboFamily,ownHomepageHost,isManboRequest,homeRequestAllowed,anonymousHomeHeaders,anonymousHomeResponseHeaders,manboHomeNotice,manboBlockedNotice} from './public-homepage-policy.mjs'

const clean=(v,n)=>String(v??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n)
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const fail=(v='浏览器页面或授权已变更，请重新观察。')=>{throw Error(v)}
const secretPattern=/(?:bearer\s+|(?:sk-|ghp_|github_pat_)[\w-]{8,}|eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{8,}|(?:password|passwd|passcode|api.?key|access.?token|refresh.?token|authorization|credential|secret|captcha|one.?time.?code|otp|csrf|xsrf|session.?id|credit.?card|card.?number|cvv|ssn|身份证|银行卡|密码|验证码)\b)/i
const sensitivePath=/(?:^|\/)(?:login|log-in|signin|sign-in|auth|oauth2?|sso|password|checkout|payment|billing|wallet|verify|security|captcha|mfa|2fa|reset-password)(?:\/|$)/i
const sensitiveQuery=/(?:token|secret|password|signature|credential|api.?key|^code$|^auth$|^state$|^session$|^csrf$|^otp$)/i
const navigationURL=(raw,manual=false)=>{
  // The legacy browser has the same public-host restrictions, but fragments
  // and auth callback parameters are necessary for dynamic pages in takeover.
  if(typeof raw!=='string'||!raw||raw.length>4096||/[\u0000-\u0020\u007f\\\u202a-\u202e\u2066-\u2069]/.test(raw))fail('网址无效')
  let u;try{u=new URL(raw)}catch{fail('网址无效')}
  if(manboFamily(u.hostname)){if(!ownHomepageHost(u.href))fail(manboBlockedNotice);return u}
  publicBrowserURL(u.origin)
  if(u.username||u.password||!['http:','https:'].includes(u.protocol))fail('仅支持公开网页')
  if(!manual&&(sensitivePath.test(u.pathname)||secretPattern.test(decodeURIComponent(u.pathname.replace(/%(?![0-9a-f]{2})/ig,'%25')))||[...u.searchParams].some(([k,v])=>sensitiveQuery.test(k)||secretPattern.test(v))||secretPattern.test(u.hash)))fail('敏感地址请先手动接管')
  return u
}
/** Normalize only an explicit, unambiguous typed domain/address. Never use
 * search, OS protocol handlers, provider inference or HTTP downgrade. */
export function normalizeBrowserTarget(raw,manual=false){
  if(typeof raw!=='string'||!raw||raw.length>4096||/[\s\u0000-\u0020\u007f\\\u202a-\u202e\u2066-\u2069]/.test(raw))fail('请输入有效的公开网址，例如 https://example.com')
  if(/^https?:\/\//i.test(raw))return navigationURL(raw,manual).href
  // An authority must be a dotted, explicit DNS name (or public IPv4),
  // optionally the default HTTPS port. Ambiguous schemes/searches are errors.
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::443)?(?:[/?#].*)?$/i.test(raw))fail('请输入完整网址或清楚的域名，不会把文字自动发送到搜索引擎')
  return navigationURL('https://'+raw,manual).href
}
// loadURL can resolve before Chromium flips isLoadingMainFrame back to false.
// Observe readiness only; no reload, retry, new request or DOM execution.
export async function waitForBrowserReady({signal,stillCurrent,getURL,isLoading},timeoutMs=6000){
  const deadline=performance.now()+timeoutMs
  let stable=0,previous=''
  while(performance.now()<deadline){
    signal?.throwIfAborted()
    if(!stillCurrent())fail('浏览器会话或标签已变化，已停止等待')
    const url=getURL()
    if(url&&!isLoading()){
      if(url===previous&&++stable>=2)return url
      if(url!==previous)stable=1
    }else stable=0
    previous=url
    await delay(25)
  }
  signal?.throwIfAborted()
  if(!stillCurrent())fail('浏览器会话或标签已变化，已停止等待')
  fail('网页未在限时内就绪，请查看浏览器当前状态；未自动重试')
}
function safeLoadError(error){
  // The original Electron message may contain private URLs. Extract only a
  // known-form status identifier and never relay the raw exception text.
  const code=String(error?.code||error?.message||'').match(/\bERR_[A-Z0-9_]{2,90}\b/)?.[0]
  if(code==='ERR_TUNNEL_CONNECTION_FAILED'||code==='ERR_PROXY_CONNECTION_FAILED'||code==='ERR_PROXY_AUTH_UNSUPPORTED')
    return '浏览器无法连接网页（'+code+'）：代理连接未建立或受安全规则限制'
  if(code?.startsWith('ERR_CERT_'))return '网站证书未通过验证（'+code+'），不会绕过证书检查'
  if(code==='ERR_NAME_NOT_RESOLVED'||code==='ERR_CONNECTION_REFUSED'||code==='ERR_CONNECTION_TIMED_OUT'||code==='ERR_INTERNET_DISCONNECTED')
    return '网页网络连接失败（'+code+'），请确认网站和网络'
  if(code==='ERR_BLOCKED_BY_CLIENT'||code==='ERR_BLOCKED_BY_ADMINISTRATOR'||code==='ERR_ACCESS_DENIED')
    return '网页导航被安全规则阻止（'+code+'）'
  return '浏览器无法打开该页面'+(code?'（'+code+'）':'')+'，可能需要手动接管或网站限制'
}
function networkURL(raw,manual){
  const u=new URL(raw)
  if(['ws:','wss:'].includes(u.protocol)){
    if(!manual)fail('自动操作不发送 WebSocket 消息')
    const converted=new URL(raw);converted.protocol=u.protocol==='ws:'?'http:':'https:'
    navigationURL(converted.href,true);return u
  }
  return navigationURL(raw,manual)
}
function safeOrigin(url){try{return navigationURL(url,true).origin}catch{return ''}}
function validScope(s){if(typeof s!=='string'||!s||s.length>32768)fail('浏览器会话无效')}
function publicActionURL(s){const u=navigationURL(s);return u.href}
function safeText(s){return typeof s==='string'&&s.length>0&&s.length<=500&&!/[\u0000-\u001f\u007f]/.test(s)&&!secretPattern.test(s)&&!/(?:\d[ -]?){13,19}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(s)}
const keySet=new Set(['Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End','Escape'])

// Called before Chromium sends an upload. No headers, cookie, Authorization,
// file or blob contents are read. Incompatible/secret-shaped bodies fail closed.
export function networkPreview(details){
  const method=String(details.method||'').toUpperCase()
  if(!['POST','PUT','PATCH','DELETE','GET'].includes(method))fail('不可预览的请求方法')
  const u=navigationURL(details.url)
  if(secretPattern.test(u.pathname)||[...u.searchParams].some(([k,v])=>secretPattern.test(k)||secretPattern.test(v)||!safeText(v||' ')))fail('疑似敏感 URL')
  if(method!=='GET'&&!Array.isArray(details.uploadData))fail('请求未提供可验证的正文信息，请手动操作')
  let bytes=0,parts=[]
  for(const d of details.uploadData||[]){
    if(d.file||d.filePath||d.blobUUID||!d.bytes)fail('文件或不可预览上传不允许')
    const b=Buffer.from(d.bytes);bytes+=b.length;if(bytes>4096)fail('提交正文过大，请手动操作')
    parts.push(b)
  }
  let text=''
  if(bytes){
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts))}catch{fail('不可预览二进制正文')}
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text)||secretPattern.test(text))fail('疑似敏感或不可预览的正文')
    let values=[]
    if(/^\s*[\[{]/.test(text)){
      let obj;try{obj=JSON.parse(text)}catch{fail('JSON 内容无效')}
      const walk=(x,depth)=>{
        if(depth>10||values.length>100)fail('结构过复杂')
        if(typeof x==='string'||typeof x==='number')values.push(String(x))
        else if(Array.isArray(x))x.forEach(v=>walk(v,depth+1))
        else if(x&&typeof x==='object')for(const [k,v] of Object.entries(x)){values.push(k);walk(v,depth+1)}
      };walk(obj,0)
    }else if(/^[^=\s&]+=[\s\S]*$/.test(text))values=[...new URLSearchParams(text)].flat()
    else fail('仅支持准确预览 JSON 或表单正文，请手动提交')
    if(values.some(v=>v&&!safeText(v)))fail('正文可能包含敏感信息')
  }
  const contentType=bytes?(/^\s*[\[{]/.test(text)?'JSON 形态':'URL 编码表单形态'):'无正文'
  const summary=method+' '+u.href+'\n正文 '+bytes+' 字节（'+contentType+'）\n'+(text||'（空）')+'\n网站会收到请求；可能改变远端数据，已登录站点可能使用当前浏览器会话。'
  return Object.freeze({method,url:u.href,contentType,body:text,bytes,origin:u.origin,summary})
}

// Only this built-in script executes in a separate isolated world. It accepts
// bounded data, never user/model code or arbitrary selectors. Raw input values,
// option values, cookies, headers, storage, and cross-origin frames are excluded.
function isolated(op,p){
  const visible=e=>{try{const s=getComputedStyle(e),r=e.getBoundingClientRect();return e.isConnected&&s.visibility==='visible'&&s.display!=='none'&&r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth}catch{return false}}
  const norm=(s,n=130)=>String(s||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n)
  const sensitive=/(?:password|passwd|passcode|api.?key|access.?token|refresh.?token|\btoken\b|credential|secret|captcha|one.?time.?code|\botp\b|\bpin\b|current-password|new-password|cc-|credit.?card|card.?number|cvv|social.?security|身份证|银行卡|密码|验证码|验证码|手机号码)/i
  const pathGuard=/(?:^|\/)(?:login|log-in|signin|sign-in|auth|oauth2?|sso|password|checkout|payment|billing|wallet|verify|security|captcha|mfa|2fa|reset-password)(?:\/|$)/i
  function name(e){
    const label=e.getAttribute('aria-label')||e.getAttribute('title')||[...(e.labels||[])].map(l=>l.innerText).join(' ')||e.getAttribute('placeholder')||e.getAttribute('alt')
    return norm(label||((/^(INPUT|TEXTAREA|SELECT)$/i.test(e.tagName)||e.isContentEditable)?'':e.innerText)||e.getAttribute('name')||e.tagName.toLowerCase())
  }
  const sensitiveElement=e=>sensitive.test([e.tagName,e.getAttribute('type'),e.getAttribute('name'),e.getAttribute('id'),e.getAttribute('autocomplete'),name(e)].join(' '))||e.getAttribute('type')==='file'||e.getAttribute('type')==='hidden'
  // The Manbo homepage's publicly served HTML is rendered inside an open
  // shadow root. Read visible text there only for this readonly guest;
  // never traverse cross-origin frames, closed roots or form values.
  const textRoots=()=>{
    const roots=[document.body||document.documentElement]
    if(!p.publicHomepage)return roots
    let inspected=0
    for(let j=0;j<roots.length&&roots.length<12&&inspected<10000;j++){
      for(const element of roots[j].querySelectorAll('*')){
        if(++inspected>10000||roots.length>=12)break
        if(element.shadowRoot?.mode==='open')roots.push(element.shadowRoot)
      }
    }
    return roots
  }
  function protectedPage(){
    if(pathGuard.test(location.pathname))return true
    for(const root of textRoots()){
      const text=typeof root.innerText==='string'?root.innerText:root.textContent
      if(/captcha|verification code|prove.{0,16}human|not a robot|安全验证|人机验证|图形验证码|请输入验证码|拖动滑块/i.test(String(text||'').slice(0,12000)))return true
      if([...root.querySelectorAll('input,textarea,[contenteditable]')].slice(0,3000).some(e=>visible(e)&&sensitiveElement(e)))return true
      if([...root.querySelectorAll('iframe, canvas, [data-sitekey], [id*=captcha i], [class*=captcha i]')].slice(0,500).some(e=>visible(e)&&((e.tagName==='CANVAS'&&sensitiveElement(e))||/captcha|recaptcha|turnstile|hcaptcha/i.test([e.getAttribute('src'),e.id,e.className,e.getAttribute('title'),e.getAttribute('data-sitekey'),e.getAttribute('aria-label'),e.getAttribute('name')].join(' ')))))return true
    }
    return false
  }
  const rect=e=>{const r=e.getBoundingClientRect();return {x:Math.ceil(Math.max(0,r.left)),y:Math.ceil(Math.max(0,r.top)),width:Math.max(0,Math.floor(Math.min(innerWidth,r.right)-Math.max(0,r.left))),height:Math.max(0,Math.floor(Math.min(innerHeight,r.bottom)-Math.max(0,r.top)))}}
  const optionLabel=o=>norm(o.label||o.textContent,100)
  function describe(e){
    const tag=e.tagName.toLowerCase(),role=e.getAttribute('role')||({a:'link',button:'button',input:e.type==='checkbox'||e.type==='radio'?e.type:'input',textarea:'textarea',select:'select'}[tag]||e.isContentEditable&&'input'||tag)
    const label=name(e),disabled=!!e.disabled||e.readOnly||e.getAttribute('aria-disabled')==='true'
    const base={role:norm(role,32),label,tag,disabled,href:tag==='a'?String(e.href||'').slice(0,4096):'',type:tag==='input'?e.type:'',rect:rect(e)}
    if(tag==='select')base.options=[...e.options].slice(0,80).filter(o=>!o.disabled).map((o,i)=>({index:o.index,label:optionLabel(o)}))
    return base
  }
  const fingerprint=d=>JSON.stringify([d.role,d.label,d.tag,d.disabled,d.href,d.type,d.options])
  const deny=()=>({ok:false,reason:'观察目标已变化、不可见或需要用户接管'})
  const guarded=protectedPage()
  if(op==='inspect')return {ok:!guarded,sensitive:guarded,viewport:{width:innerWidth,height:innerHeight}}
  if(guarded)return {ok:false,sensitive:true,reason:'页面含登录、认证、支付或验证码等敏感内容，请用户接管'}
  if(op==='observe'){
    const refs=new Map(),rows=[]
    const all=document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=combobox],[contenteditable=true],canvas')
    for(let i=0;i<all.length&&i<6000&&rows.length<100;i++){
      const e=all[i];if(!visible(e)||sensitiveElement(e))continue
      const d=describe(e);if(d.disabled||!d.rect.width||!d.rect.height)continue
      const key=String(rows.length+1)
      const options=d.options?.map(o=>({key:String(o.index),label:o.label}))
      const row={key,...d,options};refs.set(key,{e,fp:fingerprint(d),rect:d.rect,viewport:[innerWidth,innerHeight],optionIndices:d.options?.map(o=>o.index)||[]});rows.push(row)
    }
    globalThis.__manboBrowserSnapshot={nonce:p.nonce,refs}
    let text='',seen=0
    for(const root of textRoots()){
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
      while(text.length<4000&&seen++<12000&&walker.nextNode()){
        const t=walker.currentNode,el=t.parentElement
        if(!el||el.closest('script,style,noscript,textarea,input,select,[contenteditable],svg,canvas,iframe,[aria-hidden=true]')||!visible(el))continue
        const chunk=norm(t.nodeValue,450);if(chunk)text+=chunk+'\n'
      }
      if(text.length>=4000||seen>=12000)break
    }
    return {ok:true,nonce:p.nonce,title:norm(document.title,150),text:text.slice(0,4000),rows,viewport:{width:innerWidth,height:innerHeight}}
  }
  const snapshot=globalThis.__manboBrowserSnapshot
  if(!snapshot||snapshot.nonce!==p.nonce)return deny()
  const saved=snapshot.refs.get(p.key)
  if(p.key){
    const e=saved?.e;if(!e||!visible(e)||sensitiveElement(e))return deny()
    const d=describe(e);if(d.disabled||fingerprint(d)!==saved.fp)return deny()
    if(op==='click_at'){
      // Hit check and dispatch are synchronous in the isolated world.
      // No OS cursor, no off-guest or unreferenced clicks.
      if(JSON.stringify(d.rect)!==JSON.stringify(saved.rect)||saved.viewport[0]!==innerWidth||saved.viewport[1]!==innerHeight)return deny()
      const r=d.rect,inside=()=>p.x>=r.x&&p.y>=r.y&&p.x<r.x+r.width&&p.y<r.y+r.height
      const target=document.elementFromPoint(p.x,p.y)
      if(!inside()||!target||!(target===e||e.contains(target))||target.closest('iframe,object,embed')||sensitiveElement(target)||e.closest('a[download]'))return deny()
      const still=()=>e.isConnected&&target.isConnected&&document.elementFromPoint(p.x,p.y)===target&&!sensitiveElement(target)&&!protectedPage()
      for(const [kind,type,buttons] of [['pointer','pointerdown',1],['mouse','mousedown',1],['pointer','pointerup',0],['mouse','mouseup',0],['mouse','click',0]]){
        if(!still())return deny()
        const init={bubbles:true,cancelable:true,composed:true,view:window,button:0,buttons,clientX:p.x,clientY:p.y,screenX:window.screenX+p.x,screenY:window.screenY+p.y,detail:1}
        const ev=kind==='pointer'?new PointerEvent(type,{...init,pointerId:1,pointerType:'mouse',isPrimary:true}):new MouseEvent(type,init)
        target.dispatchEvent(ev)
      }
      return {ok:true}
    }
    if(op==='click'){
      // Respect native navigation security and browser semantics; don't
      // activate controls that solicit credentials/files or a CAPTCHA.
      if(e.tagName==='INPUT'&&['file','password','hidden'].includes(e.type))return deny()
      if(e.tagName==='A'&&e.hasAttribute('download'))return deny()
      e.click();return {ok:true}
    }
    if(op==='validate')return {ok:true}
    if(op==='type'){
      if(e.tagName==='INPUT'&&!['text','search','url','tel','number'].includes(e.type))return deny()
      if(e.tagName!=='INPUT'&&e.tagName!=='TEXTAREA'&&!e.isContentEditable)return deny()
      e.focus()
      if(e.isContentEditable){e.textContent=p.text}
      else{
        const proto=e.tagName==='INPUT'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype
        Object.getOwnPropertyDescriptor(proto,'value').set.call(e,p.text)
      }
      e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:p.text}))
      e.dispatchEvent(new Event('change',{bubbles:true}));return {ok:true}
    }
    if(op==='select'){
      if(e.tagName!=='SELECT'||!saved.optionIndices.includes(Number(p.option)))return deny()
      e.selectedIndex=Number(p.option);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return {ok:true}
    }
    return deny()
  }
  if(op==='scroll'){window.scrollBy({top:(p.direction==='up'?-1:1)*Math.max(140,innerHeight*.75),behavior:'instant'});return {ok:true}}
  if(op==='keyCheck'){const a=document.activeElement;if(a&&sensitiveElement(a))return deny();return {ok:true}}
  return deny()
}

const code=(op,p={})=>'('+isolated.toString()+')('+JSON.stringify(op)+','+JSON.stringify(p)+')'
const capture=async(tab,op,p)=>await tab.w.webContents.executeJavaScriptInIsolatedWorld(371,[{code:code(op,p)}])
const pngMask='input,textarea,select,[contenteditable],iframe,video{visibility:hidden!important}'
const kinds=['browser_open','browser_read','browser_follow','browser_click','browser_click_at','browser_type','browser_select','browser_scroll','browser_key','browser_back','browser_forward','browser_reload','browser_tab','browser_screenshot','browser_request_takeover']
export const liveBrowserNames=Object.freeze(kinds)
export function createLiveBrowserRuntime({BrowserWindow,WebContentsView,session,parent=()=>undefined,onChange=()=>{},proxyFactory=createBrowserProxy}){
  let live=null,epoch=0,plans=new WeakMap(),creating=null,viewport=null,obscured=false,viewportEpoch=0
  const empty=()=>({open:false,origin:'',canBack:false,canForward:false,tabs:[],activeTab:'',takeover:false,publicHomepage:false,embedded:!!WebContentsView,visible:false,nativeVisible:false,hostObscured:obscured,viewportEpoch})
  const notify=()=>{try{onChange()}catch{}}
  const active=l=>l?.tabs.get(l.active)||null
  const invalidate=(l=live)=>{epoch++;plans=new WeakMap();if(l)for(const t of l.tabs.values())t.snapshot=null}
  const state=scope=>{
    if(!live||live.scope!==scope)return empty()
    const a=active(live),w=a?.w.webContents,h=w?.navigationHistory
    // Auth callbacks and manually visited sensitive queries stay in the guest;
    // only display a full location when it meets the public navigation policy.
    let address=''
    if(a?.url){try{address=webLink(navigationURL(a.url,false).href)||''}catch{address=safeOrigin(a.url)}}
    return {open:!!a,origin:a?safeOrigin(a.url):'',address,canBack:!!h?.canGoBack(),canForward:!!h?.canGoForward(),activeTab:live.active||'',takeover:live.takeover,publicHomepage:!!a?.homeHost,embedded:!!WebContentsView,visible:!!a&&live.present,nativeVisible:!!a&&!!a.w.isVisible?.(),hostObscured:obscured,viewportEpoch,
      tabs:[...live.tabs.values()].map(t=>({id:t.id,origin:safeOrigin(t.url),title:clean(t.title||safeOrigin(t.url)||'新标签',120),active:t.id===live.active}))}
  }
  function modelTabs(scope){return state(scope).tabs.map(({id,origin,active})=>({id,origin,active}))}
  // The untrusted native child never paints over trusted navigation or
  // approval chrome. Only a validated slot in the owner's content area can
  // display it. A narrow layout has a dedicated full-width page region.
  function checkedViewport(value){
    if(value?.visible!==true)return null
    if(!['x','y','width','height'].every(k=>Number.isFinite(value[k])))return null
    const owner=parent()
    if(!owner||owner.isDestroyed())return null
    const {width:W,height:H}=owner.getContentBounds()
    const x=Math.ceil(value.x),y=Math.ceil(value.y),width=Math.floor(value.width),height=Math.floor(value.height)
    const left=W<1000?0:Math.max(240,Math.floor(W*.35))
    if(x<left||y<78||width<200||height<150||x+width>W||y+height>H)return null
    return {x,y,width,height}
  }
  function layout(l=live){
    if(!l||l.closed)return
    const owner=parent(),bounds=WebContentsView?checkedViewport(viewport):null
    for(const t of l.tabs.values()){
      const reveal=t.id===l.active&&l.present&&!obscured&&(!WebContentsView||!!bounds)&&(!owner||!owner.isDestroyed())
      if(t.w.isDestroyed())continue
      if(reveal){if(WebContentsView)t.w.place(bounds);else t.w.show()}
      else t.w.hide()
    }
  }
  function setViewport(scope,value){
    if(!live||scope!==live.scope)return
    const rect=obscured?null:checkedViewport(value)
    viewport=rect?{visible:true,...rect}:null
    layout(live)
  }
  function setObscured(value){
    if(obscured===value)return
    obscured=value;viewportEpoch++
    if(value)viewport=null
    layout(live)
  }
  function embeddedGuest(prefs){
    const owner=parent()
    if(!owner||owner.isDestroyed())fail('主窗口不可用')
    const view=new WebContentsView({webPreferences:prefs})
    const wc=view.webContents
    let closed=false
    view.setVisible(false);view.setBounds({x:0,y:0,width:640,height:560})
    owner.contentView.addChildView(view)
    const hide=()=>{if(!closed&&!wc.isDestroyed())view.setVisible(false)}
    const destroy=()=>{
      if(closed)return
      hide();closed=true
      try{if(!owner.isDestroyed())owner.contentView.removeChildView(view)}catch{}
      if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false})
    }
    return {webContents:wc,place(bounds){if(!closed&&!wc.isDestroyed()){view.setBounds(bounds);view.setVisible(true)}},hide,destroy,show(){layout(live)},
      isDestroyed:()=>closed||wc.isDestroyed(),isVisible:()=>!closed&&!wc.isDestroyed()&&view.getVisible(),
      removeMenu(){},setTitle(){},loadURL:url=>wc.loadURL(url),focus(){if(!closed&&view.getVisible()&&!wc.isDestroyed())wc.focus()},
      once(name,cb){if(name==='closed')wc.once('destroyed',cb);else wc.once(name,cb)}}
  }
  function finishGate(l,g){if(l.gate===g){l.gate=null;g.controller.abort()}}
  function reset(){
    const l=live;live=null;creating=null;viewport=null;viewportEpoch++;invalidate()
    if(!l)return
    l.closed=true;l.controller.abort();if(l.gate)finishGate(l,l.gate)
    for(const t of l.tabs.values())if(!t.w.isDestroyed())t.w.destroy()
    l.tabs.clear()
    void l.proxy.close().catch(()=>{})
    void l.ses.clearStorageData().catch(()=>{})
    void l.ses.closeAllConnections().catch(()=>{})
    notify()
  }
  function setTitle(t){if(!t.w.isDestroyed())t.w.setTitle('Manbo · 内置浏览器 | '+(safeOrigin(t.url)||'新标签'))}
  function select(l,id,focus=true){
    if(!l.tabs.has(id))fail('标签页已经关闭')
    if(l.active!==id){for(const t of l.tabs.values())if(t.id!==id&&!t.w.isDestroyed())t.w.hide();l.active=id;invalidate(l)}
    const t=active(l);l.present=!l.userHidden;layout(l);if(focus&&l.present)t.w.focus();notify();return t
  }
  function closeTab(l,id){
    const t=l.tabs.get(id)
    if(!t)return fail('标签页已经关闭')
    l.tabs.delete(id);invalidate(l)
    if(!t.w.isDestroyed())t.w.destroy()
    if(!l.tabs.size){reset();return}
    if(l.active===id)select(l,[...l.tabs.keys()].at(-1));else notify()
  }
  const closeNetworkGate=l=>{if(l.gate)finishGate(l,l.gate)}
  const requestTab=(l,details)=>[...l.tabs.values()].find(t=>!t.w.isDestroyed()&&t.w.webContents.id===details.webContentsId)
  const homeGuard=(l,details)=>{
    const tab=requestTab(l,details),own=isManboRequest(details.url)
    // A dedicated homepage guest may request only its own HTTPS homepage
    // resources. Ordinary guests may never request any Manbo-domain URL.
    if(tab?.homeHost||own)return {managed:true,allow:homeRequestAllowed(tab?.homeHost,details)}
    return {managed:false,allow:false}
  }
  function tabForURL(l,existing,url){
    const host=ownHomepageHost(url)
    if(host&&l.takeover)fail('请先结束手动接管。'+manboHomeNotice)
    // A homepage guest's network policy never changes during its lifetime.
    // Cross-policy opens use a new tab instead of briefly granting its
    // previous renderer broader network permissions.
    if(!existing||existing.homeHost!==host)return createTab(l,host)
    return existing
  }
  async function ensure(scope){
    validScope(scope)
    if(live&&live.scope!==scope)reset()
    if(live)return live
    if(creating){const old=await creating;if(old&&old.scope===scope)return old;fail('浏览器创建已被取消')}
    const stamp=epoch
    const pending=(async()=>{
      const proxy=await proxyFactory()
      if(stamp!==epoch||live){await proxy.close();fail('浏览器创建已取消')}
      const ses=session.fromPartition('manbo-live-'+randomUUID(),{cache:false})
      const l={scope,proxy,ses,tabs:new Map(),active:'',takeover:false,present:false,gate:null,controller:new AbortController(),closed:false}
      try{
        await ses.setProxy(proxy.sessionConfig)
        if(stamp!==epoch||live){await proxy.close();fail('浏览器创建已取消')}
        ses.setPermissionCheckHandler(()=>false);ses.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
        ses.setDevicePermissionHandler(()=>false);ses.setDisplayMediaRequestHandler((_r,cb)=>cb({}))
        ses.on('will-download',e=>e.preventDefault())
        ses.webRequest.onBeforeRequest((details,callback)=>{
          let completed=false
          const finish=cancel=>{if(!completed){completed=true;try{callback({cancel})}catch{}}}
          if(live!==l||l.closed)return finish(true)
          const guard=homeGuard(l,details)
          if(guard.managed)return finish(!guard.allow)
          let u
          try{
            const protocol=new URL(details.url).protocol
            if(['about:','data:','blob:'].includes(protocol))return finish(!['image','media','font','subFrame','other','xhr'].includes(details.resourceType))
            u=networkURL(details.url,l.takeover)
          }catch{return finish(true)}
          if(l.takeover)return finish(false)
          const dmethod=String(details.method||'').toUpperCase()
          const g=l.gate,t=[...l.tabs.values()].find(x=>x.w.webContents.id===details.webContentsId)
          const post=!['GET','HEAD','OPTIONS'].includes(dmethod)
          const submitQuery=dmethod==='GET'&&u.search&&['mainFrame','xhr','fetch'].includes(details.resourceType)&&g&&g.tab===t&&g.expected!==u.href
          if(!post&&!submitQuery)return finish(false)
          if(!g||g.tab!==t||g.controller.signal.aborted||typeof g.approve!=='function'||g.count>=3){if(g)g.blocked++;return finish(true)}
          let preview
          try{preview=networkPreview(details)}catch{g.blocked++;return finish(true)}
          g.count++;g.pending++;g.last=Date.now()
          const run=async()=>{
            if(live!==l||l.gate!==g||g.controller.signal.aborted)return finish(true)
            let answer=false
            try{answer=await Promise.race([Promise.resolve().then(()=>g.approve(preview,{signal:g.controller.signal})),new Promise(r=>{if(g.controller.signal.aborted)r(false);else g.controller.signal.addEventListener('abort',()=>r(false),{once:true})})])}catch{}
            const allowed=answer===true&&live===l&&l.gate===g&&!g.controller.signal.aborted&&!l.takeover
            if(allowed)g.sent++;else g.blocked++
            finish(!allowed)
          }
          g.queue=g.queue.then(run,run).finally(()=>{g.pending--;g.last=Date.now()})
        })
        ses.webRequest.onBeforeSendHeaders((details,callback)=>{
          if(live!==l||l.closed){callback({cancel:true});return}
          const guard=homeGuard(l,details)
          if(!guard.managed){callback({});return}
          if(!guard.allow){callback({cancel:true});return}
          callback({requestHeaders:anonymousHomeHeaders(details.requestHeaders)})
        })
        ses.webRequest.onHeadersReceived((details,callback)=>{
          if(live!==l||l.closed){callback({cancel:true});return}
          const guard=homeGuard(l,details)
          if(!guard.managed){callback({});return}
          if(!guard.allow){callback({cancel:true});return}
          callback({responseHeaders:anonymousHomeResponseHeaders(details.responseHeaders)})
        })
        live=l;notify();return l
      }catch(e){await proxy.close().catch(()=>{});throw e}
    })()
    creating=pending
    try{return await pending}finally{if(creating===pending)creating=null}
  }
  function createTab(l,homeHost=''){
    if(l.tabs.size>=8)fail('最多开启 8 个浏览器标签')
    const prefs={session:l.ses,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,
      webSecurity:true,webviewTag:false,plugins:false,devTools:false,navigateOnDragDrop:false,allowRunningInsecureContent:false,disableDialogs:true,spellcheck:false,safeDialogs:true}
    const w=WebContentsView?embeddedGuest(prefs):new BrowserWindow({parent:parent()||undefined,show:false,width:1080,height:760,minWidth:420,minHeight:300,title:'Manbo · 内置浏览器',autoHideMenuBar:true,fullscreenable:false,webPreferences:prefs})
    const t={id:randomUUID(),w,url:'',title:'',snapshot:null,httpStatus:null,homeHost}
    l.tabs.set(t.id,t)
    w.removeMenu();const wc=w.webContents
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // Never create an unmanaged BrowserWindow. Only the visible user-selected
    // page may translate a recent, non-tool input into one normal HTTP(S) tab.
    let popupInputAt=0
    const canPopup=()=>live===l&&!l.closed&&!l.gate&&!obscured&&!l.userHidden&&l.present&&!t.homeHost&&active(l)===t&&!w.isDestroyed()&&w.isVisible()
    wc.setWindowOpenHandler(details=>{
      const now=Date.now(),stamp=popupInputAt;popupInputAt=0
      const url=webLink(details.url)
      if(!url||!stamp||now<stamp||now-stamp>900||!canPopup()||details.postBody||!['foreground-tab','background-tab','new-window','default'].includes(details.disposition)||l.tabs.size>=8)return {action:'deny'}
      try{
        const target=navigationURL(url,l.takeover).href
        const tab=tabForURL(l,null,target)
        void load(l,tab,target,{focus:details.disposition!=='background-tab'}).catch(()=>{if(live===l&&l.tabs.get(tab.id)===tab){tab.title='网页未能打开';notify()}})
      }catch{}
      return {action:'deny'}
    })
    wc.on('will-attach-webview',e=>e.preventDefault())
    wc.on('login',(e,_d,authInfo,cb)=>{e.preventDefault();if(!l.proxy.authenticate(authInfo,cb))cb()})
    wc.on('page-title-updated',(e,title)=>{e.preventDefault();t.title=clean(title,120);notify()})
    const validate=(e,...rest)=>{
      const d=typeof rest[0]==='object'?rest[0]:e
      const url=typeof d.url==='string'?d.url:typeof rest[0]==='string'?rest[0]:''
      if(typeof url!=='string')return e.preventDefault()
      if(!d.isMainFrame&&url==='about:blank')return
      try{const u=navigationURL(url,l.takeover),targetHome=ownHomepageHost(u.href);if(targetHome!==t.homeHost)e.preventDefault()}catch{e.preventDefault()}
    }
    wc.on('will-frame-navigate',validate);wc.on('will-redirect',validate)
    function start(_e,url,_sameDoc,main){if(main===false)return;if(!_sameDoc)t.httpStatus=null;t.snapshot=null;invalidate(l);t.url=url;setTitle(t);notify()}
    wc.on('did-start-navigation',start)
    wc.on('did-navigate-in-page',start)
    wc.on('did-navigate',(_e,url,status)=>{t.url=url;t.httpStatus=Number.isInteger(status)&&status>=100&&status<=599?status:null;setTitle(t);notify()})
    wc.on('did-finish-load',()=>{if(!wc.isDestroyed()){t.url=wc.getURL();t.title=clean(wc.getTitle(),120);setTitle(t);notify()}})
    wc.on('before-input-event',(e,input)=>{
      if(input.type==='keyDown'&&input.key==='Enter'&&canPopup())popupInputAt=Date.now()
      if(t.homeHost&&!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End','Escape'].includes(input.key)){e.preventDefault();return}
      if(input.type==='keyDown'&&(input.control||input.meta)&&['o','s','p','u','r','l'].includes(input.key.toLowerCase()))e.preventDefault()
      if(!l.gate&&!l.takeover)invalidate(l)
    })
    wc.on('before-mouse-event',(e,mouse)=>{if(['mouseDown','mouseUp'].includes(mouse?.type)&&['left','middle'].includes(mouse?.button)&&canPopup())popupInputAt=Date.now();if(t.homeHost&&['mouseDown','mouseUp'].includes(mouse?.type)){e.preventDefault();return}if(!l.gate&&!l.takeover)invalidate(l)})
    wc.on('render-process-gone',()=>{if(live===l&&l.tabs.has(t.id))closeTab(l,t.id)})
    w.once('closed',()=>{if(live===l&&l.tabs.has(t.id))closeTab(l,t.id)})
    return t
  }
  async function ready(l,t,signal,requireActive=true){
    const wc=t.w.webContents,s=AbortSignal.any([l.controller.signal,...(signal?[signal]:[])])
    return await waitForBrowserReady({signal:s,stillCurrent:()=>live===l&&l.tabs.get(t.id)===t&&!t.w.isDestroyed()&&!wc.isDestroyed()&&(!requireActive||active(l)===t),getURL:()=>wc.getURL(),isLoading:()=>wc.isLoadingMainFrame()})
  }
  async function load(l,t,url,{signal,focus=true}={}){
    const target=navigationURL(url,l.takeover).href
    if(ownHomepageHost(target)!==t.homeHost||t.homeHost&&l.takeover)fail(manboBlockedNotice)
    signal?.throwIfAborted();if(live!==l||!l.tabs.has(t.id))fail()
    if(focus)select(l,t.id,false)
    invalidate(l)
    const combined=AbortSignal.any([l.controller.signal,AbortSignal.timeout(25000),...(signal?[signal]:[])])
    let stop
    try{await Promise.race([t.w.loadURL(target),new Promise((_,reject)=>{
      stop=()=>{try{t.w.webContents.stop()}catch{};reject(Error('网页导航已取消或超时'))}
      if(combined.aborted)stop();else combined.addEventListener('abort',stop,{once:true})
    })])}catch(error){
      if(combined.aborted)fail('浏览器导航已取消或超时，未自动重试')
      fail(safeLoadError(error))
    }
    finally{if(stop)combined.removeEventListener('abort',stop)}
    if(live!==l||!l.tabs.has(t.id))fail()
    try{await ready(l,t,combined,focus)}
    catch(error){
      if(combined.aborted)fail('浏览器导航已取消或超时，未自动重试')
      // Keep the loaded/current page available for user inspection; do not
      // reopen or issue any new request when readiness cannot be confirmed.
      throw error
    }
    signal?.throwIfAborted()
    const status=t.httpStatus
    return {status:'opened',origin:safeOrigin(t.w.webContents.getURL()),tab:t.id,
      ...(Number.isInteger(status)?{httpStatus:status}:{}),
      ...(status>=400?{notice:'网站返回 HTTP '+status+'，打开的可能是错误页或访问限制提示'}:t.homeHost?{notice:manboHomeNotice}:{})}
  }
  async function manual(scope,action,value,{signal}={}){
    validScope(scope)
    if(action==='open'||action==='newTab'){
      const url=normalizeBrowserTarget(value,live?.scope===scope&&live.takeover),l=await ensure(scope)
      const t=tabForURL(l,action==='newTab'?null:active(l),url)
      // A user explicitly following a link reopens the dock even if a
      // prior document preview or panel switch hid the still-running guest.
      l.userHidden=false
      return await load(l,t,url,{signal})
    }
    const l=live,t=active(l)
    if(!l||l.scope!==scope||!t)fail('当前会话没有浏览器')
    if(action==='close'){reset();return empty()}
    if(action==='switchTab'){select(l,value);return state(scope)}
    if(action==='closeTab'){closeTab(l,value);return state(scope)}
    if(action==='focus'){l.userHidden=false;select(l,t.id);return state(scope)}
    if(action==='hide'){l.userHidden=true;l.present=false;layout(l);notify();return state(scope)}
    if(action==='takeover'){if(t.homeHost)fail(manboHomeNotice);closeNetworkGate(l);l.takeover=true;invalidate(l);select(l,t.id);return state(scope)}
    if(action==='release'){
      // End prior live page scripts/WebSocket connections. Cookie/session
      // survives within this partition, while every tab gets a new renderer.
      if(!l.takeover)return state(scope)
      l.takeover=false;invalidate(l)
      const old=[...l.tabs.values()],oldContents=old.map(x=>x.w.webContents),rows=old.map(x=>({id:x.id,url:x.url})),selected=l.active
      const replacements=new Map()
      l.tabs.clear();l.active=''
      for(const x of old)if(!x.w.isDestroyed())x.w.destroy()
      // Kill prior manual renderer connections before admitting new GET pages.
      for(let i=0;i<40&&oldContents.some(x=>!x.isDestroyed());i++)await delay(25)
      if(live!==l||oldContents.some(x=>!x.isDestroyed())){reset();fail('旧网页尚未关闭，浏览器已停止')}
      await l.ses.closeAllConnections().catch(()=>{})
      if(live!==l)fail()
      for(const row of rows){
        try{navigationURL(row.url)}catch{continue}
        const newer=createTab(l,ownHomepageHost(row.url));replacements.set(row.id,newer.id)
        await load(l,newer,row.url,{focus:false}).catch(()=>{})
      }

      if(!l.tabs.size){reset();return empty()}
      select(l,replacements.get(selected)||[...l.tabs.keys()][0]);return state(scope)
    }
    if(action==='capture')return await screenshot(l,t,undefined,true)
    if(t.homeHost&&action!=='reload')fail(manboHomeNotice)
    const h=t.w.webContents.navigationHistory
    invalidate(l)
    if(action==='back'&&h.canGoBack())h.goBack()
    else if(action==='forward'&&h.canGoForward())h.goForward()
    else if(action==='reload')t.w.webContents.reload()
    else fail('没有可用的导航历史')
    await ready(l,t,signal)
    return state(scope)
  }
  // Snapshot payload only; no persistable plan metadata. Every observation
  // generation and native navigation invalidates all outstanding capabilities.
  function prepare(scope,name,args={}){
    validScope(scope);if(!kinds.includes(name))fail('不支持的浏览器工具')
    const l=live,t=active(l)
    if(l&&(l.scope!==scope||l.takeover))fail('浏览器正由用户接管')
    if(!['browser_tab','browser_open','browser_request_takeover'].includes(name)&&t?.w.webContents.isLoadingMainFrame())fail('页面仍在加载，请稍候')
    if(!t&&!['browser_open','browser_tab'].includes(name))fail('请先打开网页')
    if(t?.homeHost&&!['browser_open','browser_tab','browser_read','browser_screenshot','browser_scroll','browser_reload'].includes(name))fail(manboHomeNotice)
    const url=t?.url,origin=safeOrigin(url)
    let summary='',target=null,option=null,nav=null
    if(name==='browser_open'){nav=normalizeBrowserTarget(args.url);summary='打开网页 '+nav+(ownHomepageHost(nav)?'（独立只读主页；'+manboHomeNotice+'）':'')}
    else if(name==='browser_tab'){
      if(args.action==='new'){nav=normalizeBrowserTarget(args.tab);summary='新建标签并打开 '+nav+(ownHomepageHost(nav)?'（独立只读主页；'+manboHomeNotice+'）':'')}
      else if(['switch','close'].includes(args.action)&&l?.tabs.has(args.tab)){target=l.tabs.get(args.tab);summary=(args.action==='switch'?'切换到标签 ':'关闭标签 ')+safeOrigin(target.url)}
      else fail('标签页目标无效')
    }
    else if(name==='browser_request_takeover'){
      if(!safeText(args.reason))fail('接管理由无效')
      summary='请求用户接管当前浏览器：'+args.reason+'。接管时模型不再读取或操作网页，用户决定何时恢复。'
    }
    else if(name==='browser_read')summary='读取当前网页最多 4000 字的可见正文、控件与链接，发送给本轮模型：'+publicActionURL(url)
    else if(name==='browser_screenshot')summary='截取当前网页并发送给本轮视觉模型（表单值和嵌入内容将遮蔽）：'+publicActionURL(url)
    else if(['browser_back','browser_forward','browser_reload'].includes(name))summary='操作当前标签历史：'+name.slice(8)+' · '+publicActionURL(url)
    else{
      publicActionURL(url)
      if(!t.snapshot)fail('请先批准观察当前网页')
      if(['browser_scroll','browser_key'].includes(name)){
        if(name==='browser_scroll'&&!['up','down'].includes(args.direction))fail('滚动方向无效')
        if(name==='browser_key'&&!keySet.has(args.key))fail('不支持此按键')
        summary=name==='browser_scroll'?'滚动网页：'+args.direction:'在网页中按键 '+args.key
      }else{
        target=t.snapshot.refs.get(args.ref)
        if(!target)fail('元素引用已过期')
        if(name==='browser_follow'&&!target.href)fail('该引用不是链接')
        if(name==='browser_type'&&!safeText(args.text))fail('输入包含可能敏感的信息，请手动输入')
        if(name==='browser_select'){
          option=target.options?.find(x=>x.ref===args.option)
          if(!option)fail('选择项引用已过期')
        }
        if(name==='browser_click_at'){
          if(!Number.isInteger(args.x)||!Number.isInteger(args.y)||args.x<target.rect.x||args.y<target.rect.y||args.x>=target.rect.x+target.rect.width||args.y>=target.rect.y+target.rect.height)fail('坐标不在观察到的元素范围内')
        }
        if(target.href)nav=publicActionURL(target.href)
        summary=(name==='browser_type'?'输入文字到 ':'browser_select'===name?'选择列表值 ':'点击网页元素 ')+target.label+' · '+target.role
        if(nav)summary+='\n目标链接 '+nav
        if(name==='browser_type')summary+='\n将填写：'+args.text
        if(option)summary+='\n选项：'+option.label
        if(name==='browser_click_at')summary+='\n坐标：'+args.x+','+args.y
      }
      summary+='\n当前来源 '+origin+'。网页交互可能触发外部请求；拟提交数据仍需额外批准。'
    }
    const doc=t?.w.webContents.getURL()
    if(name==='browser_read'&&(!origin||doc!==url))fail('页面已变化，请重新读取')
    const plan=Object.freeze({summary,...(name==='browser_read'?{readOrigin:origin}:{})})
    plans.set(plan,{scope,name,args:Object.freeze({...args}),epoch,l,t,snapshot:t?.snapshot,doc,target,option,nav})
    return plan
  }
  async function read(l,t,signal){
    const nonce=randomUUID(),url=t.w.webContents.getURL(),gen=epoch
    publicActionURL(url)
    const out=await capture(t,'observe',{nonce,publicHomepage:!!t.homeHost})
    signal?.throwIfAborted()
    if(live!==l||active(l)!==t||epoch!==gen||url!==t.w.webContents.getURL()||l.takeover||!out?.ok)fail(out?.reason||'页面已变化或需要手动接管')
    invalidate(l)
    const refs=new Map(),elements=[],links=[]
    for(const row of out.rows||[]){
      let href=''
      try{if(row.href)href=publicActionURL(row.href)}catch{continue}
      const ref=randomUUID(),options=row.options?.map(o=>({ref:randomUUID(),key:o.key,label:o.label})),desc={ref,key:row.key,role:row.role,label:row.label,href,options,rect:row.rect}
      refs.set(ref,desc)
      const obj={ref,role:row.role,label:row.label,rect:row.rect,...(options?{options:options.map(({ref,label})=>({ref,label}))}:{})}
      elements.push(obj);if(href)links.push({ref,label:row.label,origin:safeOrigin(href)})
    }
    t.snapshot={nonce,refs}
    return {untrusted:true,origin:safeOrigin(url),title:clean(out.title,150),text:String(out.text).slice(0,4000),links,elements,viewport:out.viewport,tabs:modelTabs(l.scope)}
  }
  async function screenshot(l,t,signal,local=false){
    if(l.takeover&&!local)fail('用户接管期间不能截屏给模型')
    const checked=await capture(t,'inspect',{publicHomepage:!!t.homeHost});if(!local&&!checked?.ok)fail('敏感页面不能截屏给模型')
    const gen=epoch,url=t.w.webContents.getURL(),wc=t.w.webContents
    const mask=await wc.insertCSS(pngMask,{cssOrigin:'user'})
    try{
      await delay(90);signal?.throwIfAborted()
      if(live!==l||active(l)!==t||epoch!==gen||url!==wc.getURL())fail()
      let img=await wc.capturePage(undefined,{stayHidden:true})
      signal?.throwIfAborted();if(live!==l||active(l)!==t||epoch!==gen||url!==wc.getURL())fail()
      if(img.isEmpty())fail('网页截图不可用')
      if(img.getSize().width>1280)img=img.resize({width:1280})
      const bytes=img.toPNG(),{width,height}=img.getSize()
      if(bytes.length>1100000)fail('截图数据过大')
      return {untrusted:true,origin:safeOrigin(url),image:{mimeType:'image/png',base64:bytes.toString('base64'),width,height,viewport:checked?.viewport}}
    }finally{if(!wc.isDestroyed())await wc.removeInsertedCSS(mask).catch(()=>{})}
  }
  async function runGate(l,t,p,signal,approve,fn){
    if(l.gate)fail('已有浏览器交互正在执行')
    const controller=new AbortController(),g={tab:t,expected:p.nav,approve,controller,count:0,pending:0,sent:0,blocked:0,last:Date.now(),queue:Promise.resolve()}
    l.gate=g
    const stop=()=>controller.abort()
    l.controller.signal.addEventListener('abort',stop,{once:true});signal?.addEventListener('abort',stop,{once:true})
    const hard=setTimeout(stop,65000)
    try{
      const out=await fn()
      let quietAt=Date.now()
      // Wait for immediately-triggered async submissions. Requests later than
      // this approved action, or without an exact approval, remain blocked.
      while(!controller.signal.aborted&&(g.pending||Date.now()-Math.max(g.last,quietAt)<850))await delay(40)
      if(controller.signal.aborted)fail('浏览器交互已取消或审批超时')
      if(live!==l||l.takeover||active(l)!==t)fail()
      const result={...out,network:{approved:g.sent,blocked:g.blocked}}
      if(g.blocked)result.notice='有外部请求未获批准或不符合安全限制，已阻止；需要时请用户手动接管'
      return result
    }finally{clearTimeout(hard);l.controller.signal.removeEventListener('abort',stop);signal?.removeEventListener('abort',stop);finishGate(l,g)}
  }
  async function execute(plan,{signal,approveNetwork}={}){
    const p=plans.get(plan);plans.delete(plan)
    signal?.throwIfAborted()
    if(!p||epoch!==p.epoch||live!==p.l||active(live)!==p.t||live?.takeover||(p.t&&p.doc!==p.t.w.webContents.getURL()))fail()
    if(p.name==='browser_open'||p.name==='browser_tab'&&p.args.action==='new'){
      const l=await ensure(p.scope),t=tabForURL(l,p.name==='browser_tab'?null:active(l),p.nav)
      return await load(l,t,p.nav,{signal})
    }
    const l=live,t=p.t
    if(p.name==='browser_tab'){if(p.args.action==='switch')select(l,p.target.id,false);else closeTab(l,p.target.id);return {status:'ok',tabs:modelTabs(p.scope)}}
    if(p.name==='browser_request_takeover'){await manual(p.scope,'takeover');return {status:'takeover',notice:'等待用户接管；模型网页操作已停用'}}
    if(p.name==='browser_read')return await read(l,t,signal)
    if(p.name==='browser_screenshot')return await screenshot(l,t,signal)
    if(!(await capture(t,'inspect',{publicHomepage:!!t.homeHost}))?.ok)fail('当前页面含敏感或验证内容，请手动接管')
    signal?.throwIfAborted()
    if(epoch!==p.epoch||live!==l||l.takeover||active(l)!==t)fail()
    if(['browser_back','browser_forward','browser_reload'].includes(p.name)){
      await manual(p.scope,p.name.slice(8),undefined,{signal});return {status:'ok',origin:safeOrigin(t.url)}
    }
    const action=p.name.slice(8),s=p.snapshot
    if(!s||s!==t.snapshot)fail()
    const arg={nonce:s.nonce,publicHomepage:!!t.homeHost,key:p.target?.key,text:p.args.text,option:p.option?.key,direction:p.args.direction,x:p.args.x,y:p.args.y}
    if(action==='follow'&&ownHomepageHost(p.nav)!==t.homeHost){
      if(!(await capture(t,'validate',arg))?.ok)fail()
      return await load(l,tabForURL(l,t,p.nav),p.nav,{signal})
    }
    return await runGate(l,t,p,signal,approveNetwork,async()=>{
      if(action==='follow'){if(!(await capture(t,'validate',arg))?.ok)fail();return await load(l,t,p.nav,{signal})}
      if(action==='key'){
        if(!(await capture(t,'keyCheck',arg))?.ok)fail()
        const keyCode=p.args.key.replace(/^Arrow/,'')
        t.w.focus();t.w.webContents.focus();t.w.webContents.sendInputEvent({type:'keyDown',keyCode});t.w.webContents.sendInputEvent({type:'keyUp',keyCode})
      }else if(!(await capture(t,action,arg))?.ok)fail('控件已变更或需要手动操作')
      invalidate(l)
      return {status:'ok',origin:safeOrigin(t.url),tab:t.id}
    })
  }
  // User-chosen browser image: bind the precise tab/navigation generation,
  // retain sensitive-page rejection and masks; no implicit open or navigation.
  function manualCaptureSource(scope){
    const l=live,t=active(l);if(!l||l.scope!==scope||!t||l.takeover||!t.url)return null
    const stamp=epoch,id=t.id+'#'+stamp
    return {id,capture:async()=>{
      if(l!==live||active(l)!==t||epoch!==stamp||l.takeover)fail('当前网页已变化，请重新选择')
      return await screenshot(l,t,l.controller.signal,false)
    }}
  }
  return {state,manual,prepare,execute,reset,setViewport,setObscured,manualCaptureSource,captureLocal:scope=>manual(scope,'capture')}
}
export const createBrowserRuntime=createLiveBrowserRuntime
