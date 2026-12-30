import {documentStructuredExtensions} from './attachments/document-limits.mjs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {artifactCatalog,readArtifactVersion,createPickedArtifact,isArtifactVersionCurrent,artifactLimits} from './artifact-registry.mjs'
import {buildArtifactPreview} from './artifact-preview.mjs'
import {inspectImage} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import {inspectExportDestination,inspectStudioExport,writeArtifactExport} from './artifact-export.mjs'
import {artifactDocument,checkedPreview,compareArtifactText,visibleArtifactText} from './artifact-presentation.mjs'

const fail=m=>{throw Error(m)}
const changed=()=>fail('成果或会话已变化，请重新选择')
const safeId=id=>typeof id==='string'&&id.length>0&&id.length<=160
const explicit=new Set(['open','pick','export'])
const previewOps=new Set(['preview','compare','open','export'])
export function createArtifactBroker({current,host,dialog,app,BrowserWindow,electronSession,Menu,workerPath,protectedRoots,onExport}){
  let binding=null,epoch=0,picked=[],controller=new AbortController(),inFlight=0,busy=false,view=null
  function dismiss(){if(view){const v=view;view=null;clearInterval(v.timer);if(!v.win.isDestroyed())v.win.destroy()}}
  function reset(next){epoch++;controller.abort();controller=new AbortController();binding=next;picked=[];dismiss()}
  function audit(){
    const scope=current(false),key=scope?.key||null
    if(key!==binding)reset(key)
    return scope
  }
  function start(id){const scope=audit();if(!scope||scope.s.id!==id)changed();return {scope,n:epoch,signal:controller.signal}}
  function live(ctx){
    const next=audit()
    if(!next||ctx.n!==epoch||next.key!==ctx.scope.key||next.s!==ctx.scope.s||ctx.signal.aborted)changed()
    return next
  }
  const options=scope=>({picked,secrets:scope.secrets})
  function read(ctx,id,versionId){
    if(!safeId(id)||!safeId(versionId))changed()
    const scope=live(ctx)
    return readArtifactVersion(scope.db,scope.s,{id,versionId},options(scope))
  }
  function catalog(ctx){
    const scope=live(ctx)
    return artifactCatalog(scope.db,scope.s,options(scope))
  }
  async function render(ctx,snapshot,page){
    if(!Number.isSafeInteger(page)||page<1||page>10000)fail('页码无效')
    // Studio outputs are bounded, authenticated PNG bytes, not arbitrary
    // project files. Revalidate the exact pixel stream before direct display.
    // This does not contend with the single isolated Chromium decoder used
    // for user attachments. Large outputs use the existing preview adapter.
    if(snapshot.source==='studio'){
      if(page!==1)fail('页码无效')
      const png=inspectImage(snapshot.bytes,'image/png')
      await validatePngStream(png)
      if(png.width<=2048&&png.height<=2048){
        const now=live(ctx)
        return checkedPreview({name:snapshot.name,kind:'image',format:'png',width:png.width,height:png.height,dataUrl:'data:image/png;base64,'+Buffer.from(png.clean).toString('base64')},now.secrets)
      }
    }
    const result=await buildArtifactPreview({name:snapshot.name,bytes:snapshot.bytes,page,workerPath,signal:ctx.signal})
    return checkedPreview(result,live(ctx).secrets)
  }
  function same(ctx,id,versionId,snap){
    const checked=read(ctx,id,versionId)
    if(checked.sha256!==snap.sha256)changed()
    return checked
  }
  async function windowFor(ctx,id,versionId,snap,preview){
    dismiss()
    const partition='forge-readonly-'+randomUUID()
    const isolated=electronSession.fromPartition(partition,{cache:false})
    isolated.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
    isolated.setPermissionCheckHandler(()=>false)
    isolated.on('will-download',e=>e.preventDefault())
    isolated.webRequest.onBeforeRequest({urls:['<all_urls>']},(q,cb)=>cb({cancel:!q.url.startsWith('data:')}))
    const w=new BrowserWindow({parent:host(),show:false,width:920,height:730,title:snap.name,autoHideMenuBar:false,backgroundColor:'#ffffff',
      webPreferences:{partition,javascript:false,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,devTools:false,webviewTag:false,spellcheck:false,safeDialogs:true}})
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    w.webContents.on('will-navigate',e=>e.preventDefault())
    w.webContents.on('will-redirect',e=>e.preventDefault())
    w.webContents.on('will-attach-webview',e=>e.preventDefault())
    let page=preview.page||1,max=preview.pageCount||1,paging=false,seq=0
    const v={win:w,id,versionId,snapHash:snap.sha256,timer:null};view=v
    w.once('closed',()=>{clearInterval(v.timer);if(view===v)view=null})
    const valid=()=>{if(view!==v||w.isDestroyed())changed();same(ctx,id,versionId,snap)}
    async function show(p){
      valid()
      const turn=++seq
      const url='data:text/html;charset=utf-8,'+encodeURIComponent(artifactDocument(p))
      await w.loadURL(url)
      if(turn!==seq||view!==v||w.isDestroyed())return
      valid();page=p.page||1
      const move=async n=>{
        if(paging||n<1||n>max||view!==v)return
        paging=true
        try{const next=read(ctx,id,versionId);if(next.sha256!==snap.sha256)changed();await show(await render(ctx,next,n))}
        catch{if(view===v)dismiss()}finally{paging=false}
      }
      w.setMenu(max>1?Menu.buildFromTemplate([{label:'上一页',enabled:page>1,accelerator:'Alt+Left',click:()=>void move(page-1)},{label:page+' / '+max,enabled:false},{label:'下一页',enabled:page<max,accelerator:'Alt+Right',click:()=>void move(page+1)}]):null)
      w.setTitle(p.name);w.show()
    }
    // Poll existence/authorization at a low rate; detached previews never
    // acquire new scope after a switch, successful rollback or file change.
    try{await show(preview);if(view===v){v.timer=setInterval(()=>{try{const sc=live(ctx);if(!isArtifactVersionCurrent(sc.db,sc.s,{id,versionId},options(sc)))changed()}catch{if(view===v)dismiss()}},3000);v.timer.unref?.()}}
    catch(e){if(view===v)dismiss();throw e}
  }
  async function perform(op,sessionId,p={}){
    const ctx=start(sessionId),scope=ctx.scope
    if(!['list','pick','preview','compare','open','export'].includes(op)||!p||typeof p!=='object'||Array.isArray(p))fail('成果请求无效')
    if(op==='list')return catalog(ctx)
    const isExplicit=explicit.has(op),usesPreview=previewOps.has(op)
    if(isExplicit&&busy||usesPreview&&inFlight>=3)fail('成果正在处理，请稍候')
    if(isExplicit)busy=true;if(usesPreview)inFlight++
    try{
      if(op==='pick'){
        if(!scope.s.root||!scope.s.projectId||scope.s.recovery?.length)fail('请先选择项目并处理未完成的恢复事项')
        const out=await dialog('showOpenDialog',host(),{title:'选择项目中的成果',defaultPath:scope.s.root,properties:['openFile','dontAddToRecent']})
        live(ctx)
        if(out.canceled||!out.filePaths?.length)return {cancelled:true}
        const entry=createPickedArtifact(scope.db,scope.s,out.filePaths[0],options(scope))
        picked=[entry,...picked.filter(v=>v.path.toLowerCase()!==entry.path.toLowerCase())].slice(0,artifactLimits.picks)
        return {...catalog(ctx),selectedId:entry.id}
      }
      if(op==='compare'){
        const a=read(ctx,p.id,p.fromVersionId),b=read(ctx,p.id,p.toVersionId)
        const detail=x=>x.name+' · '+x.bytes.length+' B · SHA-256 '+x.sha256
        if(/\.(?:pdf|png|jpe?g|webp)$/i.test(a.name))return {lines:[{kind:'remove',text:detail(a)},{kind:'add',text:detail(b)}],truncated:false,binary:true}
        if(documentStructuredExtensions.includes(path.extname(a.name).slice(1).toLowerCase())){
          const av=await render(ctx,a,1),bv=await render(ctx,b,1)
          same(ctx,p.id,p.fromVersionId,a);same(ctx,p.id,p.toVersionId,b)
          return compareArtifactText(visibleArtifactText(av),visibleArtifactText(bv))
        }
        return compareArtifactText(a.bytes,b.bytes)
      }
      const a=read(ctx,p.id,p.versionId),page=p.page??1
      const preview=await render(ctx,a,page)
      same(ctx,p.id,p.versionId,a)
      if(op==='preview')return {preview,sha256:a.sha256}
      if(op==='open'){await windowFor(ctx,p.id,p.versionId,a,preview);return {ok:true}}
      if(op!=='export')fail('成果请求无效')
      const out=await dialog('showSaveDialog',host(),{title:(/\.html?$/i.test(a.name)||documentStructuredExtensions.includes(path.extname(a.name).slice(1).toLowerCase()))?'导出原文件（不是静态预览）':'导出 '+a.name,defaultPath:a.name,filters:[{name:'原文件格式',extensions:[path.extname(a.name).slice(1)]}],properties:['showOverwriteConfirmation','dontAddToRecent']})
      live(ctx)
      if(out.canceled||!out.filePath)return {cancelled:true}
      const destination=a.source==='studio'?inspectStudioExport({destination:out.filePath,digest:a.sha256,protectedRoots:protectedRoots()}):inspectExportDestination({destination:out.filePath,source:path.resolve(scope.s.root,a.path),name:a.name,protectedRoots:protectedRoots()})
      if(destination.exists){
        const confirm=await dialog('showMessageBox',host(),{type:'warning',buttons:['取消','替换文件'],defaultId:0,cancelId:0,title:'替换已有文件？',message:path.basename(out.filePath),detail:'将以当前选定版本替换目标文件。'})
        live(ctx);if(confirm.response!==1)return {cancelled:true}
      }
      const verified=same(ctx,p.id,p.versionId,a)
      try{writeArtifactExport(destination,verified.bytes)}catch(error){
        if(error?.code==='ARTIFACT_EXPORT_RECOVERY'&&typeof error.recoveryPath==='string'&&path.isAbsolute(error.recoveryPath)){
          await dialog('showMessageBox',host(),{type:'warning',buttons:['知道了'],title:'目标文件已变化',message:'导出未替换后来写入的文件。原文件保留在以下位置：',detail:error.recoveryPath})
        }
        throw error
      }
      if(onExport&&verified.turnId)await onExport(live(ctx),{path:out.filePath,source:verified.source,turnId:verified.turnId,versionId:verified.versionId,sha256:verified.sha256,bytes:verified.bytes.length})
      return {ok:true}
    }finally{if(isExplicit)busy=false;if(usesPreview)inFlight--}
  }
  return {perform,audit,close:()=>reset(null)}
}
