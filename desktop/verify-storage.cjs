// Isolated Electron profile. Only synthetic records and generated benchmark pixels.
const {app,BrowserWindow,ipcMain,nativeImage,safeStorage,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const dir=process.env.FORGE_STORAGE_TEST,baseline=process.env.FORGE_STORAGE_BASELINE==='1'
assert.match(path.basename(dir),/^forge-storage-[a-f0-9]{32}$/)
assert.equal(path.dirname(dir),path.resolve(require('node:os').tmpdir()))
app.setPath('userData',path.join(dir,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
const sleep=n=>new Promise(r=>setTimeout(r,n))
const result={baseline}
async function measureSaves(){
 const db={sessions:Array.from({length:12},(_,i)=>({id:i,body:'x'.repeat(2800000)}))}
 const file=path.join(dir,'fixture.dat')
 assert.ok(await safeStorage.isAsyncEncryptionAvailable())
 let writes=0,queued=0,peak=0,ms=0,tail=Promise.resolve()
 function save(){
   const start=performance.now(),snapshot=JSON.stringify(db)
   ms+=performance.now()-start
   queued+=snapshot.length;peak=Math.max(peak,queued)
   tail=tail.then(async()=>{
     const data=await safeStorage.encryptStringAsync(snapshot)
     fs.writeFileSync(file+'.tmp',data)
     fs.renameSync(file+'.tmp',file)
     writes++;queued-=snapshot.length
   })
   return tail
 }
 const jobs=db.sessions.slice(0,3)
 const lag=require('node:perf_hooks').monitorEventLoopDelay({resolution:10})
 lag.enable()
 const progress=baseline?null:(await import('./progress-save.mjs')).progressSaves(save,()=>true)
 for(const job of jobs){
   job.answer='new '+job.id
   if(baseline)setTimeout(save,1200)
   else progress.mark(job,'text')
 }
 await sleep(1450);await tail
 await sleep(25);lag.disable()
 result.maxLoopIntervalMs=+(lag.max/1e6).toFixed(1)
 const data=JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(file))).result)
 for(const job of jobs)assert.equal(data.sessions[job.id].answer,job.answer)
 assert.equal(writes,baseline?3:1)
 Object.assign(result,{writes,serializedMs:+ms.toFixed(1),peakQueuedMiB:+(peak/1048576).toFixed(2)})
}
async function gallery(){
 const rows=Array.from({length:120},(_,i)=>({sessionId:'s',versionId:String(i),id:i,createdAt:1700000000000,title:'sample '+i,size:1000}))
 const pixels=Buffer.alloc(320*320*4)
 let seed=17
 for(let i=0;i<pixels.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=seed>>>24}
 for(let i=3;i<pixels.length;i+=4)pixels[i]=255
 const image=nativeImage.createFromBitmap(pixels,{width:320,height:320})
 const jpeg=image.toJPEG(84),data='data:image/jpeg;base64,'+jpeg.toString('base64')
 const cache=baseline?new Map():(await import('./thumbnail-cache.mjs')).thumbnailCache()
 let launched=0,running=0,peak=0,reads=0
 ipcMain.handle('fixture',async(_,op,sid,selector)=>{
   if(op==='list')return {rows}
   assert.equal(sid,'fixture')
   assert.ok(['preview','thumb'].includes(op))
   launched++
   const id=selector.versionId,hit=cache.get(id)
   if(hit)return hit
   reads++;peak=Math.max(peak,++running)
   await sleep(12);running--
   const value=baseline?{url:data.replace('image/jpeg;', 'image/jpeg;id='+id+';'),width:320,height:320}:{bytes:new Uint8Array(jpeg)}
   if(baseline&&cache.size>=96)cache.delete(cache.keys().next().value)
   cache.set(id,value)
   return value
 })
 fs.writeFileSync(path.join(dir,'preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{media:(...a)=>ipcRenderer.invoke('fixture',...a)})")
 fs.writeFileSync(path.join(dir,'index.html'),'<link rel="stylesheet" href="style.css"><style>#root,.mg{height:100vh;width:100vw}</style><div id="root"></div><script src="ui.js"></script>')
 const win=new BrowserWindow({show:false,width:1024,height:720,webPreferences:{preload:path.join(dir,'preload.cjs'),sandbox:true,backgroundThrottling:false}})
 const js=s=>win.webContents.executeJavaScript(s)
 win.webContents.on('console-message',e=>{if(e.level==='error')console.error(e.message)})
 await win.loadFile(path.join(dir,'index.html'))
 await sleep(600)
 const sample=()=>{
   const metrics=app.getAppMetrics()
   const privateMiB=pid=>+(metrics.find(m=>m.pid===pid).memory.privateBytes/1024).toFixed(1)
   return {main:privateMiB(process.pid),renderer:privateMiB(win.webContents.getOSProcessId()),entries:cache.size}
 }
 result.startMiB=sample()
 const tag=baseline?'img':'canvas:not([hidden])'
 const count=()=>js(`document.querySelectorAll(".mg-tile ${tag}").length`)
 const visible=position=>js(`(()=>{const e=document.querySelector(".mg-card:${position}-child ${tag}");return !!(e&&(e.naturalWidth||e.tagName==="CANVAS"&&e.width&&e.getContext("2d").getImageData(0,0,1,1).data[3]))})()`)
 const initial=await count();assert.ok(initial>0)
 const max=await js('document.querySelector(".mg-scroll").scrollHeight')
 for(let y=0;y<max;y+=480){await js('document.querySelector(".mg-scroll").scrollTop='+y);await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});await sleep(200)}
 await sleep(1200)
 const mounted=await count()
 result.bottomMiB=sample()
 const cacheBytes=baseline?[...cache.values()].reduce((sum,v)=>sum+v.url.length,0):cache.bytes
 Object.assign(result,{cacheBytes,entries:cache.size,readsAtBottom:reads})
 if(!baseline)assert.ok(cacheBytes<=2097152&&cache.size<=48)
 assert.ok(await visible('last'))
 if(!baseline)assert.ok(await js('Array.from(document.querySelectorAll(".mg-tile canvas[hidden]")).every(c=>!c.width&&!c.height)'))
 await js('document.querySelector(".mg-scroll").scrollTop=0')
 await sleep(1200)
 assert.ok(await visible('first'))
 if(!baseline){assert.ok(mounted<40);assert.ok(peak<=3)}
 Object.assign(result,{initial,mounted,peakConcurrent:peak,requests:launched,reads,thumbnailBytes:baseline?data.length:jpeg.length})
 result.backMiB=sample()
 if(process.env.FORGE_STORAGE_IDLE==='1'){
   await sleep(62000)
   result.idleMiB=sample()
   assert.equal(cache.size,baseline?96:0)
 }
 win.destroy()
}
;(async()=>{
 await app.whenReady()
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
 await measureSaves();await gallery()
 fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(result,null,2))
 console.log(JSON.stringify(result));app.quit()
})().catch(e=>{console.error(e);app.exit(1)})
