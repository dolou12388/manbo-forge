// P77.2H local HTML acceptance. Disposable assets only. No external services or account.
'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {nativeImage}=require('electron')
const workbench='工作台 演示.html', nextPage='客户记录.htm'
// Tiny test-only TTF: synthetic U+0041 triangle (FontBuilder), no system font dependency.
const triangle='AAEAAAAKAIAAAwAgT1MvMkE4QkEAAAEoAAAAYGNtYXAADACUAAABkAAAADRnbHlmAl85dQAAAcwAAAAaaGVhZDCHBWYAAACsAAAANmhoZWEFmAIAAAAA5AAAACRobXR4AuQAKAAAAYgAAAAGbG9jYQANAAAAAAHEAAAABm1heHAABAAFAAABCAAAACBuYW1lIQrPOQAAAegAAAEXcG9zdAAoAAAAAAMAAAAAJgABAAAAAQAAacP1Pl8PPPUAAQPoAAAAAOdbYP4AAAAA51tg/gAyAAACigKKAAAAAwACAAAAAAAAAAEAAALu/wYAAAK8ACgAPAKAAAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAMAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwK8AZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAPz8/PwAAAEEAQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAACvAAoACgAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAAAAQf//AAAAQf///8AAAQAAAAAAAAAAAA0AAAABADIAAAKKAooAAgAAMwEBMgEsASwCiv12AAAAAAAKAH4AAQAAAAAAAQATAAAAAQAAAAAAAgAHABMAAQAAAAAAAwAIABoAAQAAAAAABAATAAAAAQAAAAAABgARACIAAwABBAkAAQAmADMAAwABBAkAAgAOAFkAAwABBAkAAwAQAGcAAwABBAkABAAmADMAAwABBAkABgAiAHdGb3JnZSBUZXN0IFRyaWFuZ2xlUmVndWxhclRlc3Q3NzJIRm9yZ2VUZXN0VHJpYW5nbGUARgBvAHIAZwBlACAAVABlAHMAdAAgAFQAcgBpAGEAbgBnAGwAZQBSAGUAZwB1AGwAYQByAFQAZQBzAHQANwA3ADIASABGAG8AcgBnAGUAVABlAHMAdABUAHIAaQBhAG4AZwBsAGUAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAACQAAA=='
const html='<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>测试工作台</title><link rel="stylesheet" href="workbench-assets/site.css"><script defer src="workbench-assets/site.js"></script></head><body><header><img id="badge" src="workbench-assets/badge.png"><h1>测试工作台</h1><span id="font">A</span></header><nav><button data-tab="概览">概览</button><button data-tab="日程">日程</button><button data-tab="工作记录">工作记录</button><button data-tab="客户">客户</button><button data-tab="工作总结">工作总结</button></nav><main><h2 id="heading">概览</h2><form id="agenda"><label>日程 <input id="title" autocomplete="off"></label><button id="add" type="submit">新增日程</button></form><output id="result">尚无日程</output><p><a id="go" href="客户记录.htm">查看客户记录</a> · <a id="new" href="客户记录.htm" target="_blank" rel="noopener">新标签打开</a></p></main></body></html>'
function assets(root,png){
  const dir=path.join(root,'workbench-assets');fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'badge.png'),png)
  fs.writeFileSync(path.join(dir,'triangle.ttf'),Buffer.from(triangle,'base64'))
  fs.writeFileSync(path.join(dir,'site.css'),`@font-face{font-family:TriangleFixture;src:url(triangle.ttf) format('truetype')}*{box-sizing:border-box}body{margin:0;background:#f7f6f1;color:#25413a;font:16px/1.5 system-ui}header{display:flex;gap:12px;align-items:center;padding:18px;background:#165e51;color:white}header img{width:38px;height:auto}header h1{margin:0;font-size:22px}#font{font:24px TriangleFixture}nav,main{padding:14px}button{margin:2px;padding:6px;background:white;border:1px solid #baccbf;border-radius:6px}output{display:block;padding:12px;background:#e1eee8}input{width:100px}`)
  fs.writeFileSync(path.join(dir,'site.js'),`const q=s=>document.querySelector(s);for(const b of document.querySelectorAll('[data-tab]'))b.addEventListener('click',e=>{q('#heading').textContent=b.dataset.tab;if(e.isTrusted)document.body.dataset.trusted='yes'});q('#agenda').addEventListener('submit',e=>{e.preventDefault();q('#result').textContent=q('#title').value+'：已保存'});document.body.dataset.ready='yes'`)
  fs.writeFileSync(path.join(root,nextPage),'<!doctype html><meta charset=utf-8><title>客户记录</title><h1 id="customer">客户记录 772H</h1>')
}
// Send trusted input to the guest via Chromium input dispatch; this checks that
// target layout and frontend handlers work rather than invoking onClick directly.
async function press(wc,selector){
  wc.setBackgroundThrottling(false)
  const rect=await wc.executeJavaScript('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e)return null;e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);globalThis.__p772Pointer=[];for(const type of ["mousedown","mouseup","click"])document.addEventListener(type,event=>globalThis.__p772Pointer.push({type,id:event.target.id,tag:event.target.tagName,tab:event.target.dataset?.tab,x:event.clientX,y:event.clientY,trusted:event.isTrusted}),{once:true,capture:true});return {x,y,hit:e.contains(document.elementFromPoint(x,y)),dpr:devicePixelRatio,w:innerWidth,h:innerHeight,state:document.visibilityState}})()')
  assert.ok(rect?.hit,'guest target hit test: '+selector+' '+JSON.stringify(rect))
  const owns=!wc.debugger.isAttached();if(owns)wc.debugger.attach()
  try{
    const {x,y}=rect
    await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
    await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1})
    await new Promise(r=>setTimeout(r,100))
    // A link may already have navigated; when the original document remains,
    // inspect browser generated trusted events, not callbacks or synthesized JS.
    const log=await wc.executeJavaScript('globalThis.__p772Pointer??null').catch(()=>null)
    if(log&&!log.some(e=>e.type==='click'&&e.trusted))throw Error('Guest click not dispatched for '+selector+' '+JSON.stringify({rect,events:log}))
    if(log)console.log('P772H guest input',selector,JSON.stringify({rect,events:log}))
  }finally{if(owns&&wc.debugger.isAttached())wc.debugger.detach()}
}
async function bounded(work,ms,label){
 let timer;try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' timed out')),ms)})])}
 finally{clearTimeout(timer)}
}
async function capture(wc,rect){
 let bitmap=await bounded(wc.capturePage(rect,{stayHidden:true,stayAwake:true}),2500,'native frame capture').catch(()=>null)
 if(bitmap&&!bitmap.isEmpty())return bitmap
 const owns=!wc.debugger.isAttached();if(owns)wc.debugger.attach()
 try{
  const {data}=await bounded(wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',fromSurface:true,...(rect?{clip:{...rect,scale:1}}:{})}),4000,'Chromium frame capture')
  bitmap=nativeImage.createFromBuffer(Buffer.from(data,'base64'));assert.ok(!bitmap.isEmpty(),'Chromium screenshot must not be empty')
  return bitmap
 }finally{if(owns&&wc.debugger.isAttached())wc.debugger.detach()}
}
async function shot(wc,file){
  await wc.executeJavaScript("window.scrollTo(0,0)");wc.invalidate();await new Promise(r=>setTimeout(r,250))
  const image=await capture(wc)
  const png=image.toPNG(),raster=nativeImage.createFromBuffer(png),size=raster.getSize()
  assert.ok(size.width>=180&&size.height>=100&&png.length>1024,'workbench capture dimensions')
  // A hidden/off-screen compositor can deliver a stale but nonempty bitmap.
  // Verify visible header color at several independent inside points, not bytes alone.
  const signature=await wc.executeJavaScript('(()=>{const r=document.querySelector("header").getBoundingClientRect();return {w:innerWidth,h:innerHeight,pts:[[r.left+4,r.top+3],[r.right-6,r.top+6],[r.right-9,r.bottom-5]]}})()')
  const raw=raster.toBitmap(),colors=signature.pts.map(([x,y])=>{const i=4*(Math.floor(y*size.height/signature.h)*size.width+Math.floor(x*size.width/signature.w));return [raw[i+2],raw[i+1],raw[i]]})
  assert.ok(colors.every(rgb=>rgb.every((v,i)=>Math.abs(v-[22,94,81][i])<9)),'capture must match the live workbench header: '+JSON.stringify({size,signature,colors}))
  fs.writeFileSync(file,png);return size
}
function guestList(win){
  return win.contentView.children.map(v=>({v,wc:v.webContents})).filter(t=>t.wc&&!t.wc.isDestroyed()&&/^https:\/\/[a-f0-9-]+\.forge\.invalid\//.test(t.wc.getURL()))
}
function visible(win){return guestList(win).find(t=>t.v.getVisible())?.wc}
async function compactLayout(h,tag,measurements){
  const {win,js,until,wait,evidence}=h
  await until(()=>visible(win),'visible guest for '+tag)
  await wait(300)
  const metrics=await js(`(()=>{
    const el=s=>document.querySelector(s),box=s=>{const e=el(s),r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,w:r.width,h:r.height}:null},
      dock=el('#artifact-dock'),b=box('#artifact-dock'),g=box('#artifact-browser-viewport')
    const controls=['#artifact-file','#artifact-pick','#artifact-close','#artifact-page-tab','#artifact-source-tab','#artifact-compare','#artifact-version','#artifact-browser-address','[data-page-action=back]','[data-page-action=forward]','[data-page-action=reload]','[data-page-action=newTab]','.af-site-chip.active [data-page-action=closeTab]'].map(s=>{
      const e=el(s),r=box(s);return {selector:s,rect:r,hit:!!(r?.w&&r?.h&&e?.contains(document.elementFromPoint(r.x+r.w/2,r.y+r.h/2)))}
    })
    return {w:innerWidth,h:innerHeight,dpr:devicePixelRatio,modal:dock.tagName==='DIALOG',dock:b,viewport:g,header:box('.af-header'),toolbar:box('.af-browser-toolbar'),scrollWidth:dock.scrollWidth,clientWidth:dock.clientWidth,controls}
  })()`)
  assert.ok(metrics.dpr>=1.45&&metrics.scrollWidth<=metrics.clientWidth+2,tag+' dock fit: '+JSON.stringify(metrics))
  assert.ok(metrics.viewport.y-metrics.dock.y<=120,tag+' single-page chrome must fit <=120 CSS px: '+JSON.stringify(metrics))
  if(metrics.dock.w>=420)assert.ok(metrics.viewport.y-metrics.dock.y<=84,tag+' single-page chrome must fit two rows: '+JSON.stringify(metrics))
  for(const c of metrics.controls){
    assert.ok(c.hit,tag+' user control not hittable: '+JSON.stringify(c))
    assert.ok(c.rect.x>=metrics.dock.x-1&&c.rect.x+c.rect.w<=metrics.dock.x+metrics.dock.w+1&&c.rect.y+c.rect.h<=metrics.viewport.y+1,tag+' control outside its toolbar: '+JSON.stringify(c))
  }
  const guest=guestList(win).find(t=>t.v.getVisible()).v.getBounds()
  assert.ok(Math.abs(guest.y-metrics.viewport.y)<2&&Math.abs(guest.height-metrics.viewport.h)<3,tag+' native guest must match slot: '+JSON.stringify({guest,metrics}))
  measurements.push({tag,...metrics,guest})
  fs.writeFileSync(path.join(evidence,'compact-layout.json'),JSON.stringify(measurements,null,2))
  win.webContents.invalidate();await wait(180)
  const host=await capture(win.webContents)
  fs.writeFileSync(path.join(evidence,'layout-'+tag+'-host.png'),host.toPNG())
  const wc=visible(win)
  const body=await wc.executeJavaScript('({ready:document.body?.dataset.ready, width:innerWidth, height:innerHeight, heading:document.querySelector("h1")?.innerText})')
  assert.equal(body.ready,'yes')
  assert.ok(Math.abs(body.width-guest.width)<2&&Math.abs(body.height-guest.height)<2,tag+' real viewport dimensions '+JSON.stringify({body,guest}))
  metrics.guestDocument=body
  if(tag!=='wide-1240'){
    // Some Windows off-screen surfaces cannot produce a new frame after a
    // resize. The host frame and live guest layout/input checks remain mandatory.
    // Record this limitation instead of returning a stale or fabricated bitmap.
    try{wc.setBackgroundThrottling(false);wc.focus();await wait(300);await shot(wc,path.join(evidence,'layout-'+tag+'-guest.png'))}
    catch(e){metrics.guestCaptureError=e.message;console.log('Guest screenshot unavailable',tag,e.message)}
  }
  measurements[measurements.length-1]={tag,...metrics,guest}
  fs.writeFileSync(path.join(evidence,'compact-layout.json'),JSON.stringify(measurements,null,2))
}
async function local(h){
  const {app,win,js,has,inner,value,choose,click,closeDock,openDock,until,wait,resize,act,evidence,pass}=h
  const measurements=[]
  const measure=tag=>compactLayout(h,tag,measurements)
  const hostPress=async sel=>{
    await until(()=>js('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');return !!e&&!e.disabled})()'),'enabled toolbar control '+sel)
    win.webContents.focus()
    await press(win.webContents,sel)
  }
  // Hidden disposable CI host only. Keep this override for both long phases,
  // without otherwise changing the owner's desktop or application focus.
  if(await js('document.hidden'))await js('Object.defineProperty(document,"hidden",{configurable:true,value:false});true')
  await until(()=>visible(win),'native interactive HTML surface')
  let wc=visible(win)
  assert.equal(await has('#artifact-preview-tab'),false,'no HTML static preview')
  const prefs=wc.getLastWebPreferences()
  assert.ok(prefs.sandbox&&prefs.contextIsolation&&!prefs.nodeIntegration&&!prefs.preload)
  assert.equal(await wc.executeJavaScript('typeof window.manbo+typeof require+typeof process'),'undefinedundefinedundefined')
  assert.equal(await wc.executeJavaScript('document.cookie'),'', 'fixture origin does not inherit host cookies')
  await until(()=>wc.executeJavaScript('document.body?.dataset.ready==="yes"&&document.querySelector("#badge")?.naturalWidth===72'),'local JS and image')
  assert.equal(await wc.executeJavaScript('getComputedStyle(document.querySelector("header")).backgroundColor'),'rgb(22, 94, 81)')
  assert.equal(await wc.executeJavaScript('document.fonts.load("24px TriangleFixture","A").then(fonts=>fonts.length===1&&fonts[0].status==="loaded")'),true)
  for(const tab of ['日程','工作记录','客户','工作总结','概览','工作总结']){
    await press(wc,'[data-tab="'+tab+'"]');assert.equal(await wc.executeJavaScript('document.querySelector("#heading").textContent'),tab)
  }
  assert.equal(await wc.executeJavaScript('document.body.dataset.trusted'),'yes')
  await press(wc,'#title');await wc.insertText('回访772');await press(wc,'#add')
  assert.equal(await wc.executeJavaScript('document.querySelector("#result").textContent'),'回访772：已保存')
  const size=await shot(wc,path.join(evidence,'03-interactive-workbench.png'))
  await measure('wide-1240')
  // Capture the real host from its own compositor; a native child may be
  // absent in this frame. Retain it separately (never paste/fabricate a composite).
  const toolbar=await js('(()=>{const e=document.querySelector("#artifact-browser-address"),r=e.getBoundingClientRect();return {address:e.value,x:r.x,y:r.y,width:r.width,height:r.height,hostWidth:innerWidth,hostHeight:innerHeight}})()')
  assert.ok(toolbar.width>48&&toolbar.height>12&&toolbar.x>=0&&toolbar.y>=0&&toolbar.x+toolbar.width<=toolbar.hostWidth+1)
  win.webContents.invalidate();await wait(200)
  const hostShot=await capture(win.webContents)
  const hostPng=hostShot.toPNG();assert.ok(!hostShot.isEmpty()&&hostPng.length>4096)
  fs.writeFileSync(path.join(evidence,'03-interactive-workbench-host.png'),hostPng)
  // CSP blocks outbound fetch before a network request. Never send any private data.
  assert.equal(await wc.executeJavaScript('fetch("https://blocked.invalid/").then(()=>false,()=>true)'),true)
  const memory=()=>app.getAppMetrics().filter(x=>x.type==='Tab').reduce((n,m)=>n+(m.memory?.workingSetSize||0),0)
  const memoryBeforeKiB=memory();await press(wc,'#go')
  await until(()=>wc.executeJavaScript('document.querySelector("#customer")?.textContent==="客户记录 772H"'),'relative second HTML')
  const button=a=>'[data-page-action="'+a+'"]'
  await hostPress(button('back'));await until(()=>wc.executeJavaScript('document.body?.dataset.ready==="yes"'),'browser back')
  await hostPress(button('forward'));await until(()=>wc.executeJavaScript('!!document.querySelector("#customer")'),'browser forward')
  const address='#artifact-browser-address'
  await js('(()=>{const e=document.querySelector('+JSON.stringify(address)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify('/'+workbench)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await until(async()=>await value(address)==='/'+workbench,'typed local address')
  await js('document.querySelector("#artifact-browser-address").form.requestSubmit()')
  await until(()=>wc.executeJavaScript('document.body?.dataset.ready==="yes"'),'address loads workbench')
  await press(wc,'#new')
  await until(()=>guestList(win).length===2&&!!visible(win)&&visible(win)!==wc,'controlled target blank tab')
  const second=visible(win);await until(()=>second.executeJavaScript('!!document.querySelector("#customer")'),'new tab loaded')
  const memoryTwoKiB=memory()
  await until(()=>js('document.querySelectorAll("[data-page-action=switchTab]").length===2'),'two browser tabs rendered')
  await hostPress('[data-page-action=switchTab][aria-pressed=false]')
  await until(()=>visible(win)===wc,'switch to first tab');await hostPress('[data-page-action=switchTab][aria-pressed=false]')
  await until(()=>visible(win)===second,'switch to second tab')
  await hostPress('.af-site-chip.active [data-page-action=closeTab]')
  await until(()=>second.isDestroyed()&&visible(win)===wc,'closed tab destroys guest')
  await hostPress(button('newTab'));await until(()=>guestList(win).length===2&&visible(win)!==wc,'manual new tab opens')
  const manuallyOpened=visible(win);await hostPress('.af-site-chip.active [data-page-action=closeTab]');await until(()=>manuallyOpened.isDestroyed()&&visible(win)===wc,'manual tab closed')
  await hostPress('#artifact-source-tab')
  await until(()=>wc.isDestroyed()&&guestList(win).length===0,'switching to source releases guest')
  await until(async()=>(await inner('.af-html-source')).includes('workbench-assets/site.js'),'HTML source')
  await hostPress('#artifact-page-tab');await until(()=>visible(win),'return to live page')
  const picked=await value('#artifact-file')
  async function reopen(w,h){await closeDock();await resize(w,h);await openDock();await choose('#artifact-file',picked);await until(()=>visible(win),'preview opened at '+w);await wait(500)}
  await reopen(1050,800);await measure('narrow-inline-1050')
  await reopen(760,700);await measure('drawer-760');await hostPress('#artifact-source-tab');await until(()=>has('.af-html-source'),'narrow drawer source content');await hostPress('#artifact-page-tab');await until(()=>visible(win),'narrow drawer live page')
  await reopen(1240,800);await until(()=>visible(win),'returned inline guest')
  fs.writeFileSync(path.join(evidence,'compact-layout.json'),JSON.stringify(measurements,null,2))
  const again=visible(win);await act('interactionBrowserEnable',false)
  await until(()=>again.isDestroyed(),'revocation destroys live guest')
  await act('interactionBrowserEnable',true)
  fs.writeFileSync(path.join(evidence,'03-interactive-measurements.json'),JSON.stringify({size,toolbar,hostSize:hostShot.getSize(),memoryBeforeKiB,memoryTwoKiB,memoryAfterKiB:memory(),closed:second.isDestroyed()&&wc.isDestroyed()&&again.isDestroyed(),liveOriginalGuestCount:guestList(win).length},null,2))
  pass('Trusted guest input: tabs, submit and result; Chinese multipage site, local JS/CSS/PNG/TTF, source, address, navigation, controlled tabs, isolated privileges and actual guest destruction')
}
module.exports={workbench,nextPage,html,assets,local,guestList,visible,press}


// Real GUI routes up to a deterministic OS boundary. Do not open any real
// browser or modify associations. The injected public URL contains fixture data only.
async function systemRoutes(h,sel,file){
 const {app,act,turn,has,click,until,generatedHtml,update,evidence}=h
 const {shell}=require('electron'),cp=require('node:child_process'),{EventEmitter}=require('node:events')
 const sync=require('node:module').syncBuiltinESMExports
 const {pathToFileURL}=require('node:url')
 const publicUrl='https://example.org/p772-fixture',stub=path.join(evidence,'not-a-real-system-browser.exe')
 const originalText=generatedHtml.text,oldExternal=shell.openExternal,oldHandler=app.getApplicationInfoForProtocol,oldSpawn=cp.spawn
 let urlCalls=[],fileCalls=[]
 try{
  await act('browserOpenMode','system')
  generatedHtml.text=originalText+'\n\n[普通网页链接]('+publicUrl+')';update()
  shell.openExternal=async url=>{assert.equal(url,publicUrl);urlCalls.push(url)}
  app.getApplicationInfoForProtocol=async scheme=>{assert.equal(scheme,'https://example.invalid/');return {path:stub}}
  cp.spawn=function(command,args,options){
   if(command!==stub)return oldSpawn.apply(this,arguments)
   fileCalls.push({command,args,shell:options.shell});const child=new EventEmitter()
   child.unref=()=>{};process.nextTick(()=>child.emit('spawn'));return child
  };sync()
  const link='[data-run="'+turn+'"] .message-browser-link'
  await until(()=>has(link+':not([disabled])'),'normal Markdown link rendered');await click(link)
  await until(()=>urlCalls.length===1,'ordinary URL dispatched to system browser')
  await click(sel);await until(()=>fileCalls.length===1,'HTML delivered to system HTTPS handler')
  assert.deepEqual(fileCalls,[{command:stub,args:[pathToFileURL(file).href],shell:false}])
  assert.equal(guestList(h.win).length,0)
  h.pass('System preference dispatches ordinary Markdown URL and current HTML path to the OS boundary without invoking an actual external browser')
 }finally{
  shell.openExternal=oldExternal;app.getApplicationInfoForProtocol=oldHandler;cp.spawn=oldSpawn;sync()
  generatedHtml.text=originalText;update();await act('browserOpenMode','embedded')
 }
}

// User-reported case: a *real generated* card, not a fabricated path or IPC caller.
async function card(h){
 const {turn,rec,name,win,js,has,inner,value,choose,click,closeDock,until,wait,root,pass,evidence,app,act,state}=h
 const {clipboard}=require('electron')
 const file=path.join(root,name),sel='[data-run="'+turn+'"] .delivery-file',box='[data-run="'+turn+'"] .delivery-checks'
 const cardText=()=>inner('[data-run="'+turn+'"] .delivery-files')
 const status=async label=>(await inner(box)).includes(label)
 const openMenu=async()=>{await js('document.querySelector('+JSON.stringify(sel)+').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2}))');await until(()=>has('[data-delivery-action=copy]'),'real card context menu')}
 const live=async title=>{await until(()=>visible(win)?.executeJavaScript('document.querySelector("h1")?.textContent==='+JSON.stringify(title)),'visible live page '+title);return visible(win)}
 const detail=async()=>{if(!await has(box+'[open]'))await click(box+' summary')}
 const original=fs.readFileSync(file,'utf8')
 if(await js('document.hidden'))await js('Object.defineProperty(document,"hidden",{configurable:true,value:false});true')
 await until(()=>has(sel),'generated HTML primary card')
 assert.ok(!await has(box+'[open]'),'normal verification begins collapsed')
 await systemRoutes(h,sel,file)
 assert.ok(!await has('[data-run="'+turn+'"] [data-preview-version]'),'no static HTML preview action')
 await detail();await until(()=>status('文件存在'),'path exists')
 await click(box+' [data-check=verify]');await until(()=>status('已读取并匹配'),'original digest')
 await click(box+' [data-check=no]');await until(()=>status('用户标记未达成'),'explicit rejection')
 await click(box+' [data-check=yes]');await until(()=>status('用户确认达成'),'explicit acceptance')
 // Change only mtime, not bytes. The card is still selectable via ordinary primary action.
 const st=fs.statSync(file);fs.utimesSync(file,st.atime,new Date(st.mtimeMs+65000))
 assert.equal(fs.readFileSync(file,'utf8'),original)
 await click(sel);let current=await live('Original 772')
 assert.equal(await has('#artifact-preview-tab'),false)
 assert.equal(await current.executeJavaScript('document.title'),'unexpected','original script runs without host privileges')
 assert.equal(await value('#artifact-version'),'@current')
 await closeDock();await until(()=>current.isDestroyed(),'current HTML closed')
 // Same-name atomic replacement and a live edit must not invalidate ordinary access.
 const newer='<meta charset=utf-8><h1>当前文件 772</h1><label>草稿 <input id="draft"></label><p>v1</p>'
 fs.writeFileSync(file+'.tmp',newer);fs.renameSync(file+'.tmp',file)
 await click(sel);current=await live('当前文件 772')
 await press(current,'#draft');await current.insertText('未提交的草稿')
 fs.writeFileSync(file,newer.replace('v1','v2 已刷新'))
 await until(()=>has('[data-page-updated]'),'externally updated page notification')
 assert.equal(await current.executeJavaScript('document.querySelector("#draft").value'),'未提交的草稿')
 assert.equal(await current.executeJavaScript('document.querySelector("p").textContent'),'v1')
 await click('[data-page-updated]');await until(()=>current.executeJavaScript('document.querySelector("p")?.textContent==="v2 已刷新"'),'explicit reload reads current content')
 assert.equal(await current.executeJavaScript('document.querySelector("#draft").value'),'')
 await choose('#artifact-version',rec.latestVersionId);const past=await live('Original 772')
 assert.ok(await has('.af-page-status'));assert.match(await inner('.af-page-status'),/历史版本/)
 assert.equal(fs.readFileSync(file,'utf8'),newer.replace('v1','v2 已刷新'))
 await choose('#artifact-version','@current');current=await live('当前文件 772')
 await closeDock();await until(()=>current.isDestroyed()&&past.isDestroyed(),'old/new web views destroyed')
 await detail();await click(box+' [data-check=verify]');await until(()=>status('待用户确认'),'previous goal no longer describes changed file')
 // Never read the user's OS clipboard or overwrite it. Verify exact argument at
 // Electron clipboard boundary through the real card > menu > preload > broker.
 const oldWrite=clipboard.writeText;let copied
 clipboard.writeText=value=>{copied=value}
 try{
  await openMenu();await click('[data-delivery-action=copy]');await until(()=>copied===file,'copy changed file path')
  fs.renameSync(file,path.join(root,'移走的工作台.html'));fs.mkdirSync(path.join(root,'another'),{recursive:true});fs.writeFileSync(path.join(root,'another',name),'other file with same name')
  await click(sel);await until(async()=>(await cardText()).includes('找不到文件'),'moved path only reports missing')
  assert.equal(guestList(win).length,0)
  copied=null;await openMenu();await click('[data-delivery-action=copy]');await until(()=>copied===file,'missing file retains only its original known path')
 }finally{clipboard.writeText=oldWrite}
 pass('Generated HTML primary/context menu: metadata-only and same-path replacement, latest vs historical, preserve unsaved input until refresh, compact goal evidence, moved path not rebound and copy target verified at clipboard boundary')
}
module.exports.card=card


// A minimized/hidden WebContentsView on Windows can pass DOM hit tests while
// Chromium drops all real input. Show only this synthetic CI host off screen,
// without activating it; always restore geometry/visibility after this case.
async function offscreen(h,run){
 const w=h.win,box=w.getBounds(),min=w.getMinimumSize(),visibleBefore=w.isVisible(),skip=w.isSkipTaskbar?.()??false
 const ownHidden=await h.js('Object.prototype.hasOwnProperty.call(document,"hidden")')
 try{
  // Only this disposable QA host: the real window minimum is 760×560 outer
  // DIP and can clamp the requested 760×560 CSS viewport off-screen at 150%.
  w.setMinimumSize(300,240);w.setSkipTaskbar(true);w.setPosition(-16000,-16000);w.showInactive()
  return await run(h)
 }finally{
  if(!w.isDestroyed()){
   if(!ownHidden)await h.js('delete document.hidden').catch(()=>{})
   if(!visibleBefore)w.hide();w.setMinimumSize(...min);w.setBounds(box);w.setSkipTaskbar(skip)
  }
 }
}
module.exports.offscreen=offscreen
module.exports.capture=capture
module.exports.local=h=>offscreen(h,local)
module.exports.card=h=>offscreen(h,card)
