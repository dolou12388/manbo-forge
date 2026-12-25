import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import {randomUUID} from 'node:crypto'
import {parseDocument} from 'htmlparser2'

const INTERNAL='https://manbo-preview.invalid', LIMIT=2*1024*1024, MAX_LINKS=2000
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const clean=(s,n)=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n)
const deny=()=>{throw Error('仅支持无凭证的公开 HTTP/HTTPS 网页（标准端口）')}
const privateIps=new net.BlockList()
for(const [ip,cidr] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])privateIps.addSubnet(ip,cidr,'ipv4')
for(const [ip,cidr] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])privateIps.addSubnet(ip,cidr,'ipv6')
export function publicBrowserAddress(ip){
  const family=net.isIP(ip)
  if(family===4)return !privateIps.check(ip,'ipv4')
  return family===6 && !ip.includes('%') && /^[23][0-9a-f]{3}:/i.test(ip) && !privateIps.check(ip,'ipv6')
}
export function publicBrowserURL(value){
  if(typeof value!=='string'||!value||value.length>2048||/[\u0000-\u0020\u007f\\\u202a-\u202e\u2066-\u2069]/.test(value))deny()
  let u;try{u=new URL(value)}catch{deny()}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port)deny()
  const host=u.hostname.replace(/^\[|\]$/g,'').toLowerCase()
  if(net.isIP(host)){if(!publicBrowserAddress(host))deny()}
  else if(!host.includes('.')||host.endsWith('.')||/(^|\.)(localhost|local|internal|localdomain|lan|home|arpa|invalid|test|onion)$/.test(host) ||
    /(^|\.)manbo\.cloud$/.test(host))deny()
  for(const key of u.searchParams.keys())if(/token|secret|password|signature|credential|api.?key|^code$|^auth$/i.test(key))deny()
  u.hash=''
  return u
}

function abortableLookup(host,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason||Error('网页读取已取消'))
    signal.addEventListener('abort',stop,{once:true})
    dns.lookup(host,{all:true,verbatim:true}).then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop))
  })
}
async function pinnedResponse(u,signal){
  signal.throwIfAborted()
  const host=u.hostname.replace(/^\[|\]$/g,'')
  const addresses=net.isIP(host)?[{address:host,family:net.isIP(host)}]:await abortableLookup(host,signal)
  signal.throwIfAborted()
  if(!addresses.length||addresses.some(row=>!publicBrowserAddress(row.address)))deny()
  const row=addresses.find(x=>x.family===4)||addresses[0]
  return await new Promise((resolve,reject)=>{
    // The chosen address is used for the actual socket, while Host, SNI, and
    // TLS verification still use the original origin. No ambient proxy/cookies.
    const transport=u.protocol==='https:'?https:http
    const req=transport.request(u,{method:'GET',agent:false,signal,autoSelectFamily:false,family:row.family,
      lookup:(_h,opts,cb)=>opts.all?cb(null,[row]):cb(null,row.address,row.family),
      headers:{'User-Agent':'Manbo-Reader/1.0','Accept-Encoding':'identity',Accept:'text/html,text/plain,text/css,image/*;q=0.8,*/*;q=0.1'}},
    res=>resolve(res))
    req.on('error',reject);req.end()
  })
}
async function fetchPublic(url,{signal,kind='document'}){
  const first=publicBrowserURL(url)
  let u=first
  for(let i=0;i<=4;i++){
    const r=await pinnedResponse(u,signal)
    const status=r.statusCode||0
    if([301,302,303,307,308].includes(status)){
      const loc=r.headers.location;r.destroy()
      if(!loc)throw Error('网页重定向无效')
      const next=publicBrowserURL(new URL(loc,u).href)
      if(next.origin!==first.origin)throw Error('网页要求跨站重定向，请手动输入新的公开网址')
      u=next;continue
    }
    const type=String(r.headers['content-type']||'').split(';')[0].trim().toLowerCase()
    const okType=kind==='document'?['text/html','text/plain','application/xhtml+xml'].includes(type):
      kind==='style'?type==='text/css':['image/png','image/jpeg','image/gif','image/webp','image/avif','image/bmp','image/x-icon'].includes(type)
    if(status<200||status>=300||!okType||r.headers['content-disposition']||!['','identity'].includes(String(r.headers['content-encoding']||'').toLowerCase())||Number(r.headers['content-length'])>LIMIT){
      r.destroy();throw Error('不是可预览的公开网页或资源')
    }
    const parts=[];let size=0
    for await(const part of r){size+=part.length;if(size>LIMIT){r.destroy();throw Error('页面超过大小限制')};parts.push(part)}
    return {url:u.href,type,body:Buffer.concat(parts)}
  }
  throw Error('重定向次数过多')
}

