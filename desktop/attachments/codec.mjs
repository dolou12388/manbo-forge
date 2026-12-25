// All untrusted decoding is isolated in a disposable sandboxed Chromium renderer.
// Windows Electron nativeImage.createFromBuffer does not decode static WebP.
// The page has NO preload, no filesystem/IPC bridge, no network and no scripts.
import {randomUUID} from 'node:crypto'
import {limits} from './image-format.mjs'
let decoderSession,owner
const page='https://forge-image.invalid/', pixels=page+'pixels'
const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}
const imageError='图片解码失败、图像信息不一致或处理超时'
// Self-contained code executed in an isolated world, on a fixed script-free page.
async function render([width,height,orientation,edge,thumbEdge,maxBytes,thumbBytes,mime]){
  const img=new Image()
  img.src='/pixels'
  await img.decode()
  if(img.naturalWidth!==width||img.naturalHeight!==height)throw Error()
  function draw(limit,white){
    const scale=Math.min(1,limit/Math.max(width,height)),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
    const c=document.createElement('canvas');c.width=orientation>=5?h:w;c.height=orientation>=5?w:h
    const ctx=c.getContext('2d',{alpha:!white});if(!ctx)throw Error()
    if(white){ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height)}
    const transforms=[[1,0,0,1,0,0],[-1,0,0,1,w,0],[-1,0,0,-1,w,h],[1,0,0,-1,0,h],[0,1,1,0,0,0],[0,1,-1,0,h,0],[0,-1,-1,0,h,w],[0,-1,1,0,0,w]]
    ctx.setTransform(...transforms[orientation-1]);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high'
    ctx.drawImage(img,0,0,w,h);return c
  }
  async function encode(c,type,quality,budget){
    const blob=await new Promise(resolve=>c.toBlob(resolve,type,quality))
    if(!blob||!blob.size||blob.type!==type||blob.size>budget)return null
    const bytes=new Uint8Array(await blob.arrayBuffer())
    // Only bounded normalized output crosses back; raw input is never a script argument.
    let s='';for(let i=0;i<bytes.length;i+=0x4000)s+=String.fromCharCode(...bytes.subarray(i,i+0x4000))
    return {width:c.width,height:c.height,mime:type,data:btoa(s)}
  }
  async function normalized(max,bytes,preferPng){
    if(preferPng){const c=draw(max,false);try{const x=await encode(c,'image/png',1,bytes);if(x)return x}finally{c.width=c.height=1}}
    for(const dim of [max,Math.ceil(max*0.75),Math.ceil(max*0.5)]){
      const c=draw(dim,true);try{const x=await encode(c,'image/jpeg',0.86,bytes);if(x)return x}finally{c.width=c.height=1}
    }
    throw Error()
  }
  const full=await normalized(edge,maxBytes,mime!=='image/jpeg')
  const thumb=await normalized(thumbEdge,thumbBytes,true)
  img.removeAttribute('src')
  return {full,thumb}
}
export async function chromiumNormalize(info,mime){
  // electron is a production external, loaded only after preflight succeeds.
  const {app,BrowserWindow,session}=await import('electron')
  if(!app.isReady()||owner)throw Error('图片处理正忙，请稍后重试')
  if(!decoderSession){
    decoderSession=session.fromPartition('forge-image-'+randomUUID(),{cache:false})
    decoderSession.setPermissionCheckHandler(()=>false)
    decoderSession.setPermissionRequestHandler((_web,_perm,cb)=>cb(false))
    decoderSession.webRequest.onBeforeRequest((d,cb)=>cb({cancel:d.method!=='GET'||!owner||![page,pixels].includes(d.url)}))
    decoderSession.on('will-download',e=>e.preventDefault())
    decoderSession.protocol.handle('https',r=>{
      if(!owner||r.method!=='GET')return new Response(null,{status:403})
      if(r.url===page)return new Response('<!doctype html><meta charset="utf-8"><title>Image decoder</title>',{headers:{...headers,'content-type':'text/html','content-security-policy':"default-src 'none'; img-src 'self'; script-src 'none'; connect-src 'none'; style-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"}})
      if(r.url===pixels&&!owner.consumed){owner.consumed=true;return new Response(owner.data,{headers:{...headers,'content-type':owner.mime}})}
      return new Response(null,{status:404})
    })
  }
  owner={data:info.clean,mime,consumed:false}
  let win,timer,onQuit
  try{
    win=new BrowserWindow({show:false,width:64,height:64,skipTaskbar:true,webPreferences:{session:decoderSession,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,webSecurity:true,webviewTag:false,devTools:false,disableDialogs:true,backgroundThrottling:false,offscreen:true}})
    const wc=win.webContents
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.on('will-navigate',e=>e.preventDefault());wc.on('will-redirect',e=>e.preventDefault());wc.on('will-attach-webview',e=>e.preventDefault())
    const opts=[info.width,info.height,info.orientation,limits.edge,limits.thumb,limits.encoded,limits.thumbBytes,mime]
    return await Promise.race([
      (async()=>{await win.loadURL(page);return await wc.executeJavaScriptInIsolatedWorld(183,[{code:'('+render.toString()+')('+JSON.stringify(opts)+')'}])})(),
      new Promise((_,reject)=>{const fail=()=>reject(Error(imageError));timer=setTimeout(fail,15000);onQuit=fail;app.once('before-quit',fail);wc.once('render-process-gone',fail);wc.once('destroyed',fail)})
    ])
  }catch{throw Error(imageError)}
  finally{clearTimeout(timer);if(onQuit)app.removeListener('before-quit',onQuit);owner=undefined;if(win&&!win.isDestroyed())win.destroy()}
}
