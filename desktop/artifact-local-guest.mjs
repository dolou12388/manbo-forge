import {randomUUID} from 'node:crypto'

const policy="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; form-action 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; frame-ancestors 'none'"
const deny=()=>{throw Error('资源不在授权范围')}
const M=1024*1024,gestureWorld=731
// A file's scripts cannot inspect/replace state in the isolated world. Nothing
// is injected that can bridge to Electron or make a host call.
const trackGesture=`(()=>{if(globalThis.takeOpenGesture)return;let until=0;const mark=e=>{if(e.isTrusted&&((e.type==='keydown'&&e.key==='Enter')||(e.type==='pointerdown'&&[0,1].includes(e.button))||(e.type==='click'&&[0,1].includes(e.button))))until=performance.now()+900};for(const type of ['pointerdown','click','keydown'])addEventListener(type,mark,true);Object.defineProperty(globalThis,'takeOpenGesture',{value:()=>{const ok=until>performance.now();until=0;return ok}})})()`
// No host bridge, shared partition or direct file: access. Chromium sees only an
// ephemeral origin; the broker reads each scoped local resource on demand.
export function localHtmlGuest({WebContentsView,electronSession,owner,entry,fetchFile,historical=false}){
  const key=randomUUID(),origin='https://'+key+'.forge.invalid',initial=origin+'/'+encodeURIComponent(entry)
  const ses=electronSession.fromPartition('forge-local-'+key,{cache:false})
  let dead=false,active=null,geom=null,loaded=0,blocked=0,issue='',transferred=0,requests=0,lastWindow=0,period=Date.now()
  const tabs=new Map(),stamps=new Map(),clock=()=>Date.now()
  const errorText=e=>e?.message==='找不到文件'?'找不到文件':e?.message==='资源超过读取限制'?'资源超过读取限制':'资源不在授权范围'
  const note=s=>{issue=s;blocked=Math.min(blocked+1,9999)}
  function scoped(raw){
    if(typeof raw!=='string'||raw.length>3000||/[\\\x00-\x1f]/.test(raw))deny()
    const u=new URL(raw)
    if(u.origin!==origin||u.username||u.password||/%(?:2f|5c|00)/i.test(u.pathname))deny()
    const name=decodeURIComponent(u.pathname.slice(1))
    if(!name||name.length>360||name.split('/').some(x=>!x||x==='.'||x==='..'||x.startsWith('.')))deny()
    return {name,u}
  }
  function address(raw){try{const {u,name}=scoped(raw);return '/'+name+u.search+u.hash}catch{return ''}}
  const validNav=raw=>{try{const {name}=scoped(raw);return /\.html?$/i.test(name)}catch{return false}}
  function resolved(value){
    if(typeof value!=='string'||value.length>2000||/[\\\x00-\x1f]/.test(value))deny()
    const base=tabs.get(active)?.wc.getURL()||initial
    const u=new URL(value||initial,base);if(!validNav(u.href))deny()
    return u.href
  }
  const perms=(_wc,_p,cb)=>cb(false),download=e=>{e.preventDefault();note('下载未获授权')}
  ses.setPermissionRequestHandler(perms);ses.setPermissionCheckHandler(()=>false)
  ses.setDevicePermissionHandler?.(()=>false);ses.setDisplayMediaRequestHandler?.((_request,cb)=>cb({}))
  ses.on('will-download',download)
  ses.webRequest.onBeforeRequest((req,done)=>{
    let allowed=false
    try{if(!dead&&req.method==='GET'){scoped(req.url);allowed=true}}catch{}
    if(!allowed&&!dead)note('网络或请求未获授权')
    done({cancel:!allowed})
  })
  ses.protocol.handle('https',req=>{
    const headers={'Content-Security-Policy':policy,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store','X-DNS-Prefetch-Control':'off','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=(), usb=(), payment=(), serial=(), display-capture=()'}
    try{
      if(dead||req.method!=='GET')deny()
      const {name}=scoped(req.url)
      if(clock()-period>60000){period=clock();transferred=0;requests=0}
      if(++requests>1500||transferred>=96*M)throw Error('资源超过读取限制')
      const f=fetchFile(name,false)
      if(!f?.bytes||f.bytes.length>12*M||transferred+f.bytes.length>96*M)throw Error('资源超过读取限制')
      transferred+=f.bytes.length;loaded++
      if(f.mime==='text/html'){stamps.delete(name);stamps.set(name,f.revision);if(stamps.size>128)stamps.delete(stamps.keys().next().value)}
      return new Response(f.bytes,{headers:{...headers,...(f.mime==='image/svg+xml'?{'Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'"}:{}),'Content-Type':/^(text\/)/.test(f.mime)?f.mime+'; charset='+(f.bytes[0]===0xff&&f.bytes[1]===0xfe?'utf-16le':f.bytes[0]===0xfe&&f.bytes[1]===0xff?'utf-16be':'utf-8'):f.mime}})
    }catch(e){
      const msg=errorText(e);note(msg)
      return new Response(msg,{status:msg==='找不到文件'?404:403,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}})
    }
  })
  function validBounds(b){
    if(!b?.visible||owner.isDestroyed())return false
    const {width:w,height:h}=owner.getContentBounds()
    return [b.x,b.y,b.width,b.height].every(Number.isSafeInteger)&&b.x>=(w<1000?0:Math.floor(w*.35))&&b.y>=78&&b.width>=200&&b.height>=120&&b.x+b.width<=w&&b.y+b.height<=h
  }
  function place(b){
    geom=b;const visible=!dead&&validBounds(b)
    for(const t of tabs.values()){
      if(visible&&t.id===active){t.view.setBounds({x:b.x,y:b.y,width:b.width,height:b.height});t.view.setVisible(true)}
      else t.view.setVisible(false)
    }
    return visible
  }
  function drop(id){
    const t=tabs.get(id);if(!t)return
    tabs.delete(id)
    if(!owner.isDestroyed())owner.contentView.removeChildView(t.view)
    if(!t.wc.isDestroyed())t.wc.close({waitForBeforeUnload:false})
    if(active===id)active=[...tabs.keys()].at(-1)||null
    place(geom)
  }
  async function add(raw){
    if(dead||tabs.size>=8)throw Error('标签页已达上限')
    if(!validNav(raw))deny()
    const id=randomUUID(),view=new WebContentsView({webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,
      webSecurity:true,allowRunningInsecureContent:false,devTools:false,webviewTag:false,plugins:false,spellcheck:false,navigateOnDragDrop:false,
      safeDialogs:true,safeDialogsMessage:'已限制连续弹窗',backgroundThrottling:true}})
    const wc=view.webContents,t={id,view,wc,revision:null,document:''}
    wc.on('console-message',details=>{if(details.level==='error'&&/Content Security Policy directive|violates the following Content Security Policy/i.test(details.message||''))note('页面资源受隔离策略限制')})
    view.setVisible(false);owner.contentView.addChildView(view);tabs.set(id,t);active=id;place(geom)
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    wc.on('dom-ready',()=>{void wc.executeJavaScriptInIsolatedWorld(gestureWorld,[{code:trackGesture}]).catch(()=>{})})
    wc.setWindowOpenHandler(({url,postBody})=>{
      if(postBody||!validNav(url)){note('网页目标不在授权范围');return {action:'deny'}}
      const originPage=wc.getURL()
      if(active===id&&validBounds(geom)&&tabs.size<8)void wc.executeJavaScriptInIsolatedWorld(gestureWorld,[{code:'globalThis.takeOpenGesture?.()===true'}]).then(gesture=>{
        if(!gesture||dead||active!==id||wc.isDestroyed()||originPage!==wc.getURL()||!validBounds(geom)||clock()-lastWindow<350)return
        lastWindow=clock();return add(url)
      }).catch(()=>{})
      return {action:'deny'}
    })
    for(const evt of ['will-navigate','will-redirect','will-frame-navigate'])wc.on(evt,(e,details)=>{
      const url=e.url||details?.url||details
      if(!validNav(url)||e.isMainFrame===false){e.preventDefault();note('网页目标不在授权范围')}
    })
    wc.on('will-attach-webview',e=>e.preventDefault())
    wc.on('will-prevent-unload',e=>e.preventDefault())
    wc.on('did-navigate',(_e,url)=>{try{t.document=scoped(url).name;t.revision=stamps.get(t.document)}catch{}})
    wc.on('content-bounds-updated',e=>e.preventDefault())
    wc.once('render-process-gone',()=>{if(!dead){note('网页进程已退出');drop(id)}})
    try{await wc.loadURL(raw)}catch(e){if(!dead&&tabs.has(id)){drop(id);throw Error('网页未能打开')}}
    return id
  }
  function close(){
    if(dead)return
    dead=true
    owner.removeListener('closed',close)
    if(!owner.isDestroyed())owner.webContents.removeListener('did-start-navigation',close)
    for(const id of [...tabs.keys()])drop(id)
    stamps.clear();ses.webRequest.onBeforeRequest(null);ses.removeListener('will-download',download)
    ses.protocol.unhandle('https');void ses.closeAllConnections().catch(()=>{});void ses.clearStorageData().catch(()=>{})
  }
  owner.once('closed',close);owner.webContents.once('did-start-navigation',close)
  function report(){
    const t=tabs.get(active),wc=t?.wc,history=wc?.navigationHistory
    let updated=false,missing=false,reason=issue
    if(t?.document){try{const info=fetchFile(t.document,true);updated=!!t.revision&&t.revision!==info.revision}catch(e){reason=errorText(e);missing=reason==='找不到文件'}}
    return {tabs:[...tabs.values()].map(t=>({id:t.id,address:address(t.wc.getURL()),title:((!t.wc.getTitle().includes(key+'.forge.invalid')&&t.wc.getTitle())||t.document||entry).replace(/[\p{C}]/gu,'').slice(0,120)})),
      activeId:active,address:wc?address(wc.getURL()):'',canBack:history?.canGoBack()||false,canForward:history?.canGoForward()||false,historical,updated,missing,loaded,blocked,issue:reason}
  }
  return {async load(){
    // This partition never needs a real network connection, including DNS. A
    // dead proxy is a second boundary for requests Chromium might issue itself.
    await ses.setProxy({mode:'fixed_servers',proxyRules:'socks5://127.0.0.1:9',proxyBypassRules:'<-loopback>'})
    if(dead)throw Error('网页已关闭')
    await add(initial)
  },place,close,alive:()=>!dead&&!owner.isDestroyed(),report,
  async control(action,value){
    if(dead)throw Error('网页已关闭')
    const t=tabs.get(active),wc=t?.wc;issue=''
    if(action==='newTab')await add(resolved(value||initial))
    else if(action==='closeTab'){if(!tabs.has(value))deny();drop(value)}
    else if(action==='switchTab'){if(!tabs.has(value))deny();active=value;place(geom)}
    else if(!wc)throw Error('网页已关闭')
    else if(action==='navigate')await wc.loadURL(resolved(value))
    else if(action==='reload'){const name=scoped(wc.getURL()).name;fetchFile(name,true);await wc.loadURL(wc.getURL())}
    else if(action==='back'){if(wc.navigationHistory.canGoBack())wc.navigationHistory.goBack()}
    else if(action==='forward'){if(wc.navigationHistory.canGoForward())wc.navigationHistory.goForward()}
    else deny()
    return report()
  }}
}
