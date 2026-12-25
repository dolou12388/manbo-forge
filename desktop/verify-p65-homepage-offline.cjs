// Isolated true Chromium HTTPS test. The test-only proxy maps a validated
// synthetic public IP to a random loopback TLS server. Trust only this
// generated fixture certificate fingerprint for fixture hostnames, never
// any public site or the production browser partition.
const {app,BrowserWindow,WebContentsView,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),https=require('node:https'),net=require('node:net'),{X509Certificate}=require('node:crypto')
const {pathToFileURL}=require('node:url')
const store=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p65-homepage-'))
app.setPath('userData',store);app.setName('Manbo P65 Public Homepage Test');app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-quic');app.on('window-all-closed',()=>{})
const timer=setTimeout(()=>{console.error('P65 offline timeout');app.exit(3)},65000)
app.whenReady().then(async()=>{
 const {createLiveBrowserRuntime}=await import(pathToFileURL(path.join(__dirname,'live-browser-runtime.mjs')).href)
 const {createBrowserProxy}=await import(pathToFileURL(path.join(__dirname,'browser-proxy.mjs')).href)
 const {InteractionBroker}=await import(pathToFileURL(path.join(__dirname,'interaction-broker.mjs')).href)
 const {key,cert}=require('./verify-tls-fixture.cjs').fixtureCertificate(),fingerprint=new X509Certificate(cert).fingerprint256
 const seen=[],dnsSeen=[],publicBase='https://manbo.cloud/',otherBase='https://guide.example.org/'
 const html='<!doctype html><h1>Manbo readonly home fixture</h1><div id="public"></div><div id="status"></div><script src="/static/js/redirect.js"></script><script src="/static/js/redirect-local.js"></script><script>const root=document.querySelector("#public").attachShadow({mode:"open"});root.innerHTML="<h2>公开首页展示内容</h2><p>PUBLIC_SHADOW_FIXTURE</p><p hidden>HIDDEN_FIXTURE</p><input type=text value=PRIVATE_FIXTURE>";document.cookie="clientFixture=secret"; const tries=[fetch("/api/status",{headers:{authorization:"Bearer fixture","X-API-Key":"fixture","New-Api-User":"fixture"}}).then(x=>x.json()),fetch("/api/home_page_content").then(x=>x.json()),fetch("/api/setup?t="+Date.now()),fetch("/api/notice"),fetch("/api/status",{method:"POST",body:"bad"}),fetch("/api/user/self"),fetch("/api/status?token=bad"),fetch("https://api.manbo.cloud/logo.png"),fetch("https://guide.example.org/forbidden")];Promise.allSettled(tries).then(a=>{document.querySelector("#status").textContent="PUBLIC_GETS_READY";window.fixtureSettled=a.map(x=>x.status)})</script>'
 const server=https.createServer({key,cert},(req,res)=>{
   seen.push({host:req.headers.host,url:req.url,method:req.method,auth:!!req.headers.authorization,cookie:!!req.headers.cookie,proxyAuth:!!req.headers['proxy-authorization'],apiKey:!!req.headers['x-api-key'],userHeader:!!req.headers['new-api-user']})
   if(req.headers.host==='guide.example.org'){
     res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<h1>ordinary public fixture</h1><script>fetch("https://manbo.cloud/api/status").catch(()=>{});</script>');return
   }
   if(req.url==='/static/js/redirect.js'){res.writeHead(302,{location:'https://api.manbo.cloud/invalid.js'});res.end();return}
   if(req.url==='/static/js/redirect-local.js'){res.writeHead(302,{location:'/api/user/self'});res.end();return}
   if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Set-Cookie':'serverFixture=secret; HttpOnly; Path=/'});res.end(html);return}
   if(['/api/status','/api/home_page_content','/api/notice'].includes(req.url)||/^\/api\/setup\?t=\d{13}$/.test(req.url)){
     res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'serverFixture=secret; HttpOnly; Path=/'});res.end('{"success":true,"data":"public fixture"}');return
   }
   res.writeHead(404);res.end()
 })
 server.on('tlsClientError',()=>{})
 const port=await new Promise(ok=>server.listen(0,'127.0.0.1',()=>ok(server.address().port)))
 const owner=new BrowserWindow({show:false,width:1240,height:820,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 await owner.loadURL('data:text/html,<h1>trusted host fixture</h1>')
 let child,proxyStarts=0,partition
 class CaptureView extends WebContentsView{constructor(opts){super(opts);child=this}}
 const scopedSession={fromPartition(name,options){
   const s=session.fromPartition(name,options);partition=s
   s.setCertificateVerifyProc((r,cb)=>{
     let ok=false
     try{ok=['manbo.cloud','guide.example.org'].includes(r.hostname)&&new X509Certificate(r.certificate.data).fingerprint256===fingerprint}catch{}
     cb(ok?0:-3)
   })
   return s
 }}
 const runtime=createLiveBrowserRuntime({BrowserWindow,WebContentsView:CaptureView,session:scopedSession,parent:()=>owner,proxyFactory:()=>{
   proxyStarts++
   return createBrowserProxy({resolveHost:async host=>{dnsSeen.push(host);assert.ok(['manbo.cloud','guide.example.org'].includes(host));return [{address:'93.184.216.34',family:4}]},connectSocket:o=>{assert.equal(o.host,'93.184.216.34');assert.equal(o.port,443);return net.connect({...o,host:'127.0.0.1',port})}})
 }})
 const scope='user/request',broker=new InteractionBroker(runtime,{status:()=>({selected:false}),clearAll(){}}),act=(name,args={})=>runtime.execute(runtime.prepare(scope,'browser_'+name,args))
 const until=async f=>{for(let i=0;i<100;i++){if(await f())return;await new Promise(r=>setTimeout(r,25))}throw Error('test state timeout')}
 try{
   const admission=broker.admission(scope)
   assert.equal(admission.browser,true)
   const deniedPlan=await broker.prepare(admission,scope,'browser_open',{url:'https://manbo.cloud'})
   assert.equal(deniedPlan.kind,'browser');assert.equal(deniedPlan.title,'打开网页')
   assert.ok(deniedPlan.detail.includes('https://manbo.cloud/'));assert.match(deniedPlan.detail,/公开首页只读/)
   await assert.rejects(broker.execute(deniedPlan,{approved:false,scope}))
   assert.equal(proxyStarts,0);assert.equal(seen.length,0);assert.equal(child,undefined)
   broker.setPolicy(false)
   await assert.rejects(broker.prepare(broker.admission(scope),scope,'browser_open',{url:'https://manbo.cloud'}))
   broker.setPolicy(true)
   const approved=runtime.prepare(scope,'browser_open',{url:'manbo.cloud'});assert.ok(approved.summary.includes('https://manbo.cloud/'))
   assert.equal(seen.length,0);assert.equal(proxyStarts,0)
   for(const url of ['https://api.manbo.cloud/','https://manbo.cloud/login','https://manbo.cloud/api/setup','https://manbo.cloud/console'])assert.throws(()=>runtime.prepare(scope,'browser_open',{url}))
   await act('open',{url:otherBase})
   await new Promise(r=>setTimeout(r,250));assert.equal(seen.filter(x=>x.host==='manbo.cloud').length,0,'ordinary guest did not acquire homepage access')
   const ordinary=child
   const exact=await broker.prepare(broker.admission(scope),scope,'browser_open',{url:publicBase});assert.equal(exact.kind,'browser');assert.match(exact.detail,/https:\/\/manbo\.cloud\//);await broker.execute(exact,{approved:true,scope});assert.notEqual(ordinary,child);assert.equal(runtime.state(scope).tabs.length,2)
   await until(()=>child.webContents.executeJavaScript('!!window.fixtureSettled'))
   runtime.setViewport(scope,{visible:true,x:660,y:100,width:520,height:580})
   const read=await act('read');assert.match(read.text,/PUBLIC_SHADOW_FIXTURE/);assert.ok(!read.text.includes('HIDDEN_FIXTURE'));assert.ok(!read.text.includes('PRIVATE_FIXTURE'))
   for(const [name,args] of [['request_takeover',{reason:'test'}],['type',{ref:'r',text:'test'}],['select',{ref:'r',option:'o'}],['click',{ref:'r'}]])assert.throws(()=>runtime.prepare(scope,'browser_'+name,args))
   await assert.rejects(runtime.manual(scope,'takeover'))
   const requests=seen.filter(x=>x.host==='manbo.cloud')
   assert.ok(requests.some(x=>x.url==='/api/status'))
   assert.ok(requests.some(x=>x.url==='/api/home_page_content'))
   assert.ok(requests.some(x=>x.url==='/static/js/redirect.js'))
   assert.ok(requests.some(x=>x.url==='/static/js/redirect-local.js'))
   assert.ok(requests.every(x=>x.method==='GET'&&!x.auth&&!x.cookie&&!x.proxyAuth&&!x.apiKey&&!x.userHeader))
   assert.ok(!requests.some(x=>x.url.includes('/api/user')||x.url.includes('token=')))
   assert.ok(!seen.some(x=>x.url==='/forbidden'))
   assert.ok(!dnsSeen.includes('api.manbo.cloud'))
   assert.ok(!(await partition.cookies.get({url:publicBase})).some(x=>x.name==='serverFixture'))
   runtime.reset();assert.equal(runtime.state(scope).open,false)
   console.log(JSON.stringify({result:'P65_HOMEPAGE_POLICY_ELECTRON_OK',ordinaryDenied:true,dedicatedGuest:true,visibleShadowRead:true,hiddenAndInputValuesOmitted:true,networkWritesBlocked:true,redirectsBlocked:true,authAndCookieOutboundStripped:true,serverCookiesBlocked:true,ownGatewayNeverDialed:true,exactBrokerApprovalDescriptor:true,deniedBrokerZeroNetwork:true,approvedBrokerExecuted:true,globalDenyPreserved:true,requests:requests.length,proxyStarts,store}))
 }finally{runtime.reset();owner.destroy();server.closeAllConnections?.();server.close();clearTimeout(timer)}
 app.exit(0)
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)})
