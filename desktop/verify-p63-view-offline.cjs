// Real installed-style Chromium guest, no unrelated desktop capture.
const {app,BrowserWindow,WebContentsView,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'),http=require('node:http')
const store=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p63-view-'))
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-quic');app.setPath('userData',store);app.setName('Manbo P63 Embedded View Offline')
app.on('window-all-closed',()=>{})
const deadline=setTimeout(()=>{console.error('P63_VIEW timeout');app.exit(3)},60000)
app.whenReady().then(async()=>{
 const {createLiveBrowserRuntime}=await import(pathToFileURL(path.join(__dirname,'live-browser-runtime.mjs')).href)
 const {createBrowserProxy}=await import(pathToFileURL(path.join(__dirname,'browser-proxy.mjs')).href)
 let wire=0,proxyStarts=0
 const server=http.createServer((req,res)=>{wire++;res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<h1>P63_EMBEDDED_WEBPAGE</h1><button onclick="document.querySelector(\'h1\').innerText=\'P63_CLICKED\'">Click</button>')})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const port=server.address().port
 const owner=new BrowserWindow({show:false,width:1240,height:820,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 await owner.loadURL('data:text/html,<h1>Trusted host</h1>')
 let child
 class CaptureView extends WebContentsView{constructor(o){super(o);child=this}}
 const runtime=createLiveBrowserRuntime({BrowserWindow,WebContentsView:CaptureView,session,parent:()=>owner,proxyFactory:()=>{
   proxyStarts++
   return createBrowserProxy({resolveHost:async n=>{assert.equal(n,'guide.example.org');return [{address:'93.184.216.34',family:4}]},requestHttp:(o,cb)=>{assert.equal(o.hostname,'93.184.216.34');return http.request({...o,hostname:'127.0.0.1',port},cb)}})
 }})
 const scope='session/test',other='session/other',act=(name,args={})=>runtime.execute(runtime.prepare(scope,'browser_'+name,args))
 const valid={visible:true,x:680,y:120,width:480,height:570}
 try{
  assert.equal(runtime.state(scope).embedded,true);assert.equal(runtime.state(scope).open,false)
  const denied=runtime.prepare(scope,'browser_open',{url:'http://guide.example.org/'})
  assert.equal(proxyStarts,0);assert.equal(wire,0);assert.equal(child,undefined)
  runtime.reset();await assert.rejects(runtime.execute(denied))
  await act('open',{url:'http://guide.example.org/'})
  assert.equal(proxyStarts,1);assert.ok(wire>0)
  assert.equal(runtime.state(scope).visible,true);assert.equal(runtime.state(scope).nativeVisible,false)
  assert.ok(owner.contentView.children.includes(child))
  assert.equal(child.webContents.getLastWebPreferences().sandbox,true)
  assert.equal(child.webContents.getLastWebPreferences().nodeIntegration,false)
  assert.equal(child.webContents.session.isPersistent(),false)
  const guest=child.webContents
  assert.equal(await guest.executeJavaScript('typeof require'),'undefined')
  const invalid=[
    {visible:true,x:0,y:0,width:1240,height:824},
    {visible:true,x:120,y:100,width:480,height:570},
    {visible:true,x:680,y:0,width:480,height:570},
    {visible:true,x:680,y:120,width:900,height:570}
  ]
  for(const value of invalid){runtime.setViewport(scope,value);assert.equal(runtime.state(scope).nativeVisible,false)}
  runtime.setViewport(other,valid);assert.equal(runtime.state(scope).nativeVisible,false)
  runtime.setViewport(scope,valid);console.log('VIEW_DEBUG',JSON.stringify({owner:owner.getContentBounds(),view:child.getBounds(),shown:child.getVisible(),state:runtime.state(scope)}));assert.equal(runtime.state(scope).nativeVisible,true);assert.deepEqual(child.getBounds(),{x:680,y:120,width:480,height:570})
  // A trusted modal/approval blocks even a perfectly valid rectangle.
  const initialEpoch=runtime.state(scope).viewportEpoch;runtime.setObscured(true);assert.equal(runtime.state(scope).nativeVisible,false);assert.equal(runtime.state(scope).hostObscured,true);assert.ok(runtime.state(scope).viewportEpoch>initialEpoch)
  runtime.setViewport(scope,valid);assert.equal(runtime.state(scope).nativeVisible,false)
  runtime.setObscured(false);assert.equal(runtime.state(scope).nativeVisible,false);assert.equal(runtime.state(scope).hostObscured,false);assert.ok(runtime.state(scope).viewportEpoch>=initialEpoch+2)
  runtime.setViewport(scope,valid);assert.equal(runtime.state(scope).nativeVisible,true)
  const p=await act('read');assert.match(p.text,/P63_EMBEDDED_WEBPAGE/)
  const btn=p.elements.find(x=>x.label==='Click');await act('click',{ref:btn.ref});assert.equal(await guest.executeJavaScript('document.querySelector("h1").innerText'),'P63_CLICKED')
  await runtime.manual(scope,'hide');assert.equal(runtime.state(scope).visible,false);assert.equal(runtime.state(scope).nativeVisible,false)
  assert.equal(runtime.state(scope).open,true);assert.equal(child.webContents,guest)
  await runtime.manual(scope,'focus');assert.equal(runtime.state(scope).visible,true);assert.equal(runtime.state(scope).nativeVisible,true)
  assert.equal(await guest.executeJavaScript('document.querySelector("h1").innerText'),'P63_CLICKED')
  await runtime.manual(scope,'hide')
  await act('open',{url:'http://guide.example.org/next'})
  assert.equal(runtime.state(scope).visible,false,'navigation must respect a collapsed panel')
  assert.equal(runtime.state(scope).nativeVisible,false)
  await runtime.manual(scope,'focus')
  owner.setSize(850,700);runtime.setViewport(scope,{visible:true,x:0,y:100,width:780,height:520})
  assert.equal(runtime.state(scope).nativeVisible,true);assert.deepEqual(child.getBounds(),{x:0,y:100,width:780,height:520})
  runtime.setObscured(true);assert.equal(runtime.state(scope).nativeVisible,false);assert.equal(runtime.state(scope).hostObscured,true)
  runtime.reset();assert.equal(runtime.state(scope).open,false);assert.ok(!owner.contentView.children.includes(child))
  console.log(JSON.stringify({result:'P63_VIEW_OK',native:true,invalidBoundsBlocked:invalid.length,scopeBlocked:true,modalBlocked:true,hostEpochChanged:true,narrow:true,lazy:true,guestPreservedOnHide:true,interactive:true,storageIsolated:true,proxyStarts,wire,store}))
 }finally{runtime.reset();owner.destroy();server.close();clearTimeout(deadline)}
 app.exit(0)
}).catch(e=>{console.error(e);clearTimeout(deadline);app.exit(1)})
