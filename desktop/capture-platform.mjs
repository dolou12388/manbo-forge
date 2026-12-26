import {randomBytes} from 'node:crypto'
const id=()=>randomBytes(12).toString('hex')
const stop=()=>{throw Error('截图已取消或失效')}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const validSize=(w,h)=>Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w<=32768&&h<=32768&&w*h<=100_000_000
const isRect=p=>p&&[p.l,p.t,p.r,p.b].every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&p.l<p.r&&p.t<p.b
// Use inner boundaries so rounding at mixed DPI never adds pixels from outside a selection.
export function captureCrop(p,size){
  const {width:w,height:h}=size||{}
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<=0||h<=0||w>32768||h>32768||w*h>100_000_000||!p||![p.l,p.r,p.t,p.b].every(x=>Number.isFinite(x)&&x>=0&&x<=1)||p.l>=p.r||p.t>=p.b)throw Error('选区无效')
  const x=Math.ceil(w*p.l),y=Math.ceil(h*p.t),right=Math.floor(w*p.r),bottom=Math.floor(h*p.b)
  if(x>=right||y>=bottom)throw Error('选区过小')
  return {x,y,width:right-x,height:bottom-y}
}
function outputSize(w,h){
  const ratio=Math.min(1,4096/Math.max(w,h),Math.sqrt(12_000_000/(w*h)))
  return {width:Math.max(1,Math.floor(w*ratio)),height:Math.max(1,Math.floor(h*ratio))}
}
function abortable(p,signal,ms,timeoutMessage) {
  if(signal?.aborted)return Promise.reject(Error('截图已取消'))
  return new Promise((resolve,reject)=>{
    let settled=false
    const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',fail);fn(value)}
    const fail=()=>finish(reject,Error('截图已取消')),timer=setTimeout(()=>finish(reject,Error(timeoutMessage)),ms)
    signal?.addEventListener('abort',fail,{once:true});if(signal?.aborted)fail()
    Promise.resolve(p).then(v=>finish(resolve,v),e=>finish(reject,e))
  })
}
// This fixed document is served locally by the isolated, in-memory session. No
// preload, Node, clipboard, microphone, storage, external resources or navigation.
const origin='https://capture.manbo.invalid',page=origin+'/p'
const style='*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:Segoe UI,sans-serif;user-select:none}body.pick{cursor:crosshair;background:rgba(15,18,24,.20)}#tip{pointer-events:none;position:fixed;top:18px;left:50%;transform:translateX(-50%);padding:7px 12px;border:1px solid #ffffff55;border-radius:8px;color:white;background:#25262bdd;font-size:13px}#rect{pointer-events:none;position:fixed;border:2px solid #ff9c56;box-shadow:0 0 0 1px #2229;background:#fff1}'
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';media-src blob:;base-uri \'none\';form-action \'none\'"><style>'+style+'</style><body></body></html>'
// This function executes only inside our sandboxed private region window. It
// selects on a transparent live overlay without sampling a single screen pixel.
function pickerScript(){
 return new Promise(resolve=>{
  document.body.className='pick'
  const tip=document.createElement('div'),box=document.createElement('div')
  tip.id='tip';tip.textContent='拖动选择截图区域 · Esc 取消'
  box.id='rect';box.hidden=true;document.body.append(tip,box)
  let a,done=false
  const finish=x=>{if(!done){done=true;resolve(x)}}
  const point=e=>({x:Math.min(innerWidth,Math.max(0,e.clientX)),y:Math.min(innerHeight,Math.max(0,e.clientY))})
  const range=b=>({l:Math.min(a.x,b.x),t:Math.min(a.y,b.y),r:Math.max(a.x,b.x),b:Math.max(a.y,b.y)})
  document.addEventListener('contextmenu',e=>{e.preventDefault();finish(null)})
  window.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();finish(null)}})
  document.body.onpointerdown=e=>{if(e.button!==0)return;a=point(e);document.body.setPointerCapture(e.pointerId);box.hidden=false}
  document.body.onpointermove=e=>{if(!a)return;const b=range(point(e));Object.assign(box.style,{left:b.l+'px',top:b.t+'px',width:(b.r-b.l)+'px',height:(b.b-b.t)+'px'})}
  document.body.onpointercancel=()=>finish(null)
  document.body.onpointerup=e=>{if(!a||e.button!==0)return;const b=range(point(e));a=null;box.hidden=true
   if(b.r-b.l<3||b.b-b.t<3)return
   finish({l:b.l/innerWidth,t:b.t/innerHeight,r:b.r/innerWidth,b:b.b/innerHeight})
  }
 })
}
// Runs in the isolated capturer. A single silent OS capture is opened only after
// the user has chosen the exact source (and, for screens, completed selection).
// No full display pixels enter an IPC response/canvas when a rectangle was chosen.
async function frameScript(rect,aspect,crop,fit){
 let stream,video
 try{
  stream=await navigator.mediaDevices.getDisplayMedia({video:{width:{ideal:8192},height:{ideal:8192},frameRate:{ideal:4,max:10}},audio:false})
  if(stream.getVideoTracks().length!==1||stream.getAudioTracks().length)throw Error('媒体类型无效')
  video=document.createElement('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.srcObject=stream;document.body.append(video)
  await video.play();if(video.readyState<2)await new Promise(r=>video.addEventListener('loadeddata',r,{once:true}))
  const w=video.videoWidth,h=video.videoHeight
  if(w<2||h<2||w>32768||h>32768||w*h>100_000_000)throw Error('画面不可用')
  if(aspect&&Math.abs(w-h*aspect)>Math.max(2,aspect*2))throw Error('显示设置已变化')
  const q=rect?crop(rect,{width:w,height:h}):{x:0,y:0,width:w,height:h}
  const out=fit(q.width,q.height),canvas=document.createElement('canvas')
  canvas.width=out.width;canvas.height=out.height
  const c=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
  if(!c)throw Error('画面不可用')
  c.drawImage(video,q.x,q.y,q.width,q.height,0,0,out.width,out.height)
  // A protected/minimized/unavailable source may provide a solid black frame.
  // Reject a truly black image, but not a dark UI or sparse text on black.
  const pixels=c.getImageData(0,0,out.width,out.height).data
  let visible=false
  for(let i=0;i<pixels.length&&!visible;i+=4)visible=pixels[i]>2||pixels[i+1]>2||pixels[i+2]>2
  if(!visible)throw Error('窗口受保护或画面为空')
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'))
  if(!blob||blob.size>20*1024*1024)throw Error('截图过大，请缩小选区')
  // Chromium structured serialization via executeJavaScript returns typed
  // arrays for BufferSources and never passes a renderer-controlled file path.
  return {bytes:new Uint8Array(await blob.arrayBuffer()),mime:'image/png',...out}
 }finally{stream?.getTracks().forEach(t=>t.stop());if(video){video.srcObject=null;video.remove()}}
}
const safeName=s=>String(s||'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,100)
function displayGeometry(d){
 const {x,y,width,height}=d.bounds||{},scaleFactor=d.scaleFactor,rotation=d.rotation
 if(![x,y,width,height].every(Number.isSafeInteger)||!validSize(width,height)||!Number.isFinite(scaleFactor)||scaleFactor<=0)return null
 return {x,y,width,height,scaleFactor,rotation}
}
export function createCapturePlatform({BrowserWindow,desktopCapturer,screen,session,parent}){
 let ses=null,record=null
 const assertLive=signal=>{if(signal?.aborted||!parent()||parent().isDestroyed())stop()}
 function getSession(){
  if(ses)return ses
  ses=session.fromPartition('forge-capture-'+id(),{cache:false})
  ses.protocol.handle('https',request=>new Response(request.url===page?html:'',{status:request.url===page?200:404,headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}}))
  ses.webRequest.onBeforeRequest((details,cb)=>cb({cancel:details.url!==page}))
  ses.setPermissionCheckHandler((wc,permission)=>permission==='display-capture'&&!!record&&wc===record.wc)
  ses.setPermissionRequestHandler((wc,permission,cb)=>cb(permission==='display-capture'&&!!record&&wc===record.wc))
  ses.setDisplayMediaRequestHandler((req,cb)=>{
   const g=record
   if(!g||g.spent||g.signal.aborted||g.wc.isDestroyed()||req.frame!==g.wc.mainFrame||g.wc.getURL()!==page||(req.securityOrigin!==origin+'/'&&req.securityOrigin!==origin)||!req.userGesture||!req.videoRequested||req.audioRequested){cb({});return}
   g.spent=true;cb({video:g.native})
  })
  return ses
 }
 function newWindow(options){
  const w=new BrowserWindow({show:false,skipTaskbar:true,frame:false,alwaysOnTop:false,hasShadow:false,autoHideMenuBar:true,backgroundColor:'#00000000',...options,
   webPreferences:{session:getSession(),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,devTools:false,backgroundThrottling:false,zoomFactor:1}})
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  w.webContents.on('will-navigate',e=>e.preventDefault());w.webContents.on('will-attach-webview',e=>e.preventDefault())
  return w
 }
 async function list({signal}={}){
  assertLive(signal)
  // A zero-size thumbnail is deliberate: Electron does not capture previews.
  const ds=screen.getAllDisplays()
  const found=await abortable(desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false}),signal,12000,'截图来源无响应')
  assertLive(signal)
  const ours=new Set()
  // App-owned windows must use the dedicated browser path, which enforces its
  // own navigation identity and sensitive-content policy.
  for(const w of BrowserWindow?.getAllWindows?.()||[])try{if(!w.isDestroyed())ours.add(w.getMediaSourceId().split(':')[1])}catch{}
  const regions=[],windows=[],monitors=found.filter(s=>/^screen:\d+:\d+$/.test(s.id))
  for(const s of found){
   if(/^screen:\d+:\d+$/.test(s.id)){
    // With zero-size thumbnails on Windows, display_id may be absent. Only a
    // single source and a single physical display can be bound unambiguously.
    // Multiple unmapped displays must never be guessed by ordinal or name.
    const single=!s.display_id&&ds.length===1&&monitors.length===1
    const candidates=single?ds:ds.filter(d=>String(d.id)===s.display_id)
    if(candidates.length!==1||!single&&monitors.filter(m=>m.display_id===s.display_id).length!==1)continue
    const display=candidates[0],geometry=displayGeometry(display)
    if(!geometry)continue
    regions.push({kind:'region',id:s.id,single,did:String(display.id),label:ds.length===1?'屏幕区域':'屏幕 '+(ds.indexOf(display)+1)+' · 区域',geometry,stamp:JSON.stringify(geometry)})
   }else if(/^window:\d+:\d+$/.test(s.id)&&!ours.has(s.id.split(':')[1])&&safeName(s.name)){
    windows.push({kind:'window',id:s.id,label:safeName(s.name),stamp:String(s.name)})
   }
  }
  return {sources:[...regions,...windows.slice(0,145)],missingDisplays:regions.length<monitors.length||regions.length<ds.length}
 }
 async function region(s,signal){
  const current=screen.getAllDisplays(),match=current.filter(d=>String(d.id)===s.did)
  if(match.length!==1||s.single&&current.length!==1||s.stamp!==JSON.stringify(displayGeometry(match[0])))throw Error('显示设置已变化，请重新选择')
  const b=s.geometry
  const w=newWindow({x:b.x,y:b.y,width:b.width,height:b.height,transparent:true,enableLargerThanScreen:true,thickFrame:false,resizable:false,movable:false,minimizable:false,maximizable:false,fullscreenable:false,alwaysOnTop:true})
  const abort=()=>{if(!w.isDestroyed())w.destroy()}
  signal.addEventListener('abort',abort,{once:true})
  try{
   await w.loadURL(page);assertLive(signal);w.setBounds({x:b.x,y:b.y,width:b.width,height:b.height})
   w.setAlwaysOnTop(true,'screen-saver');w.show();w.focus()
   const bounds=w.getContentBounds()
   if(['x','y','width','height'].some(k=>Math.abs(bounds[k]-b[k])>1))throw Error('无法覆盖所选屏幕')
   const lost=new Promise(resolve=>{w.once('closed',()=>resolve(null));w.once('blur',()=>resolve(null))})
   const result=await abortable(Promise.race([w.webContents.executeJavaScript('('+pickerScript.toString()+')()'),lost]),signal,90000,'选区已超时')
   assertLive(signal)
   if(!result)return null
   if(!isRect(result))throw Error('选区无效')
   return result
  }finally{signal.removeEventListener('abort',abort);abort()}
 }
 async function take(s,{signal}){
  assertLive(signal)
  let rect=null
  if(s.kind==='region'){
   rect=await region(s,signal)
   if(!rect)return {cancelled:true}
   await wait(140);assertLive(signal)
  }
  // Do not reuse a stale display mapping/window title. Never substitute a screen
  // when a window closes, or silently select the new active browser or window.
  const found=await abortable(desktopCapturer.getSources({types:[s.kind==='region'?'screen':'window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false}),signal,10000,'截图来源无响应')
  const native=found.find(n=>n.id===s.id)
  if(!native)throw Error('窗口或屏幕已关闭')
  if(s.kind==='region'){
   const displays=screen.getAllDisplays(),matches=displays.filter(d=>String(d.id)===s.did),sources=found.filter(n=>/^screen:\d+:\d+$/.test(n.id))
   const matched=s.single?displays.length===1&&sources.length===1&&(!native.display_id||native.display_id===s.did):
    native.display_id===s.did&&sources.filter(n=>n.display_id===s.did).length===1
   if(!matched||matches.length!==1||s.stamp!==JSON.stringify(displayGeometry(matches[0])))throw Error('显示设置已变化，请重新选择')
  }else if(native.name!==s.stamp)throw Error('窗口已变化，请重新选择')
  assertLive(signal)
  const w=newWindow({width:16,height:16,focusable:false})
  const g={wc:w.webContents,native,signal,spent:false}
  const abort=()=>{if(record===g)record=null;if(!w.isDestroyed())w.destroy()}
  signal.addEventListener('abort',abort,{once:true})
  try{
   await w.loadURL(page);assertLive(signal);record=g
   const crop=captureCrop.toString()
   const code='('+frameScript.toString()+')('+JSON.stringify(rect)+','+(s.kind==='region'?s.geometry.width/s.geometry.height:0)+','+crop+','+outputSize.toString()+')'
   const result=await abortable(w.webContents.executeJavaScript(code,true),signal,12000,'无法读取所选画面，请确认窗口可见且未受保护')
   assertLive(signal)
   if(s.kind==='region'){const ds=screen.getAllDisplays(),match=ds.filter(d=>String(d.id)===s.did);if(s.single&&ds.length!==1||match.length!==1||s.stamp!==JSON.stringify(displayGeometry(match[0])))throw Error('显示设置已变化，请重新选择')}
   return result
  }finally{signal.removeEventListener('abort',abort);abort()}
 }
 return {list,take}
}
