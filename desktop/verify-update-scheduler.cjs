// Actual Electron process + production update scheduler and signed-manifest
// verifier, isolated fake feed. Never contacts the real update domain,
// changes system connectivity, installs anything, or reads a real profile.
const {app,powerMonitor,net}=require('electron')
const {generateKeyPairSync}=require('node:crypto'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os'),{pathToFileURL}=require('node:url')
const root=process.env.MANBO_UPDATE_TIMER_FIXTURE
if(!root||!/^D:[\\/]/i.test(root)||path.dirname(path.resolve(root)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-update-timer-[a-f\d]{32}$/i.test(path.basename(root)))throw Error('Isolated D: timer fixture required')
app.setPath('userData',path.join(root,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const wait=ms=>new Promise(r=>setTimeout(r,ms)),records=[],checks=[]
async function until(fn,label){const end=Date.now()+5000;while(Date.now()<end){if(await fn())return;await wait(10)}throw Error('Timer fixture timeout '+label)}
const pass=x=>{checks.push(x);console.log('UPDATE TIMER PASS '+x)}
;(async()=>{
 await app.whenReady()
 assert.equal(typeof net.isOnline(),'boolean','main Electron OS connectivity API exists')
 const {createUpdateScheduler}=await import(pathToFileURL(path.join(__dirname,'update-scheduler.mjs')).href)
 const {createUpdates}=await import(pathToFileURL(path.join(__dirname,'update-runtime.mjs')).href)
 const {signLatest,releaseTrustFor,artifactFor,bufferHash}=await import(pathToFileURL(path.join(__dirname,'release-manifest.mjs')).href)
 const {TEMPORARY_UPDATE_FEED}=await import(pathToFileURL(path.join(__dirname,'release-policy.mjs')).href)
 const {dump}=require('js-yaml'),{gzipSync}=require('node:zlib')
 const keys=generateKeyPairSync('ed25519'),version='0.22.3'
 const policy={mode:'ed25519',enabled:true,appId:'cloud.manbo.agent',productName:'Manbo Forge',exeName:'Manbo Agent',artifactPrefix:'Manbo-Agent',publicKey:keys.publicKey.export({type:'spki',format:'pem'}),feed:TEMPORARY_UPDATE_FEED,redirectHosts:[]}
 const name=artifactFor(policy.artifactPrefix,version),bytes=Buffer.from('synthetic no installer'),map=gzipSync(Buffer.from('{"files":[]}'))
 const raw=signLatest(Buffer.from(dump({version,files:[{url:name,sha512:bufferHash(bytes),size:bytes.length}],path:name,sha512:bufferHash(bytes),releaseDate:'2026-12-25T00:00:00Z',manboBlockMaps:[{name:name+'.blockmap',sha512:bufferHash(map),size:map.length}],manboTrust:releaseTrustFor(policy)})),keys.privateKey)
 const folder=path.join(root,'verified-floor');fs.mkdirSync(folder)
 let releasePending=null,online=true,hold=false,controllerSignal
 const runtime=createUpdates({app:{isPackaged:true,getVersion:()=>version,getPath:k=>{assert.equal(k,'userData');return folder}},policy,send:async(url,opt)=>{
   assert.equal(url,TEMPORARY_UPDATE_FEED+'latest.yml');assert.equal(opt.method,'GET');assert.equal(opt.credentials,'omit')
   records.push({at:Date.now(),path:'latest.yml'});controllerSignal=opt.signal
   if(hold){return new Promise(resolve=>{releasePending=()=>resolve(new Response(raw))})}
   return new Response(raw)
 }})
 const scheduler=createUpdateScheduler({updates:runtime,enabled:true,online:()=>online,intervalMs:350,pollMs:20,debounceMs:25,minGapMs:30,failureBaseMs:50,failureMaxMs:350})
 const resume=()=>scheduler.resume()
 powerMonitor.on('resume',resume)
 try{
   const started=Date.now();assert.equal(scheduler.start(),true);assert.equal(records.length,0)
   await until(()=>records.length===1&&runtime.view().status==='current','startup signed check')
   await until(()=>records.length>=2&&runtime.view().status==='current','real periodic signed check')
   assert.ok(records[1].at-started>=280);assert.equal(runtime.view().downloadAllowed,false);assert.equal(runtime.view().installAllowed,false)
   pass('real startup without awaiting UI, periodic timer checks canonical signed manifest only')
   online=false
   const offlineCount=records.length;await wait(400);assert.equal(records.length,offlineCount)
   online=true;hold=true
   // Local emitter simulates resume delivery without changing the user's OS.
   assert.equal(powerMonitor.emit('resume'),true);powerMonitor.emit('resume')
   await until(()=>records.length===offlineCount+1&&!!releasePending,'resume/online debounced check')
   for(let n=0;n<4;n++)powerMonitor.emit('resume')
   const manual=scheduler.manualCheck()
   await wait(430);assert.equal(records.length,offlineCount+1,'in-flight check has no duplicate wire')
   assert.equal(runtime.view().status,'checking')
   pass('offline silence, OS resume emitter and polled online transition coalesce; concurrent manual joins in-flight')
   scheduler.stop();powerMonitor.removeListener('resume',resume);runtime.close()
   assert.equal(controllerSignal.aborted,true);assert.equal(runtime.view().checkingAllowed,false)
   releasePending();await manual
   const closedCount=records.length;await wait(420)
   assert.equal(records.length,closedCount);assert.equal(runtime.view().version,undefined)
   pass('shutdown aborts in-flight manifest, removes timers/listener and ignores delayed fake response')
   const disabledRuntime=createUpdates({app:{isPackaged:false,getVersion:()=>version,getPath:()=>folder},policy,send:async()=>{throw Error('disabled fixture attempted request')}})
   const disabled=createUpdateScheduler({updates:disabledRuntime,enabled:false,online:()=>true,intervalMs:30,pollMs:10})
   assert.equal(disabled.start(),false);disabled.resume();await wait(100);disabled.stop();disabledRuntime.close()
   assert.equal(records.length,closedCount)
   pass('unsigned/dev disabled fixture has no automated network or timer work')
 }finally{scheduler.stop();powerMonitor.removeListener('resume',resume);runtime.close();releasePending?.()}
 fs.writeFileSync(path.join(root,'update-timer.json'),JSON.stringify({checks,records,actualNetwork:false},null,2))
 console.log('UPDATE TIMER ELECTRON OK');app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
