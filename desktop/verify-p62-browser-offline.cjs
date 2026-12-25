// Standalone developer-only Electron verification. No fixture injection in the
// installed app; transport seams still validate and pin a synthetic public IP.
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict')
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {pathToFileURL}=require('node:url')
const store=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p62-browser-'))
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-quic')
app.setPath('userData',store);app.setName('Manbo P62 Browser Offline')
app.on('window-all-closed',()=>{})
const deadline=setTimeout(()=>{console.error('live browser acceptance timed out');app.exit(3)},90000)
app.whenReady().then(async()=>{
 const {createLiveBrowserRuntime}=await import(pathToFileURL(path.join(__dirname,'live-browser-runtime.mjs')).href)
 const {createBrowserProxy}=await import(pathToFileURL(path.join(__dirname,'browser-proxy.mjs')).href)
 const seen=[],writes=[];let last,windows=[]
 const host='guide.example.org',base='http://'+host
 const server=http.createServer(async(req,res)=>{
   seen.push({url:req.url,method:req.method,cookie:req.headers.cookie||''})
   if(req.method==='POST'){
     let body='';for await(const c of req)body+=c
     writes.push(body);res.writeHead(200,{'Content-Type':'application/json'});res.end('{"saved":true}');return
   }
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',...(req.url==='/start'?{'Set-Cookie':'guide_session=fixture; Path=/; HttpOnly'}:{})})
   if(req.url==='/sensitive-drawing'){res.end('<h1>Protected board</h1><canvas aria-label="one-time-code" width=100 height=100></canvas>');return}
   if(req.url==='/challenge'){res.end('<h1>请完成安全验证</h1><button>Continue</button>');return}
   if(req.url==='/login'){res.end('<h1>Sign in</h1><label>Password <input type=password></label>');return}
   if(req.url==='/next'){res.end('<h1>下一页</h1><a href="/start">返回</a>');return}
   res.end('<!doctype html><title>Dynamic Guide</title><style>body{font:20px sans-serif;padding:20px}input,button,select{font:inherit;display:block;margin:8px}#lower{margin-top:1000px}</style><h1>交互演示</h1><canvas id="drawing" aria-label="Drawing board" width="220" height="150" style="position:absolute;right:40px;top:100px;border:2px solid black"></canvas><label>Project title <input id="name" type=text></label><label>Theme <select id="theme"><option>Blue</option><option>Green</option></select></label><button id="save">Save local</button><button id="send">Submit project</button><button id="deny">Reject remote change</button><button id="bad">Unsafe submit</button><button id="many">Many updates</button><button id="cancel">Pending change</button><a href="/next">Next guide</a><p id="out">待操作</p><p id=lower>Lower element</p><script>const canvas=document.querySelector("#drawing"),ctx=canvas.getContext("2d");ctx.fillStyle="#d0e8ff";ctx.fillRect(0,0,220,150);window.canvasEvents=[];for(const name of ["pointerdown","mousedown","pointerup","mouseup","click"])canvas.addEventListener(name,e=>{window.canvasEvents.push([name,e.clientX,e.clientY,e.offsetX,e.offsetY]);if(name==="click"){ctx.fillStyle="#e82550";ctx.fillRect(e.offsetX-5,e.offsetY-5,10,10)}});document.querySelector("#save").onclick=e=>{window.buttonCoords=[e.clientX,e.clientY];document.querySelector("#out").textContent="已处理 "+document.querySelector("#name").value+" "+document.querySelector("#theme").value}; const send=async(value)=>{try{await fetch("/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(value)});document.querySelector("#out").textContent="已提交"}catch{document.querySelector("#out").textContent="已阻止"}}; document.querySelector("#send").onclick=()=>send({title:document.querySelector("#name").value}); document.querySelector("#deny").onclick=()=>send({action:"deny"}); document.querySelector("#bad").onclick=()=>send({password:"fixture-secret"}); document.querySelector("#many").onclick=()=>{for(let i=0;i<4;i++)send({action:"item"+i})};document.querySelector("#cancel").onclick=()=>send({action:"pending"});</script>')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 const port=server.address().port
 const proxyFactory=()=>createBrowserProxy({
  resolveHost:async n=>{assert.equal(n,host);return [{address:'93.184.216.34',family:4}]},
  requestHttp:(o,cb)=>{assert.equal(o.hostname,'93.184.216.34');return http.request({...o,hostname:'127.0.0.1',port},cb)}
 })
 class TestGuest extends BrowserWindow{
  constructor(o){super({...o,show:false,webPreferences:{...o.webPreferences,offscreen:true}});last=this;windows.push(this);this.show=()=>{};this.focus=()=>{}}
 }
 const runtime=createLiveBrowserRuntime({BrowserWindow:TestGuest,session,proxyFactory})
 const scope='profile/job',other='profile/other'
 const act=(name,args={},opts={})=>runtime.execute(runtime.prepare(scope,'browser_'+name,args),opts)
 const observe=()=>act('read')
 const ref=async label=>{const rows=(await observe()).elements;const match=rows.find(e=>e.label===label);assert.ok(match,label+' not found: '+JSON.stringify(rows));return match}
 const until=async fn=>{for(let i=0;i<140;i++){if(await fn())return;await new Promise(ok=>setTimeout(ok,50))}throw Error('state timeout')}
 try{
  await act('open',{url:base+'/start'})
  const wc=last.webContents
  assert.equal(await wc.executeJavaScript('typeof require'),'undefined')
  assert.equal(wc.getLastWebPreferences().sandbox,true);assert.equal(wc.getLastWebPreferences().contextIsolation,true)
  assert.equal(wc.session.isPersistent(),false);assert.notEqual(wc.session,session.defaultSession)
  assert.equal(runtime.state(scope).tabs.length,1);assert.equal(runtime.state(other).open,false)
  const input=await ref('Project title');await act('type',{ref:input.ref,text:'Orchid'})
  const select=await ref('Theme Blue Green');const green=select.options.find(o=>o.label==='Green');assert.ok(green)
  await act('select',{ref:select.ref,option:green.ref})
  const click=await ref('Save local');await act('click_at',{ref:click.ref,x:click.rect.x+2,y:click.rect.y+2})
  await until(async()=>/已处理 Orchid Green/.test(await wc.executeJavaScript('document.querySelector("#out").innerText')))
  assert.deepEqual(await wc.executeJavaScript('window.buttonCoords'),[click.rect.x+2,click.rect.y+2])
  const drawing=await ref('Drawing board');assert.equal(drawing.role,'canvas')
  const cx=drawing.rect.x+45,cy=drawing.rect.y+35
  await act('click_at',{ref:drawing.ref,x:cx,y:cy})
  const events=await wc.executeJavaScript('window.canvasEvents')
  assert.deepEqual(events.map(x=>x.slice(0,3)),['pointerdown','mousedown','pointerup','mouseup','click'].map(name=>[name,cx,cy]))
  const [,,,ox,oy]=events.at(-1);assert.ok(ox>0&&oy>0)
  const color=await wc.executeJavaScript('Array.from(document.querySelector("#drawing").getContext("2d").getImageData('+ox+','+oy+',1,1).data)')
  assert.deepEqual(color,[232,37,80,255])
  const again=await ref('Drawing board'),covered=runtime.prepare(scope,'browser_click_at',{ref:again.ref,x:cx,y:cy})
  await wc.executeJavaScript('(()=>{const d=document.createElement("div");d.id="test-cover";d.style.cssText="position:fixed;left:0;top:0;width:100vw;height:100vh;background:transparent;z-index:99999";document.body.append(d)})()')
  await assert.rejects(runtime.execute(covered));assert.equal(await wc.executeJavaScript('window.canvasEvents.length'),5)
  await wc.executeJavaScript('document.querySelector("#test-cover").remove()')
  const moved=await ref('Drawing board'),movePlan=runtime.prepare(scope,'browser_click_at',{ref:moved.ref,x:cx,y:cy})
  await wc.executeJavaScript('document.querySelector("#drawing").style.top="110px"')
  await assert.rejects(runtime.execute(movePlan));assert.equal(await wc.executeJavaScript('window.canvasEvents.length'),5)
  await wc.executeJavaScript('document.querySelector("#drawing").style.top="100px"')
  assert.match((await observe()).text,/Orchid Green/)
  const observed=(await ref('Submit project')),old=runtime.prepare(scope,'browser_click',{ref:observed.ref})
  await observe();await assert.rejects(runtime.execute(old))
  const preview=[]
  await act('click',{ref:(await ref('Submit project')).ref},{approveNetwork:async p=>{preview.push(p);return true}})
  await until(()=>writes.length===1)
  assert.equal(writes[0],'{"title":"Orchid"}');assert.equal(preview[0].url,base+'/save');assert.equal(preview[0].body,writes[0])
  const denied=await act('click',{ref:(await ref('Reject remote change')).ref},{approveNetwork:async()=>false});assert.ok(denied.network.blocked>0);assert.equal(writes.length,1)
  let sensitiveApproval=false
  const bad=await act('click',{ref:(await ref('Unsafe submit')).ref},{approveNetwork:async()=>{sensitiveApproval=true;return true}})
  assert.equal(sensitiveApproval,false);assert.ok(bad.network.blocked>0);assert.equal(writes.length,1)
  // Prove max-three and serialization: four simultaneous fetches are bounded.
  let approvals=0,concurrent=0,maxConcurrent=0
  const many=await act('click',{ref:(await ref('Many updates')).ref},{approveNetwork:async()=>{approvals++;concurrent++;maxConcurrent=Math.max(maxConcurrent,concurrent);await new Promise(r=>setTimeout(r,50));concurrent--;return false}})
  assert.equal(approvals,3);assert.equal(maxConcurrent,1);assert.equal(writes.length,1);assert.ok(many.network.blocked>=4)
  // Cancel a real approval callback when its owning action is aborted.
  const cancelController=new AbortController();let abortSeen=false
  const pending=act('click',{ref:(await ref('Pending change')).ref},{signal:cancelController.signal,approveNetwork:async(_p,{signal})=>{
    await new Promise(ok=>{if(signal.aborted)ok();else {signal.addEventListener('abort',ok,{once:true});cancelController.abort()}});abortSeen=signal.aborted;return true
  }})
  await assert.rejects(pending);await until(()=>abortSeen);assert.equal(writes.length,1)
  let localShot;await until(async()=>{try{localShot=await wc.capturePage();return !localShot.isEmpty()}catch{return false}})
  fs.writeFileSync(path.join(store,'p62-browser-local.png'),localShot.toPNG())
  let img;await until(async()=>{try{img=await act('screenshot');return img.image.base64.length>100}catch{return false}})
  assert.equal(img.image.mimeType,'image/png');assert.ok(img.image.width>500)
  fs.writeFileSync(path.join(store,'p62-browser-dynamic.png'),Buffer.from(img.image.base64,'base64'))
  const staleRef=(await ref('Next guide')).ref
  await act('tab',{action:'new',tab:base+'/next'});await until(()=>!last.webContents.isLoadingMainFrame());assert.equal(runtime.state(scope).tabs.length,2)
  assert.throws(()=>runtime.prepare(scope,'browser_follow',{ref:staleRef}))
  const oldTab=runtime.state(scope).tabs[0].id
  await act('tab',{action:'switch',tab:oldTab});assert.equal(runtime.state(scope).tabs[0].active,true)
  await until(()=>!wc.isLoadingMainFrame());const y0=await wc.executeJavaScript('window.scrollY');await observe();await act('scroll',{direction:'down'});const y1=await wc.executeJavaScript('window.scrollY');assert.ok(y1>y0,'scroll down '+y0+':'+y1);await observe();await act('scroll',{direction:'up'});const y2=await wc.executeJavaScript('window.scrollY');assert.ok(y2<y1,'scroll up '+y1+':'+y2);const before=await ref('Next guide');await act('follow',{ref:before.ref})
  assert.equal(runtime.state(scope).canBack,true)
  await until(()=>!wc.isLoadingMainFrame());await act('back');await until(()=>runtime.state(scope).origin===base&&runtime.state(scope).canForward)
  await runtime.manual(scope,'open',base+'/sensitive-drawing');await until(()=>!wc.isLoadingMainFrame());await assert.rejects(act('read'));await assert.rejects(act('screenshot'));await runtime.manual(scope,'open',base+'/challenge');await until(()=>!wc.isLoadingMainFrame());await assert.rejects(act('read'));await act('request_takeover',{reason:'Please finish sign in'});assert.equal(runtime.state(scope).takeover,true);assert.throws(()=>runtime.prepare(scope,'browser_read'))
  await runtime.manual(scope,'open',base+'/login');assert.equal(runtime.state(scope).takeover,true)
  const result=await runtime.manual(scope,'release');assert.equal(result.takeover,false);assert.ok(result.tabs.length>=1)
  // Public page with cookie retained in isolated partition; no browser/profile data exposed.
  assert.ok(seen.some(x=>x.cookie==='guide_session=fixture'))
  assert.ok(windows.length>=3)
  await assert.rejects(runtime.manual(scope,'open','http://127.0.0.1/private'))
  runtime.reset();assert.equal(runtime.state(scope).open,false)
  console.log(JSON.stringify({result:'P62_LIVE_BROWSER_OK',dom:true,proxy:true,tabs:true,takeover:true,networkApproved:1,networkDenied:7,serialized:3,cancelled:true,postWrites:writes.length,seenRequests:seen.length,scroll:true,captchaBlocked:true,vision:true,canvasCoordinates:true,coveredRejected:true,movedRejected:true,sensitiveCanvasRejected:true,store}))
 }finally{runtime.reset();server.close();clearTimeout(deadline)}
 app.exit(0)
}).catch(e=>{console.error(e);clearTimeout(deadline);app.exit(1)})