// Produce inert HTML, not a live replica of the remote application.
// Only the original labels and checked link references may leave this module.
const tags=new Set('a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup dd del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr'.split(' '))
const skip=new Set('script noscript frame frameset iframe object embed canvas audio video source svg math form input textarea select label button template base meta link title style picture'.split(' '))
const voids=new Set(['br','hr','img','col','wbr'])
const csp="default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; script-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
const softStyles='html{color-scheme:light}body{margin:1.5rem auto;padding:0 1.2rem;max-width:74rem;font:16px/1.55 system-ui,sans-serif;color:#222;background:#fff}a{color:#255bb4}img{max-width:100%;height:auto}pre{overflow:auto}table{max-width:100%}'
export function readerDocument({url,type,body},id=randomUUID()){
  const base=publicBrowserURL(url), prefix=INTERNAL+'/'+id+'/'
  const links=new Map(),assets=new Map()
  const resource=(raw,kind)=>{
    try{
      if(typeof raw!=='string'||raw.length>2048)return ''
      const u=publicBrowserURL(new URL(raw,base).href)
      if(kind==='link'){
        if(links.size>=MAX_LINKS)return ''
        const key=String(links.size+1);links.set(key,u.href);return prefix+'link/'+key
      }
      if(u.origin!==base.origin||assets.size>=48)return ''
      const key=String(assets.size+1);assets.set(key,{url:u.href,kind});return prefix+'asset/'+key
    }catch{return ''}
  }
  const html=body.toString('utf8'),doc=parseDocument(type==='text/plain'?'':html,{decodeEntities:true})
  let title='',styles='',nodes=0
  function render(n,depth=0){
    if(depth>75||++nodes>60000)return ''
    if(n.type==='text')return esc(n.data)
    const name=n.name?.toLowerCase()
    if(!name)return ''
    const a=n.attribs||{},kids=()=>n.children?.map(v=>render(v,depth+1)).join('')||''
    if(name==='title'){if(!title)title=clean(n.children?.[0]?.data,140);return ''}
    if(name==='style'){if(styles.length<96000)styles+='<style>'+String(n.children?.[0]?.data||'').slice(0,40000).replace(/</g,'\\3c ')+'</style>';return ''}
    if(name==='link'&&String(a.rel).toLowerCase()==='stylesheet'){const s=resource(a.href,'style');if(s)styles+='<link rel="stylesheet" href="'+s+'">';return ''}
    if(skip.has(name)||n.type==='script')return ''
    if(!tags.has(name))return ['html','head','body','center','font','picture'].includes(name)?kids():''
    const attrs=[]
    for(const k of ['class','id','lang','dir','title','alt','colspan','rowspan','width','height','style']){
      if(a[k])attrs.push(k+'="'+esc(clean(a[k],k==='style'?1200:250))+'"')
    }
    if(name==='a'&&a.href){const h=resource(a.href,'link');if(h)attrs.push('href="'+h+'"')}
    if(name==='img'){const s=resource(a.src,'image');if(!s)return '';attrs.push('src="'+s+'"')}
    return '<'+name+(attrs.length?' '+attrs.join(' '):'')+'>'+(voids.has(name)?'':kids()+'</'+name+'>')
  }
  let markup=type==='text/plain'?'<pre>'+esc(html)+'</pre>':doc.children.map(n=>render(n)).join('')
  if(!markup.replace(/<[^>]*>/g,'').trim()&&!/<img[ >]/.test(markup))markup='<p>此页面未提供可读取的静态内容。内置浏览器不执行网页脚本，也不用于登录或提交表单。</p>'
  const content='<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="'+esc(csp)+'"><title>'+esc(title||base.hostname)+'</title><style>'+softStyles+'</style>'+styles+'</head><body>'+markup+'</body></html>'
  return {id,url:base.href,origin:base.origin,title,content,links,assets}
}

