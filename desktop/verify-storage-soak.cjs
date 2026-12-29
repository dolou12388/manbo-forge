// Test runner, copied over the existing *development-only* P69 fixture in a disposable checkout.
// One long-lived real Electron app and SDK executable. All fixtures synthetic; no provider I/O.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url'),{monitorEventLoopDelay}=require('node:perf_hooks')
const {dialog,session,shell,ipcMain}=require('electron'),{randomUUID,createHash}=require('node:crypto')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms)),J=JSON.stringify
const mib=n=>Math.round(n*10)/10,median=xs=>{const a=[...xs].sort((x,y)=>x-y);return a.length%2?a[a.length>>1]:(a[a.length/2-1]+a[a.length/2])/2}
const digestRows=rows=>{const hash=createHash('sha256')
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v
 for(const row of rows||[])hash.update(JSON.stringify(canonical(row))).update('\n');return hash.digest('hex')}
const visibleDigest=s=>digestRows(s.messages.map(m=>[m.role,m.turnId,m.text,m.runState]))
module.exports=async({win,db,store,action,update,state,app,save,runtimeInfo})=>{
 const run=path.resolve(process.env.FORGE_SOAK_RUN||'.'),mode=process.env.FORGE_SOAK_MODE
 assert.match(run,/^D:\\Manbo-Test-Archive\\soak-[a-f0-9]{32}$/i)
 assert.equal(path.dirname(store).toLowerCase(),path.join(run,'temp').toLowerCase());assert.match(path.basename(store),/^manbo-p3-test-[a-f0-9]{32}$/)
 assert.equal(app.getPath('userData').toLowerCase(),store.toLowerCase());assert.ok(!app.isPackaged&&['smoke','full'].includes(mode))
 const phase=process.env.MANBO_V6_TEST_PHASE,full=mode==='full',idleProbe=process.env.FORGE_SOAK_IDLE_PROBE==='1',key='offline-fixture-key',model='fixture-p74-background'
 const smokeCycles=Number(process.env.FORGE_SOAK_SMOKE_CYCLES||'1');assert.ok(Number.isInteger(smokeCycles)&&smokeCycles>=1&&smokeCycles<=5&&(!full||smokeCycles===1))
 const ms=Date.now(),zero=performance.now(),rounds=[],counts={sent:0,overlaps:0,imports:0,previews:0,backgrounds:0,workerReaps:0,resumes:0,post:0,selectionGuardWaits:0,precommitSummarySamples:0,sendGateWaits:0},sampleFile=path.join(run,'samples.ndjson')
 const note=(kind,rest={})=>fs.appendFileSync(path.join(run,'events.ndjson'),J({at:new Date().toISOString(),kind,...rest})+'\n')
 const atomic=(file,value)=>{const n=path.join(run,file);fs.writeFileSync(n+'.tmp',J(value));fs.renameSync(n+'.tmp',n)}
 win.hide();win.webContents.setBackgroundThrottling(false)
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_,cb)=>cb({cancel:true}))
 shell.openExternal=async()=>{throw Error('No external navigation in soak fixture')}
 dialog.showMessageBox=async()=>({response:0})
 const inspect=id=>db.sessions.find(s=>s.id===id),phaseIsReopen=phase==='p69-context-reopen'
 if(phaseIsReopen){
  const end=JSON.parse(fs.readFileSync(path.join(run,'expected.json'),'utf8'));assert.equal(db.active,end.active)
  global.fetch=async()=>{throw Error('Unrequested network at reopen')}
  const verify=()=>{for(const t of end.sessions){const s=inspect(t.id);assert.ok(s);assert.equal(s.messages.length,t.messages);assert.equal(visibleDigest(s),t.uiHash);assert.equal(digestRows(s.native?.data?.messages),t.nativeHash);assert.equal(s.native?.data?.info?.id||null,t.native);assert.equal((s.studioImages||[]).length,t.images);assert.equal((s.backgroundRuns||[]).length,t.backgrounds);assert.equal(s.messages.at(-1)?.text?.slice(-60),t.last)}}
  verify();await sleep(2500);verify();assert.equal(runtimeInfo(),null);atomic('reopen.json',{verified:end.sessions.length,noNewTurn:true,separateProcess:true,pid:process.pid})
  console.log('FORGE SOAK REOPEN OK');return app.quit()
 }
 assert.equal(phase,'p69-context');assert.equal(db.key,'')
 let status='setup',cycle=0,samples=0,last=Date.now(),maxGap=0,abort=null,mediaGate=null,selectedDir=path.join(run,'workspace-a'),firstId,secondId
 let peakMain=0,peakRender=0,peakApp=0
 const delay=monitorEventLoopDelay({resolution:20});delay.enable()
 function sample(){
  const now=Date.now(),metrics=app.getAppMetrics(),nth=pid=>metrics.find(n=>n.pid===pid),main=nth(process.pid),render=nth(win.webContents.getOSProcessId())
  if(!main||!render)return
  const priv=m=>mib(m.memory.privateBytes/1024),v={at:new Date().toISOString(),elapsedMs:Math.round(performance.now()-zero),state:status,cycle,main:{pid:main.pid,privateMiB:priv(main),cpuPct:main.cpu.percentCPUUsage},renderer:{pid:render.pid,privateMiB:priv(render),cpuPct:render.cpu.percentCPUUsage},appPrivateMiB:mib(metrics.reduce((a,m)=>a+priv(m),0)),currentWorker:runtimeInfo()?.pid||null,loopMaxMs:mib(delay.max/1e6)}
  const f=fs.statfsSync(run);const diskGiB=f.bavail*f.bsize/(1024**3)
  maxGap=Math.max(maxGap,now-last);last=now;samples++
  peakMain=Math.max(peakMain,v.main.privateMiB);peakRender=Math.max(peakRender,v.renderer.privateMiB);peakApp=Math.max(peakApp,v.appPrivateMiB)
  fs.appendFileSync(sampleFile,J(v)+'\n');delay.reset()
  if(maxGap>90000||diskGiB<3||os.freemem()<180*1048576||v.main.privateMiB>1536||v.renderer.privateMiB>1536)abort='Safety or continuity gate: sample gap/low free disk or RAM/excessive memory'
  if(fs.existsSync(path.join(run,'STOP')))abort='Operator requested fixture-only stop'
  atomic('progress.json',{mode,phase:status,cycle,samples,wallSinceStartMs:now-ms,start:new Date(ms).toISOString(),sampleAt:v.at,maxGapMs:maxGap,pids:[main.pid,render.pid,v.currentWorker],counts,peakMiB:{main:peakMain,renderer:peakRender,allElectron:peakApp},abort})
  return v
 }
 const actionReceipts=[],handler=ipcMain._invokeHandlers?.get('action')
 assert.equal(typeof handler,'function','development-only observation requires the existing Electron action handler')
 ipcMain.removeHandler('action')
 ipcMain.handle('action',async function(...args){
  const type=args[1],observable=type==='send'||type==='stopTask',seq=observable?actionReceipts.length:null
  if(observable)actionReceipts.push({type,seq,sessionId:args[3],cycle,phase:status})
  try{
   const result=await handler.apply(this,args)
   if(observable){actionReceipts[seq].received=true;actionReceipts[seq].error=result?.error||null;note('action-result',actionReceipts[seq])}
   return result
  }catch(e){
   if(observable){actionReceipts[seq].received=true;actionReceipts[seq].error=e.message;note('action-result',actionReceipts[seq])}
   throw e
  }
 })
 const interval=setInterval(()=>{try{sample()}catch(e){abort=e.message}},10000)
 const check=()=>{if(abort)throw Error(abort)}
 async function until(fn,name,timeout=60000,period=100){const t=Date.now();while(Date.now()-t<timeout){check();if(await fn())return;await sleep(period)}throw Error(name+' timed out '+J({cycle,status,warning:state().warning,tasks:state().tasks.map(t=>t.id),run:inspect(db.active)?.messages.at(-1)?.runState,err:inspect(db.active)?.messages.at(-1)?.error}))}
 const js=code=>win.webContents.executeJavaScript(code)
 const apply=async(t,v)=>{await action(t,v);update()}
 const {syntheticPair}=await import(pathToFileURL(path.resolve('scripts/p681-fixture-image.mjs')).href)
 const {syntheticDocuments}=await import(pathToFileURL(path.resolve('scripts/p682-fixture-documents.mjs')).href)
 const png=syntheticPair()[0],docs=syntheticDocuments()
 let calls=0
 global.fetch=async(input,o={})=>{
  const u=new URL(input?.url||input);assert.equal(u.origin,'https://api.manbo.cloud')
  if(u.pathname==='/api/pricing')return Response.json({success:true,data:[{model_name:'gpt-image-2',supported_endpoint_types:['image-generation']}],supported_endpoint:{'image-generation':{method:'POST',path:'/v1/images/generations'}}})
  assert.equal(new Headers(o.headers).get('authorization'),'Bearer '+key)
  if(u.pathname==='/v1/models')return Response.json({data:[{id:model,input_modalities:['text','image']},{id:'gpt-image-2'}]})
  if(u.pathname==='/v1/chat/completions'){assert.equal(JSON.parse(o.body).stream,false);return Response.json({choices:[{message:{content:'{"title":"Synthetic soak"}'},finish_reason:'stop'}]})}
  assert.equal(u.pathname,'/v1/images/generations');assert.equal(o.method,'POST');const b=JSON.parse(o.body);assert.equal(b.model,'gpt-image-2');assert.match(b.prompt,/^P74_IMAGE_SOAK_\d+$/);assert.ok(!mediaGate)
  counts.post++;calls++
  await new Promise((resolve,reject)=>{const abort=()=>{mediaGate=null;reject(Error('Pending synthetic image aborted'))};mediaGate=()=>{o.signal?.removeEventListener('abort',abort);mediaGate=null;resolve()};o.signal?.addEventListener('abort',abort,{once:true})})
  return Response.json({data:[{b64_json:png.toString('base64')}]})
 }
 dialog.showOpenDialog=async()=>({filePaths:[selectedDir],canceled:false})
 async function select(id){
  // send() can expose its durable user row before its IPC action (and
  // changing lock) finishes. Only selection, not send, may retry this exact
  // pre-mutation lock rejection. All other errors propagate without retry.
  const before=db.active
  if(before!==id)await until(async()=>{
   try{await apply('select',id);return true}
   catch(e){if(e?.message!=='\u8bf7\u7b49\u5f85\u5f53\u524d\u64cd\u4f5c\u5b8c\u6210'||db.active!==before)throw e;counts.selectionGuardWaits++;return false}
  },'selection admission (durable preceding action)',15000,75)
  await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+J(id)),'bind renderer to session',60000,10)
 }
 async function submit(id,text){
  await select(id);let s=inspect(id),n=s.messages.length
  await until(()=>js('(()=>{const t=document.querySelector(".composer textarea");if(!t||t.disabled)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+J(text)+');t.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'input')
  const submittedBefore=actionReceipts.length
  // A running turn uses the *same* #send selector for STOP. It is not a
  // send button until the committed view has caught up. Click exactly once,
  // and only while current draft, active scope and send affordance agree.
  await until(async()=>{
   const check=await js('(()=>{const b=document.querySelector("#send"),t=document.querySelector(".composer textarea");return {available:!!b&&!b.disabled,stop:!!b?.querySelector(".lucide-square"),arrow:!!b?.querySelector(".lucide-arrow-up"),draftMatches:t?.value==='+J(text)+',scope:document.querySelector(".conversation-stage")?.dataset.dropSession==='+J(id)+',label:b?.getAttribute("aria-label")}})()')
   assert.ok(check.scope,'conversation changed while waiting to send')
   if(check.stop||!check.arrow||!check.available||!check.draftMatches||state().tasks.some(j=>j.id===id)){counts.sendGateWaits++;return false}
   // Recheck and click inside one renderer event loop turn; never click STOP.
   return js('(()=>{const b=document.querySelector("#send"),t=document.querySelector(".composer textarea");if(!b||b.disabled||b.querySelector(".lucide-square")||!b.querySelector(".lucide-arrow-up")||t?.value!=='+J(text)+'||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(id)+')return false;b.click();return true})()')
  },'actual send affordance',15000,40)
  // No message re-send after the one attempted admission, even if outcome
  // is unknown. Log exact existing action result rather than swallowing it.
  await until(()=>actionReceipts.length>submittedBefore,'one actual action invocation',15000,40)
  assert.equal(actionReceipts.length,submittedBefore+1)
  const receipt=actionReceipts[submittedBefore];assert.equal(receipt.type,'send');assert.equal(receipt.sessionId,id)
  await until(()=>receipt.received,'actual action result',15000,40);assert.equal(receipt.error,null,'renderer rejected send')
  await until(()=>s.messages.slice(n).some(m=>m.text===text&&m.role==='user'),'user record')
  assert.equal(s.messages.slice(n).filter(m=>m.text===text&&m.role==='user').length,1,'one user record per UI admission');counts.sent++;return {s,n}
 }
 async function finish(t,text){await until(()=>t.s.messages.slice(t.n).some(m=>m.role==='assistant'&&m.runState==='succeeded'&&m.text===text)&&!state().tasks.some(j=>j.id===t.s.id),'finish '+text)}
 // Exercise the real renderer while both SDK workers and an intercepted
 // background image are active. Only edit a synthetic draft, never send it.
 async function probeInput(){
  await until(()=>js('!!document.querySelector(".mf-draft-tile .mf-thumb .ready canvas")'),'visible image draft',10000,20)
  assert.ok(mediaGate&&[firstId,secondId].every(id=>state().tasks.some(j=>j.id===id)),'missing concurrent load')
  const times=await js(`(async()=>{
    const field=document.querySelector('.composer textarea'),write=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
    if(!field||field.disabled||field.value)throw Error('unexpected draft')
    const samples=[]
    for(let i=1;i<=21;i++){
      const value=i>20?'':'测'.repeat(i),start=performance.now()
      write.call(field,value)
      field.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(ok=>setTimeout(ok,0))
      void document.querySelector('.thread').offsetHeight
      if(!field.isConnected||field.value!==value)throw Error('lost draft')
      if(i<=20)samples.push(performance.now()-start)
      await new Promise(ok=>setTimeout(ok,24))
    }
    return samples
  })()`)
  assert.ok(mediaGate&&[firstId,secondId].every(id=>state().tasks.some(j=>j.id===id)),'probe ran past concurrent window')
  note('draft-layout',{cycle,ms:times.map(mib),p95:mib([...times].sort((a,b)=>a-b)[18])})
 }
 async function media(probe=false){
  const f=docs[cycle%2?5:4];const call=async(group,expr)=>{const v=await js('window.manbo.'+group+'.'+expr);assert.ok(!v?.error,v?.error);return v}
  for(const [g,kind,b] of [['images','mime:"image/png"',png],['documents','name:'+J(f.name),f.bytes]]){
   await call(g,'import('+J(db.active)+',{'+kind+',bytes:Uint8Array.from(atob('+J(b.toString('base64'))+'),c=>c.charCodeAt(0))})')
   const prop=g==='images'?'imageDraft':'documentDraft';await until(()=>state()[prop]?.length===1,'new '+g)
   const id=state()[prop][0].id;const v=await call(g,'preview('+J(db.active)+','+J(id)+(g==='images'?',true':'')+')')
   if(g==='images')assert.ok(v.bytes?.length>0);else assert.match(J(v),/P682_(DOCX|PDF)/)
   if(probe&&g==='images')await probeInput()
   counts.imports++;counts.previews++;await call(g,'draft('+J(db.active)+',[])')
   await until(()=>!state()[prop]?.length,'clear '+g)
  }
 }
 function seed(s,n){const base=Date.now()-n*2000,tag='SYNTHETIC_FORGE_HISTORY_';for(let i=0;i<n;i++){const turnId=randomUUID();for(const role of ['user','assistant'])s.messages.push({id:randomUUID(),turnId,role,text:tag+i+(role==='assistant'?' '+('sample paragraph '+i+' ').repeat(256):''),createdAt:base+i*1000,model,...role==='assistant'?{runState:'succeeded'}:{}})}}
 // Keep both long conversations growing. Rotate only the image origin
 // before its 64-version cap; exercise the rotation in short smoke runs too.
 let imageOrigin
 async function bgBegin(){
  if(!imageOrigin)imageOrigin=firstId
  if((inspect(imageOrigin).studioImages?.length||0)>=(full?48:2)){
   await apply('projectNew',inspect(firstId).projectId)
   await apply('model',model);imageOrigin=db.active
   assert.notEqual(imageOrigin,firstId)
   note('image-origin-rotated',{cycle})
  }
  const before=calls,t=await submit(imageOrigin,'P74_IMAGE_SOAK_'+cycle)
  await until(()=>{
    if(state().approval?.kind==='image_studio')return true
    if(!state().tasks.some(j=>j.id===imageOrigin))throw Error('image request settled before approval at cycle '+cycle)
    return false
  },'paid approval (synthetic)')
  await until(()=>js('(()=>{const b=document.querySelector("#allow");if(!b||b.disabled)return false;b.click();return true})()'),'approval')
  await until(()=>!!mediaGate&&calls===before+1,'single intercepted image');await finish(t,'P74_ORIGIN_RETURN')
  return {id:inspect(imageOrigin).backgroundRuns.find(r=>r.phase==='running').id,origin:imageOrigin}
 }
 async function bgEnd({id,origin}){
  assert.ok(mediaGate);mediaGate();await until(()=>inspect(origin).backgroundRuns.find(r=>r.id===id)?.eventState==='delivered','background completion delivered',60000,10);const s=inspect(origin);assert.equal(s.backgroundRuns.find(r=>r.id===id).phase,'completed');const event=s.backgroundRuns.find(r=>r.id===id).eventId;assert.ok(event);assert.equal(s.messages.filter(m=>m.backgroundEventId===event&&m.text==='P74_SUMMARY_COMPLETED').length,1)
  const precommit={raw:'delivered',stillTask:state().tasks.some(t=>t.id===origin),button:await js('(()=>{const b=document.querySelector("#send");return {stop:!!b?.querySelector(".lucide-square"),label:b?.getAttribute("aria-label"),title:b?.title,css:b?.className,arrow:!!b?.querySelector(".lucide-arrow-up"),disabled:!!b?.disabled}})()')}
  note('summary-precommit-probe',{cycle,...precommit})
  if(precommit.stillTask||precommit.button.stop)counts.precommitSummarySamples++
  await until(()=>!state().tasks.some(t=>t.id===origin),'committed summary settled')
  counts.backgrounds++
 }
 function alive(pid){try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
 try{
  fs.mkdirSync(selectedDir);await apply('login',key);await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
  await apply('imageStudioEnabled',true);await apply('imageStudioRefresh');await apply('imageStudioPreference','gpt-image-2')
  firstId=db.active;await finish(await submit(firstId,'P74_FOLLOW_A_1'),'P74_REPLY_A_1')
  // Fixture seeding only; subsequent writes go through normal app/IPC actions.
  // Retain the native ID instead of fabricating hundreds of historic SDK API calls.
  seed(inspect(firstId),400);update();await save()
  const pid=inspect(firstId).projectId
  for(let i=0;i<3;i++){await apply('projectNew',pid);seed(inspect(db.active),300);await save()}
  await apply('newChat');selectedDir=path.join(run,'workspace-b');fs.mkdirSync(selectedDir);await apply('folder');await apply('model',model);secondId=db.active
  await finish(await submit(secondId,'P74_OTHER_B'),'P74_REPLY_B')
  const incrementalOnDisk=fs.existsSync(path.join(store,'sessions.dat.parts'));note('large-store',{incrementalOnDisk,logicalVisibleRows:2600});if(full)assert.ok(incrementalOnDisk,'4h candidate must exercise actual incremental persistence');const nativeId=id=>inspect(id).native?.data?.info?.id,firstNative=nativeId(firstId),secondNative=nativeId(secondId);assert.ok(firstNative&&secondNative&&firstNative!==secondNative)
  let started=performance.now(),wall=Date.now();note('workload-start',{pid:process.pid,full,seededVisibleRows:2600});sample()
  do{
   check();cycle++;status='active'
   await select(firstId)
   await until(()=>js('!!document.querySelector(".feed")&&document.querySelectorAll(".thread [data-message-index]").length>=20'),'mounted long-history rows')
   await js('(()=>{const e=document.querySelector(".feed");e.scrollTop=0;return true})()');await sleep(200)
   await js('(()=>{const e=document.querySelector(".feed");e.scrollTop=e.scrollHeight;return true})()')
   const probe=cycle===1
   const pendingImage=probe?await bgBegin():null
   if(!probe)await media()
   const a=await submit(firstId,'P74_BUSY_A'),b=await submit(secondId,'P74_BUSY_A')
   assert.ok(state().tasks.some(t=>t.id===firstId)&&state().tasks.some(t=>t.id===secondId),'two simultaneous foreground streams')
   counts.overlaps++;sample()
   if(probe){
    const start=performance.now()
    await select(firstId)
    assert.ok(await js('!!document.querySelector(".composer textarea:not(:disabled)")&&document.querySelector(".thread").offsetHeight>0'))
    note('switch-under-load',{cycle,ms:mib(performance.now()-start)})
    await media(true)
   }
   await Promise.all([finish(a,'P74_BUSY_A_COMPLETED'),finish(b,'P74_BUSY_A_COMPLETED')])
   const background=pendingImage||await bgBegin()
   const probeCycle=idleProbe&&cycle%4===1,keepBG=(full||probeCycle)&&cycle%4===1
   if(!keepBG)await bgEnd(background)
   await finish(await submit(firstId,'P74_FOLLOW_A_1'),'P74_REPLY_A_1')
   const prior=runtimeInfo();assert.ok(prior?.pid);const idleStart=Date.now()
   if(full||probeCycle){
    status='idle-reclaim';await until(()=>!runtimeInfo()&&!alive(prior.pid),'real worker idle retirement',202000,400)
    const elapsed=Date.now()-idleStart;assert.ok(elapsed>=168000&&elapsed<202000);counts.workerReaps++
    if(keepBG){assert.ok(mediaGate);assert.equal(inspect(background.origin).backgroundRuns.find(r=>r.id===background.id).phase,'running');await bgEnd(background)}
    status='idle-baseline'
    // Summary may itself start a transient worker, so comparisons use only ordinary idle cycles.
    if(!keepBG){await sleep(10000);const x=sample();rounds.push({h:(Date.now()-wall)/3600000,mem:mib(x.main.privateMiB+x.renderer.privateMiB),cycle})}
    note('real-idle',{cycle,elapsed,backgroundSpannedRetirement:keepBG})
   }
   status='resume';await finish(await submit(firstId,'P74_FOLLOW_A_2'),'P74_REPLY_A_2')
   if(full||probeCycle){assert.notEqual(runtimeInfo()?.pid,prior.pid);counts.resumes++}
   assert.equal(nativeId(firstId),firstNative);assert.equal(nativeId(secondId),secondNative);assert.ok(inspect(firstId).native.data.messages.some(m=>m.type==='user'&&J(m).includes('P74_FOLLOW_A_1')),'old native user retained after worker churn');assert.ok(inspect(secondId).native.data.messages.some(m=>m.type==='user'&&J(m).includes('P74_OTHER_B')),'other workspace history retained')
   note('workload-cycle',{cycle,counts:{...counts}})
  }while(full?performance.now()-started<4*3600*1000:cycle<smokeCycles)
  status='validating';sample();clearInterval(interval);check()
  const actual=performance.now()-started,real=Date.now()-wall; if(idleProbe){assert.equal(counts.workerReaps,Math.ceil(smokeCycles/4));assert.equal(counts.resumes,Math.ceil(smokeCycles/4))}
  let trend=null
  if(full){
   assert.ok(Math.min(actual,real)>=4*3600*1000);assert.ok(rounds.length>=15&&counts.workerReaps>=20)
   const n=Math.max(3,Math.floor(rounds.length/4)),head=rounds.slice(1,1+n),tail=rounds.slice(-n),lo=median(head.map(x=>x.mem)),hi=median(tail.map(x=>x.mem)),hours=median(tail.map(x=>x.h))-median(head.map(x=>x.h))
   trend={earlyMedianMiB:lo,lateMedianMiB:hi,deltaMiB:mib(hi-lo),slopeMiBPerHour:mib((hi-lo)/hours),limitDeltaMiB:96,limitSlopeMiBPerHour:32}
  }
  const metricRows=fs.readFileSync(sampleFile,'utf8').trim().split('\n').map(s=>JSON.parse(s))
  const summarize=x=>{const a=x.filter(Number.isFinite).sort((x,y)=>x-y);return a.length?{samples:a.length,median:mib(median(a)),p95:mib(a[Math.min(a.length-1,Math.ceil(a.length*.95)-1)]),max:mib(a.at(-1))}:null}
  const cpu={};for(const group of ['active','idle']){const m=metricRows.filter(r=>r.state.startsWith('idle')===(group==='idle'));cpu[group]={mainPct:summarize(m.map(r=>r.main.cpuPct)),rendererPct:summarize(m.map(r=>r.renderer.cpuPct)),maxIntervalMs:summarize(m.map(r=>r.loopMaxMs))}}
  const out={mode,idleProbe,smokeCycles,cpu,incrementalOnDisk,actualMs:Math.round(actual),realElapsedMs:real,cycles:cycle,maxSampleGapMs:maxGap,samples,counts,trend,rounds,peakMiB:{main:peakMain,renderer:peakRender,allElectron:peakApp},conditions:'no forced GC; same Electron main+renderer; worker retirement wallclock 3 min; separate OS worker samples; bounded synthetic long UI histories; SDK history grows by real fixture turns'}
  atomic('metrics.json',out)
  if(full)assert.ok(trend.deltaMiB<=96&&trend.slopeMiBPerHour<=32,'idle memory trend gate exceeded: '+J(trend))
  await save();atomic('expected.json',{active:db.active,sessions:db.sessions.map(s=>({id:s.id,messages:s.messages.length,uiHash:visibleDigest(s),nativeHash:digestRows(s.native?.data?.messages),native:s.native?.data?.info?.id||null,images:s.studioImages?.length||0,backgrounds:s.backgroundRuns?.length||0,last:s.messages.at(-1)?.text?.slice(-60)}))})
  note('workload-finished',{mode,cycles:cycle});console.log('FORGE SOAK PRIMARY OK');app.quit()
 }catch(e){clearInterval(interval);note('failure',{reason:String(e.stack||e)});throw e}finally{clearInterval(interval);delay.disable()}
}
