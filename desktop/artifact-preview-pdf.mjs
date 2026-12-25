import {randomUUID} from 'node:crypto'
import {pinnedPdfResources} from './artifact-preview-pdf-assets.mjs' with {type:'macro'}
const resourceJSON=pinnedPdfResources()
let assets,partition,owner
const baseHeaders={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin'}
const html='<!doctype html><meta charset="utf-8"><title>Local page rasterizer</title><script type="module" src="./engine.mjs"></script>'
const csp="default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'self'; img-src 'none'; font-src 'none'; style-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"
const engine=String.raw`import './worker.mjs';
import {getDocument,AnnotationMode,VerbosityLevel} from './pdf.mjs';
class LocalAssets{
  async fetch({kind,filename}){
    const folder=kind==='cMapUrl'?'cmaps':kind==='standardFontDataUrl'?'standard_fonts':'';
    if(!folder||typeof filename!=='string'||!/^[A-Za-z0-9_-]+\.(?:bcmap|pfb|ttf)$/.test(filename))throw Error();
    const r=await fetch('./'+folder+'/'+filename,{credentials:'omit',referrerPolicy:'no-referrer'});
    if(!r.ok)throw Error();return new Uint8Array(await r.arrayBuffer());
  }
}
globalThis.forgeReadPage=async function(pageNumber){
  let task;
  try{
    const r=await fetch('./input',{credentials:'omit',referrerPolicy:'no-referrer'});if(!r.ok)throw Error();
    const data=new Uint8Array(await r.arrayBuffer());
    task=getDocument({data,verbosity:VerbosityLevel.ERRORS,stopAtErrors:true,isEvalSupported:false,enableXfa:false,
      useWasm:false,useSystemFonts:false,disableFontFace:true,disableAutoFetch:true,disableStream:true,disableRange:true,
      useWorkerFetch:false,BinaryDataFactory:LocalAssets,cMapPacked:true,disableWorkerRendering:true,
      isOffscreenCanvasSupported:false,isImageDecoderSupported:false,maxImageSize:16000000,canvasMaxAreaInBytes:16000000});
    const doc=await task.promise;
    if(!Number.isSafeInteger(doc.numPages)||doc.numPages<1||doc.numPages>10000)return {error:'count'};
    if(pageNumber>doc.numPages)return {error:'page'};
    const p=await doc.getPage(pageNumber),v=p.getViewport({scale:1});
    if(![v.width,v.height].every(n=>Number.isFinite(n)&&n>0&&n<=200000))return {error:'bounds'};
    const scale=Math.min(2,1280/Math.max(v.width,v.height),Math.sqrt(1048576/(v.width*v.height)));
    const viewport=p.getViewport({scale}),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    await p.render({canvas,canvasContext:ctx,viewport,background:'#ffffff',annotationMode:AnnotationMode.DISABLE}).promise;
    const width=canvas.width,height=canvas.height,blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob||blob.type!=='image/png'||blob.size>4500000)throw Error();
    const ab=new Uint8Array(await blob.arrayBuffer());let bin='';
    for(let i=0;i<ab.length;i+=16384)bin+=String.fromCharCode(...ab.subarray(i,i+16384));
    canvas.width=canvas.height=1;
    let text='',truncated=false,textUnavailable=false;
    try{
      const reader=p.streamTextContent({includeMarkedContent:false}).getReader();
      try{while(true){const {done,value}=await reader.read();if(done)break;
        for(const row of value.items){if(typeof row.str!=='string')continue;
          const str=row.str+(row.hasEOL?'\n':' ');
          if(str.length>16000-text.length){text+=str.slice(0,16000-text.length);truncated=true;break}text+=str;}
        if(truncated)break;}
      }finally{if(truncated)await reader.cancel().catch(()=>{});reader.releaseLock();}
    }catch{textUnavailable=true;}
    return {data:btoa(bin),width,height,page:pageNumber,pageCount:doc.numPages,text:text.trim(),truncated,textUnavailable};
  }catch(e){return {error:e?.name==='PasswordException'?'encrypted':'unreadable'}}
  finally{await task?.destroy().catch(()=>{});}
};`

function route(url){
  const o=owner
  if(!o||!url.startsWith(o.base))return null
  const key=url.slice(o.base.length)
  if(['','engine.mjs','pdf.mjs','worker.mjs','input'].includes(key))return key
  return Object.hasOwn(assets.assets,key)?key:null
}
const allowedError=Object.freeze({count:'PDF 页数超出本地预览限制',page:'PDF 页码超出范围',bounds:'PDF 页面尺寸超出安全预览限制',encrypted:'不支持受密码保护的 PDF',unreadable:'无法安全渲染这一页 PDF，请检查文件是否损坏或编码受支持'})
export async function renderArtifactPdf({bytes,page,signal}){
  const {app,BrowserWindow,session}=await import('electron')
  if(!app.isReady()||owner)throw Error('PDF 预览正忙，请稍后重试')
  if(signal?.aborted)throw Error('PDF 预览已取消')
  assets??=JSON.parse(resourceJSON)
  if(!partition){
    partition=session.fromPartition('forge-static-page-'+randomUUID(),{cache:false})
    partition.setPermissionCheckHandler(()=>false);partition.setPermissionRequestHandler((_web,_p,respond)=>respond(false))
    partition.on('will-download',e=>e.preventDefault())
    partition.webRequest.onBeforeRequest((d,cb)=>cb({cancel:d.method!=='GET'||route(d.url)===null}))
    partition.protocol.handle('https',r=>{
      const key=route(r.url)
      if(r.method!=='GET'||key===null||!owner||++owner.calls>512)return new Response(null,{status:403})
      if(key==='')return new Response(html,{headers:{...baseHeaders,'content-type':'text/html; charset=utf-8','content-security-policy':csp}})
      if(key==='input'){
        if(owner.read)return new Response(null,{status:403});owner.read=true
        return new Response(owner.bytes,{headers:{...baseHeaders,'content-type':'application/octet-stream'}})
      }
      if(key==='engine.mjs'||key==='pdf.mjs'||key==='worker.mjs'){
        const source=key==='engine.mjs'?engine:key==='pdf.mjs'?assets.pdf:assets.worker
        return new Response(source,{headers:{...baseHeaders,'content-type':'text/javascript; charset=utf-8'}})
      }
      return new Response(Buffer.from(assets.assets[key],'base64'),{headers:{...baseHeaders,'content-type':'application/octet-stream'}})
    })
  }
  // A new opaque origin per job excludes even requests queued by a previous
  // destroyed renderer. No fallback-to-network request handler exists.
  owner={base:'https://'+randomUUID()+'.forge-page.invalid/',bytes,read:false,calls:0}
  let win,timer,monitor,abort,onQuit
  try{
    win=new BrowserWindow({show:false,skipTaskbar:true,width:64,height:64,webPreferences:{session:partition,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,
      webSecurity:true,webviewTag:false,devTools:false,disableDialogs:true,backgroundThrottling:false,offscreen:true,spellcheck:false}})
    const wc=win.webContents;wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.on('will-navigate',e=>e.preventDefault());wc.on('will-redirect',e=>e.preventDefault());wc.on('will-attach-webview',e=>e.preventDefault())
    const out=await Promise.race([
      (async()=>{await win.loadURL(owner.base);return wc.executeJavaScript('globalThis.forgeReadPage('+page+')')})(),
      new Promise((_,reject)=>{
        const stop=()=>reject(Error('PDF 预览已停止或超出本地资源限制'))
        abort=stop;onQuit=stop;timer=setTimeout(stop,20000)
        monitor=setInterval(()=>{try{const p=wc.getOSProcessId(),m=p&&app.getAppMetrics().find(x=>x.pid===p);if(m?.memory?.workingSetSize>384*1024)stop()}catch{}},200)
        wc.once('render-process-gone',stop);wc.once('destroyed',stop);app.once('before-quit',onQuit)
        signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
      })
    ])
    if(out?.error)throw Error(Object.hasOwn(allowedError,out.error)?allowedError[out.error]:allowedError.unreadable)
    return out
  }finally{
    clearTimeout(timer);clearInterval(monitor);if(abort)signal?.removeEventListener('abort',abort);if(onQuit)app.removeListener('before-quit',onQuit)
    owner=undefined;if(win&&!win.isDestroyed())win.destroy()
  }
}
