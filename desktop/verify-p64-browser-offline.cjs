// Deterministic real Electron regression for P64. Test-owned public hostname
// pinned to a local HTTP fixture. No external network or real account usage.
const {app,BrowserWindow,WebContentsView,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http')
const {pathToFileURL}=require('node:url')
const store=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p64-browser-'))
app.setPath('userData',store);app.setName('Manbo P64 Web Ready Test');app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-quic');app.on('window-all-closed',()=>{})
const timeout=setTimeout(()=>{console.error('P64 offline timeout');app.exit(3)},60000)
app.whenReady().then(async()=>{
 const {createLiveBrowserRuntime}=await import(pathToFileURL(path.join(__dirname,'live-browser-runtime.mjs')).href)
 const {createBrowserProxy}=await import(pathToFileURL(path.join(__dirname,'browser-proxy.mjs')).href)
 const seen=[];let proxies=0,child,cancelAfterFinish=false,revokedAfterFinish=false
 const server=http.createServer((req,res)=>{
   seen.push(req.url)
   assert.equal(req.method,'GET')
   res.writeHead(req.url==='/status'?404:200,{'Content-Type':'text/html; charset=utf-8'})
   res.end('<h1>P64_READY_FIXTURE</h1><p>Page '+req.url+'</p><a href="/next">Next</a>')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 const port=server.address().port,base='http://guide.example.org'
 const owner=new BrowserWindow({show:false,width:1240,height:820,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 await owner.loadURL('data:text/html,<h1>Trusted test host</h1>')
 const controller=new AbortController()
 let runtime
 class CapturedView extends WebContentsView{
  constructor(options){
   super(options);child=this
   this.webContents.on('did-finish-load',()=>{
    const route=new URL(this.webContents.getURL()).pathname
    if(route==='/cancel'){cancelAfterFinish=true;setTimeout(()=>controller.abort(),10)}
    if(route==='/revoke'){revokedAfterFinish=true;setTimeout(()=>runtime.reset(),10)}
   })
  }
 }
 runtime=createLiveBrowserRuntime({BrowserWindow,WebContentsView:CapturedView,session,parent:()=>owner,proxyFactory:()=>{
   proxies++
   return createBrowserProxy({resolveHost:async host=>{assert.equal(host,'guide.example.org');return [{address:'93.184.216.34',family:4}]},
       requestHttp:(o,cb)=>{assert.equal(o.hostname,'93.184.216.34');return http.request({...o,hostname:'127.0.0.1',port},cb)}})
 }})
 const scope='fixture-profile/scope'
 const act=(name,args={},options={})=>runtime.execute(runtime.prepare(scope,'browser_'+name,args),options)
 try{
  const candidate=runtime.prepare(scope,'browser_open',{url:'guide.example.org/path'})
  assert.match(candidate.summary,/https:\/\/guide\.example\.org\/path/);assert.equal(proxies,0);assert.equal(seen.length,0)
  assert.throws(()=>runtime.prepare(scope,'browser_open',{url:'127.0.0.1'}))
  assert.throws(()=>runtime.prepare(scope,'browser_open',{url:'something to search'}))
  runtime.reset();await assert.rejects(runtime.execute(candidate))
  await act('open',{url:base+'/start'})
  // No sleep or polling by test/caller between load and read.
  assert.equal(child.webContents.isLoadingMainFrame(),false)
  assert.match((await act('read')).text,/P64_READY_FIXTURE/)
  const next=(await act('read')).links.find(x=>x.label==='Next');assert.ok(next);await act('follow',{ref:next.ref})
  assert.match((await act('read')).text,/Page \/next/)
  await act('back');assert.match((await act('read')).text,/Page \/start/)
  await act('reload');assert.match((await act('read')).text,/Page \/start/)
  const errorPage=await act('open',{url:base+'/status'});assert.equal(errorPage.httpStatus,404);assert.match(errorPage.notice,/HTTP 404/)
  assert.match((await act('read')).text,/P64_READY_FIXTURE/)
  await assert.rejects(act('open',{url:base+'/cancel'},{signal:controller.signal}))
  assert.equal(cancelAfterFinish,true);assert.equal(controller.signal.aborted,true)
  assert.equal(seen.filter(x=>x==='/cancel').length,1,'cancel never retries')
  const revoked=runtime.prepare(scope,'browser_open',{url:base+'/revoke'})
  await assert.rejects(runtime.execute(revoked));assert.equal(revokedAfterFinish,true);assert.equal(runtime.state(scope).open,false)
  await assert.rejects(runtime.execute(revoked));assert.equal(seen.filter(x=>x==='/revoke').length,1,'scope revocation never retries')
  console.log(JSON.stringify({result:'P64_READY_ELECTRON_OK',immediateRead:true,historyRead:true,reloadRead:true,status404:true,approvedBareSummary:true,cancelAfterFinish,revokedAfterFinish,noRetry:true,proxies,requests:seen.length,store}))
 }finally{runtime.reset();owner.destroy();server.close();clearTimeout(timeout)}
 app.exit(0)
}).catch(e=>{console.error(e);clearTimeout(timeout);app.exit(1)})
