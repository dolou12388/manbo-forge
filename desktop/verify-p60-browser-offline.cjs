// Standalone development-only acceptance runner. Isolated profile + temporary
// HTTP fixture; no switch, exception or injection seam in production runtime.
const {app,BrowserWindow,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),dns=require('node:dns/promises'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const store=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-p60-browser-'))
app.disableHardwareAcceleration();app.setPath('userData',store);app.setName('Manbo Browser Offline Acceptance')
app.on('window-all-closed',()=>{})
const deadline=setTimeout(()=>{console.error('browser acceptance timed out');app.exit(3)},50000)
app.whenReady().then(async()=>{
 const {createBrowserRuntime}=await import(pathToFileURL(path.join(__dirname,'browser-runtime.mjs')).href)
 const seen=[],wire=[];let last,shown=0,changed=0

 const server=http.createServer((req,res)=>{
   wire.push({url:req.url,headers:req.headers,method:req.method})
   if(req.url==='/jump'){res.writeHead(302,{location:'http://127.0.0.1/private'});res.end();return}
   if(req.url==='/assets/reader.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end('body{letter-spacing:.2px}');return}
   if(req.url==='/assets/pic.png'){res.writeHead(200,{'Content-Type':'image/png'});res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT/8AAAAASUVORK5CYII=','base64'));return}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Set-Cookie':'testOnly=u; Path=/'})
   if(req.url==='/guide/contract')res.end('<html><head><title>接口约定</title></head><body><h1>接口约定</h1><p>字段名统一为 userId。</p><a href="/guide/start">返回指南</a></body></html>')
   else res.end('<html><head><title>协同开发指南</title><link rel=stylesheet href="/assets/reader.css"></head><body><main><h1>协同开发指南</h1><p>前端与后端使用同一份接口约定。这里是本机验收用的合成公共页面，无需任何账号。</p><h2>本章内容</h2><ul><li><a href="/guide/contract">阅读接口约定</a></li><li>用相同字段渲染用户信息</li></ul><img src="/assets/pic.png" alt=""><script>window.secretFromPage=1</script><form><input value="fixture-private-input"></form></main></body></html>')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 const port=server.address().port,orig=http.request.bind(http)
 dns.lookup=async(name)=>{assert.match(name,/^(guide|mixed)\.example\.org$/);return name.startsWith('mixed')?[{address:'93.184.216.34',family:4},{address:'127.0.0.1',family:4}]:[{address:'93.184.216.34',family:4}]}
 http.request=(url,opts,cb)=>{
   assert.equal(url.hostname,'guide.example.org');assert.equal(opts.agent,false)
   opts.lookup(url.hostname,{},(e,a,f)=>{assert.equal(e,null);assert.equal(a,'93.184.216.34');assert.equal(f,4);seen.push(a)})
   const local=new URL('http://127.0.0.1:'+port);local.pathname=url.pathname;local.search=url.search
   return orig(local,{method:opts.method,agent:false,signal:opts.signal,headers:opts.headers},cb)
 }
 class HiddenGuest extends BrowserWindow{
   constructor(o){super({...o,parent:undefined,show:false,webPreferences:{...o.webPreferences,offscreen:true}});last=this;this.show=()=>{shown++};this.focus=()=>{}}
 }
 const runtime=createBrowserRuntime({BrowserWindow:HiddenGuest,session,onChange:()=>changed++})
 const s='fixture-profile/session-01',other='fixture-profile/session-02',base='http://guide.example.org'
 const until=async(fn)=>{for(let i=0;i<120;i++){if(await fn())return;await new Promise(ok=>setTimeout(ok,50))}throw Error('state timeout')}
 try{
   const start=runtime.prepare(s,'browser_open',{url:base+'/guide/start'})
   assert.equal((await runtime.execute(start)).origin,base)
   assert.equal(runtime.state(s).open,true);assert.equal(runtime.state(other).open,false)
   const wc=last.webContents;const prefs=wc.getLastWebPreferences()
   assert.equal(prefs.sandbox,true);assert.equal(prefs.contextIsolation,true);assert.equal(prefs.nodeIntegration,false);assert.equal(!!prefs.preload,false)
   assert.notEqual(wc.session,session.defaultSession);assert.equal(wc.session.isPersistent(),false)
   assert.equal(await wc.executeJavaScript('typeof require'), 'undefined')
   assert.equal(await wc.executeJavaScript('typeof window.secretFromPage'),'undefined')
   assert.equal(await wc.executeJavaScript('document.querySelectorAll("form,input,script").length'),0)
   assert.equal((await wc.session.cookies.get({})).length,0)
   assert.throws(()=>runtime.prepare(other,'browser_read',{}))
   let shot;await until(async()=>{try{shot=await wc.capturePage();return !shot.isEmpty()}catch{return false}});fs.writeFileSync(path.join(store,'p60-browser-reader.png'),shot.toPNG())
   const read=await runtime.execute(runtime.prepare(s,'browser_read',{}))
   assert.equal(read.untrusted,true);assert.equal(read.origin,base);assert.match(read.text,/协同开发指南/);assert.equal(read.links.length,1);assert.ok(!read.text.includes('fixture-private-input'))
   assert.equal(read.links[0].label,'阅读接口约定');assert.equal(read.links[0].origin,base);assert.match(read.links[0].ref,/^[a-f0-9-]{36}$/)
   const link=runtime.prepare(s,'browser_follow',{ref:read.links[0].ref});assert.ok(link.summary.includes('/guide/contract'))
   await runtime.execute(link)
   assert.equal(runtime.state(s).canBack,true)
   const contact=await runtime.execute(runtime.prepare(s,'browser_read',{}));assert.match(contact.text,/userId/)
   await assert.rejects(runtime.execute(link))
   assert.throws(()=>runtime.prepare(s,'browser_follow',{ref:read.links[0].ref}))
   const stale=runtime.prepare(s,'browser_read',{})
   await runtime.manual(s,'back');await assert.rejects(runtime.execute(stale))
   assert.equal(runtime.state(s).canForward,true)
   // A real renderer anchor (not tool dispatch) must open inside this guest only.
   await wc.executeJavaScript('document.links[0].click()')
   await until(async()=>/接口约定/.test(await wc.executeJavaScript('document.title'))&&/userId/.test(await wc.executeJavaScript('document.body.innerText')))
   assert.equal((await runtime.execute(runtime.prepare(s,'browser_read',{}))).title,'接口约定')
   await assert.rejects(runtime.manual(s,'open','http://127.0.0.1/secret'))
   const beforeMixed=seen.length;await assert.rejects(runtime.manual(s,'open','http://mixed.example.org/path'));assert.equal(seen.length,beforeMixed)
   await assert.rejects(runtime.manual(s,'open',base+'/jump'));assert.ok(!wire.some(x=>x.url==='/private'))
   assert.ok(wire.every(x=>x.method==='GET'&&!x.headers.cookie&&!x.headers.authorization&&!x.headers.referer))
   assert.ok(wire.some(x=>x.url==='/assets/reader.css'));assert.ok(wire.some(x=>x.url==='/assets/pic.png'))
   const closePlan=runtime.prepare(s,'browser_read',{});await runtime.manual(s,'close');await assert.rejects(runtime.execute(closePlan))
   assert.equal(runtime.state(s).open,false);await until(()=>wc.isDestroyed())
   await runtime.manual(other,'open',base+'/guide/start');assert.equal(runtime.state(other).open,true)
   runtime.reset();assert.equal(runtime.state(other).open,false)
   console.log(JSON.stringify({result:'P60_BROWSER_ELECTRON_OK',partitionIsolated:true,credentialsForwarded:false,readAndFollow:true,manualLink:true,staleRejected:true,dnsPinnedRequests:seen.length,fixtureRequests:wire.length,shown,changed,store}))
 }finally{runtime.reset();server.close();clearTimeout(deadline)}
 app.exit(0)
}).catch(e=>{console.error(e);clearTimeout(deadline);app.exit(1)})
