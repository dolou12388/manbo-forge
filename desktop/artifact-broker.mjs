import {delimitedGrid} from './artifact-grid.mjs'
import {textSegment} from './artifact-text.mjs'
import {documentStructuredExtensions} from './attachments/document-limits.mjs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {resolveHtmlPath,readSiteFile,readSingleWebEntry,restoreVersions,artifactCatalog,readArtifactVersion,createPickedArtifact,isArtifactVersionCurrent,artifactLimits} from './artifact-registry.mjs'
import {localHtmlGuest} from './artifact-local-guest.mjs'
import {decodeArtifactText,buildArtifactPreview} from './artifact-preview.mjs'
import {inspectImage} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import {inspectRestore,inspectExportDestination,inspectStudioExport,writeArtifactExport} from './artifact-export.mjs'
import {artifactDocument,checkedPreview,compareArtifactText,visibleArtifactText} from './artifact-presentation.mjs'

const fail=m=>{throw Error(m)}
const changed=()=>fail('成果或会话已变化，请重新选择')
const safeId=id=>typeof id==='string'&&id.length>0&&id.length<=160
const explicit=new Set(['open','pick','export','restore'])
const previewOps=new Set(['preview','compare','open','export','restore'])
export function createArtifactBroker({current,host,dialog,app,BrowserWindow,WebContentsView,electronSession,Menu,resolveDelivery,systemBrowser,workerPath,protectedRoots,onExport,canRestore=()=>false,restoreEpoch=()=>0,pageObscured=()=>false,onRestore}){
  let binding=null,epoch=0,picked=[],controller=new AbortController(),inFlight=0,busy=false,view=null
  function dismiss(){if(view){const v=view;view=null;clearInterval(v.timer);if(!v.win.isDestroyed())v.win.destroy()}}
  let page=null
  function closePage(){
    const old=page;page=null
    if(old){clearInterval(old.timer);old.guest?.close()}
  }
  function reset(next){closePage();epoch++;controller.abort();controller=new AbortController();binding=next;picked=[];dismiss()}
  function audit(){
    const scope=current(false),key=scope?.key||null
    if(key!==binding)reset(key)
    if(page&&(scope?.db.browserAllowed===false||restoreEpoch()!==page.epoch))closePage()
    if(page?.guest&&pageObscured())page.guest.place(null)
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
      if(turn!==seq||view!==v||w.isDestroyed())changed()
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
  // Host-authenticated receipt or catalog handle only; no renderer path is ever opened.
  function entryFor(ctx,p){
    const sc=live(ctx),fromDelivery=!!p.deliveryId
    const resolve=()=>{const sc=live(ctx)
      if(fromDelivery){
        if(!safeId(p.deliveryId)||!safeId(p.turnId)||!resolveDelivery)changed()
        const row=resolveDelivery(sc,p)
        if(!row?.path||!(/\.html?$/i.test(row.name)))changed()
        return row.path
      }
      if(!safeId(p.id))changed()
      return resolveHtmlPath(sc.db,sc.s,p.id,options(sc))
    }
    const file=resolve(),entry=path.basename(file)
    const rel=sc.s.root?path.relative(sc.s.root,file):'..'
    const external=rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)
    const blocked=file=>(protectedRoots?.()||[]).some(root=>{
      const r=path.relative(root,file);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)
    })
    if(blocked(file))fail('文件访问权限已失效')
    const historical=p.historical===true,snap=historical?read(ctx,p.id,p.versionId):null
    if(snap&&(snap.kind!=='html'||path.resolve(sc.s.root,snap.path).toLowerCase()!==file.toLowerCase()))changed()
    function get(name,probe){
      const now=live(ctx)
      if(resolve()!==file)fail('文件访问权限已失效')
      if(snap&&name===entry)return {bytes:probe?null:snap.bytes,mime:'text/html',revision:snap.sha256}
      if(blocked(path.resolve(path.dirname(file),name)))fail('资源不在授权范围')
      if(external){
        if(name!==entry)fail('资源不在授权范围')
        return readSingleWebEntry(now.db,now.s,file,now.secrets,resolve,probe)
      }
      return readSiteFile(now.db,now.s,file,name,now.secrets,{probe})
    }
    return {file,entry,get,historical}
  }
  async function startPage(ctx,p){
    const {token}=p
    if(!WebContentsView||!safeId(token)||ctx.scope.db.browserAllowed===false)fail('内置浏览器已停用')
    const source=entryFor(ctx,p)
    source.get(source.entry,true)
    closePage()
    const active=page={token,epoch:restoreEpoch(),last:Date.now()}
    function valid(){const sc=live(ctx);if(active!==page||sc.db.browserAllowed===false)changed();return sc}
    try{
      active.guest=localHtmlGuest({WebContentsView,electronSession,owner:host(),entry:source.entry,historical:source.historical,
        fetchFile:(name,probe)=>{valid();return source.get(name,probe)}})
      await active.guest.load();valid();active.last=Date.now()
      active.timer=setInterval(()=>{try{valid()
        if(!active.guest.alive()||Date.now()-active.last>15000)changed()
        try{source.get(source.entry,true)}catch(e){if(e.message!=='找不到文件')throw e}
      }catch{if(page===active)closePage()}},2000)
      active.timer.unref?.()
      return {report:active.guest.report()}
    }catch(e){if(page===active)closePage();throw e}
  }
  async function perform(op,sessionId,p={}){
    const ctx=start(sessionId),scope=ctx.scope
    if(!['list','pick','preview','compare','open','export','restore','page','pageBounds','pageClose','pageControl','systemBrowser','source','text'].includes(op)||!p||typeof p!=='object'||Array.isArray(p))fail('成果请求无效')
    if(op==='list')return catalog(ctx)
    if(op==='systemBrowser'){const {file}=entryFor(ctx,p);if(!systemBrowser)fail('系统浏览器不可用');await systemBrowser(file,()=>entryFor(ctx,p).file===file);return {ok:true}}
    if(op==='pageClose'||op==='pageBounds'||op==='pageControl'){
      if(!page||page.token!==p.token)return {expired:true}
      if(op==='pageClose'){closePage();return {ok:true}}
      page.last=Date.now()
      if(op==='pageControl'){
        const activePage=page;if(!activePage.guest)changed()
        const report=await activePage.guest.control(p.action,p.value);live(ctx);if(page!==activePage)changed()
        if(!report.tabs.length){closePage();return {report,closed:true}}return {report}
      }
      return {visible:page.guest?.place(pageObscured()?null:p.bounds)===true,report:page.guest?.report()}
    }
    if(op==='text'){
      const a=read(ctx,p.id,p.versionId)
      if(!['text','code'].includes(a.kind))changed()
      const text=decodeArtifactText(a.bytes),segment=textSegment(text,p)
      if(segment.page===1&&!p.query&&['csv','tsv'].includes(a.format)){
        segment.grid=delimitedGrid(text,a.format==='csv'?',':'\t')
      }
      return {preview:checkedPreview({kind:a.kind,format:a.format,...segment},live(ctx).secrets)}
    }
    if(op==='source'){
      if(p.historical===false){const e=entryFor(ctx,p);return {text:decodeArtifactText(e.get(e.entry,false).bytes)}}
      const a=read(ctx,p.id,p.versionId)
      if(a.kind!=='html')changed()
      return {text:decodeArtifactText(a.bytes)}
    }
    const isExplicit=op==='page'||explicit.has(op),usesPreview=op==='page'||previewOps.has(op)
    if(isExplicit&&busy||usesPreview&&inFlight>=3)fail('成果正在处理，请稍候')
    if(isExplicit)busy=true;if(usesPreview)inFlight++
    try{
      if(op==='page')return await startPage(ctx,p)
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
      if(op==='restore'){
        if(a.source!=='generated'||Object.keys(p).length!==2)changed()
        const permission=restoreEpoch()
        const check=()=>{
          const sc=live(ctx)
          if(permission!==restoreEpoch()||!canRestore(sc))fail('项目正在使用或权限已变化，请稍后重试。')
          return sc
        }
        check()
        const file=path.resolve(scope.s.root,a.path)
        const ticket=inspectRestore({destination:file,digest:a.sha256,protectedRoots:protectedRoots()})
        const versions=()=>restoreVersions(scope.db,scope.s,p.id,p.versionId,ticket.currentHash,options(scope))
        const before=versions()
        const confirm=await dialog('showMessageBox',host(),{type:'warning',buttons:['取消','恢复此版本'],defaultId:0,cancelId:0,
          title:'恢复项目文件？',message:'将磁盘上的版本 '+before.from+' 替换为版本 '+before.to,
          detail:file+'\n两个版本均保留在成果历史中。恢复后，原写入记录可能无法直接撤销。'})
        if(confirm.response!==1)return {cancelled:true}
        check()
        const after=versions()
        if(after.from!==before.from||after.to!==before.to||after.target.sha256!==a.sha256||after.target.path!==a.path)changed()
        try{writeArtifactExport(ticket,after.target.bytes)}catch(error){
          if(error?.code==='ARTIFACT_EXPORT_RECOVERY')await dialog('showMessageBox',host(),{type:'warning',buttons:['知道了'],title:'文件发生冲突',message:'原文件已保留在以下位置',detail:error.recoveryPath})
          fail('目标文件或目录已变化，恢复未完成，请核对。')
        }
        onRestore?.()
        return {ok:true}
      }
      if(a.kind==='html'&&op!=='export')fail('请在浏览器中打开网页')
      const preview=op==='export'&&a.kind==='html'?null:await render(ctx,a,page)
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