const snapshotScript="(()=>({text:(document.body?.innerText||'').slice(0,4000),links:Array.from(document.links).slice(0,80).filter(a=>a.getClientRects().length>0).map(a=>({key:a.pathname.split('/').pop(),label:(a.innerText||a.title||a.getAttribute('aria-label')||'链接').trim().slice(0,96)})).slice(0,30)}))()"
export function createBrowserRuntime({BrowserWindow,session,parent=()=>undefined,onChange=()=>{}}){
  let live=null,epoch=0,plans=new WeakMap()
  const empty=()=>({open:false,origin:'',canBack:false,canForward:false})
  const state=scope=>!live||scope!==live.scope?empty():{open:true,origin:live.doc?.origin||'',canBack:live.pos>0,canForward:live.pos>=0&&live.pos<live.history.length-1}
  const notify=()=>{try{onChange()}catch{}}
  const clear=()=>{
    epoch++;plans=new WeakMap()
    const old=live;live=null
    if(!old)return
    old.abort.abort()
    if(!old.win.isDestroyed())old.win.destroy()
    // Keep the rejecting protocol handler until guest destruction completes.
    void old.ses.clearStorageData().catch(()=>{})
    notify()
  }
  function validateScope(scope){if(typeof scope!=='string'||!scope||scope.length>32768)throw Error('浏览器会话无效')}
  function openWindow(scope){
    validateScope(scope)
    if(live&&scope!==live.scope)clear()
    if(live)return live
    const ses=session.fromPartition('manbo-reader-'+randomUUID(),{cache:false})
    const w=new BrowserWindow({parent:parent()||undefined,width:1040,height:760,minWidth:360,minHeight:280,show:false,title:'Manbo · 内置浏览器',autoHideMenuBar:true,fullscreenable:false,
      webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,
        webSecurity:true,webviewTag:false,plugins:false,devTools:false,navigateOnDragDrop:false,allowRunningInsecureContent:false,disableDialogs:true,spellcheck:false,safeDialogs:true,backgroundThrottling:true}})
    const l=live={scope,win:w,ses,doc:null,abort:new AbortController(),pos:-1,history:[],refs:new Map(),assetBudget:0,navSerial:0}
    const wc=w.webContents
    w.removeMenu()
    ses.setPermissionCheckHandler(()=>false);ses.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
    ses.setDevicePermissionHandler(()=>false);ses.setDisplayMediaRequestHandler((_r,cb)=>cb({}))
    ses.on('will-download',e=>e.preventDefault())
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.on('will-attach-webview',e=>e.preventDefault());wc.on('login',(e,_d,_a,cb)=>{e.preventDefault();cb()})
    wc.on('page-title-updated',e=>e.preventDefault())
    wc.on('before-input-event',(e,input)=>{if(input.type==='keyDown'&&(input.control||input.meta)&&['o','s','p','u','r'].includes(input.key.toLowerCase()))e.preventDefault()})
    wc.on('will-redirect',e=>e.preventDefault())
    wc.on('will-frame-navigate',(e,...rest)=>{
      e.preventDefault()
      const d=typeof rest[0]==='object'?rest[0]:e
      const u=typeof d.url==='string'?d.url:typeof rest[0]==='string'?rest[0]:''
      if(live!==l||!l.doc||d.isMainFrame===false)return
      const prefix=INTERNAL+'/'+l.doc.id+'/link/'
      if(!u.startsWith(prefix))return
      const link=l.doc.links.get(u.slice(prefix.length))
      if(link)void navigate(l,link).catch(()=>{if(live===l)l.win.setTitle('Manbo · 无法打开链接 | '+(l.doc?.origin||''))})
    })
    ses.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith(INTERNAL+'/')||d.method!=='GET'||!['mainFrame','image','stylesheet'].includes(d.resourceType)}))
    // Chromium may only render our synthetic, non-routable origin. The network
    // capture, redirects, sizes and socket pinning belong to the main process.
    ses.protocol.handle('https',async req=>{
      const denial=()=>new Response('Not available',{status:403,headers:{'Content-Type':'text/plain','Content-Security-Policy':csp,'Cache-Control':'no-store'}})
      const doc=l.doc
      if(live!==l||!doc||req.method!=='GET')return denial()
      const prefix=INTERNAL+'/'+doc.id+'/'
      if(!req.url.startsWith(prefix))return denial()
      const route=req.url.slice(prefix.length)
      if(route==='page')return new Response(doc.content,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':csp,'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}})
      const asset=route.startsWith('asset/')?doc.assets.get(route.slice(6)):null
      if(!asset||l.assetBudget>=12*1024*1024||doc.assetCount>=48)return denial()
      doc.assetCount++
      try{
        const p=await fetchPublic(asset.url,{kind:asset.kind,signal:AbortSignal.any([l.abort.signal,AbortSignal.timeout(8000)])})
        if(live!==l||doc!==l.doc||(l.assetBudget+=p.body.length)>12*1024*1024)return denial()
        return new Response(p.body,{headers:{'Content-Type':p.type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':csp}})
      }catch{return denial()}
    })
    w.once('closed',()=>{if(live===l)clear()})
    wc.once('destroyed',()=>{try{ses.protocol.unhandle('https')}catch{}})
    wc.on('render-process-gone',()=>{if(live===l)clear()})
    return l
  }
  async function navigate(l,target,{pos,signal}={}){
    const seq=++l.navSerial
    epoch++;l.refs.clear();l.abort.abort();l.abort=new AbortController()
    const scoped=AbortSignal.any([l.abort.signal,AbortSignal.timeout(15000),...(signal?[signal]:[])])
    try{
      const raw=await fetchPublic(target,{signal:scoped}),doc=readerDocument(raw)
      scoped.throwIfAborted();if(live!==l||l.navSerial!==seq)throw Error('浏览器页面已变更')
      doc.assetCount=0;l.doc=doc;l.assetBudget=0
      await l.win.loadURL(INTERNAL+'/'+doc.id+'/page')
      scoped.throwIfAborted();if(live!==l||l.navSerial!==seq)throw Error('浏览器页面已变更')
      if(Number.isInteger(pos))l.pos=pos
      else{l.history.splice(l.pos+1);l.history.push(doc.url);if(l.history.length>60)l.history.shift();l.pos=l.history.length-1}
      l.win.setTitle('Manbo · 内置浏览器 | '+doc.origin);l.win.show();notify()
      return {status:'opened',origin:doc.origin}
    }catch{
      if(live===l&&l.navSerial===seq&&!l.doc)clear()
      throw Error('无法打开该公开网页：地址、网络、格式或权限受限')
    }
  }
  async function manual(scope,action,url){
    validateScope(scope)
    if(action==='open'){const u=publicBrowserURL(url);const l=openWindow(scope);return await navigate(l,u.href)}
    const l=live
    if(!l||l.scope!==scope)throw Error('当前会话没有浏览器')
    if(action==='close'){clear();return empty()}
    if(action==='focus'){l.win.show();l.win.focus();return state(scope)}
    const pos=action==='back'?l.pos-1:action==='forward'?l.pos+1:action==='reload'?l.pos:-1
    if(pos<0||pos>=l.history.length)throw Error('没有可导航的历史页面')
    return await navigate(l,l.history[pos],{pos})
  }
  function prepare(scope,name,args={}){
    validateScope(scope)
    if(live&&live.scope!==scope)throw Error('浏览器属于其他会话，请先关闭')
    const l=live,doc=l?.doc
    let url,summary
    if(name==='browser_open'){url=publicBrowserURL(args.url).href;summary='打开公开网页（不带登录态）：'+url}
    else if(name==='browser_read'&&doc){url=doc.url;summary='读取当前页面最多 4000 字及 30 个链接，并发送给本轮模型：'+url}
    else if(name==='browser_follow'&&doc&&typeof args.ref==='string'&&l.refs.has(args.ref)){url=l.refs.get(args.ref);summary='从 '+doc.url+' 打开链接：'+url}
    else throw Error('页面或本次链接引用不可用，请重新读取')
    const plan=Object.freeze({summary})
    plans.set(plan,{scope,name,url,epoch,doc,live:l});return plan
  }
  async function execute(plan,{signal}={}){
    const p=plans.get(plan);plans.delete(plan)
    signal?.throwIfAborted()
    if(!p||p.epoch!==epoch||p.live!==live||p.doc!==live?.doc)throw Error('审批已失效，请重新请求')
    if(p.name!=='browser_read')return await navigate(openWindow(p.scope),p.url,{signal})
    const l=live,d=l.doc
    const snap=await l.win.webContents.executeJavaScriptInIsolatedWorld(257,[{code:snapshotScript}])
    signal?.throwIfAborted();if(live!==l||l.doc!==d||epoch!==p.epoch)throw Error('页面已改变，请重新审批')
    if(!snap||typeof snap.text!=='string'||!Array.isArray(snap.links))throw Error('无法读取页面')
    const refs=new Map(),links=[]
    for(const x of snap.links){const href=d.links.get(x.key);if(!href)continue;const ref=randomUUID();refs.set(ref,href);links.push({ref,label:clean(x.label,96),origin:new URL(href).origin})}
    epoch++;l.refs=refs
    return {untrusted:true,origin:d.origin,title:d.title,text:snap.text.slice(0,4000),links}
  }
  return {state,manual,prepare,execute,reset:clear}
}
