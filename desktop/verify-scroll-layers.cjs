// The real renderer and native WebContentsView in a private Electron profile.
// The host actions are a deterministic local fixture; guest HTML is an embedded
// data URL. No model calls, external navigation, or user window interaction.
const {app,BrowserWindow,WebContentsView,ipcMain,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_SCROLL_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-scroll-proof-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
app.disableHardwareAcceleration()
const model='offline',reply=Array.from({length:35},(_,i)=>'Synthetic section '+(i+1)+'\n\nLong offline body for hit-testing and scroll.').join('\n\n')
const rows=[{role:'user',id:'q',turnId:'turn',text:'Synthetic question'},{role:'assistant',id:'r',turnId:'turn',model,runState:'succeeded',text:reply,tools:[{name:'read_file',callId:1,phase:'completed',status:'已完成',label:'synthetic.txt',output:'offline'}]}]
const a={id:'a',title:'Synthetic layers',model,messages:rows,messageCount:rows.length},b={id:'b',title:'Other fixture',model,messages:[],messageCount:0}
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false}
const state={rendererScope:'offline-layers',logged:true,account:'fixture',active:'a',revision:0,sessions:[a,b],projects:[],models:[model],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],interaction:{browser,computer:{windows:[],supported:true}},updates:{}}
let win,guest,viewport=null,net=0,errors=[],calls=[],proofs=[]
const wait=ms=>new Promise(r=>setTimeout(r,ms)),snap=()=>structuredClone({...state,revision:++state.revision})
const update=()=>win.webContents.send('state',snap())
function nativeVisible(v){const change=browser.nativeVisible!==v;browser.nativeVisible=v;guest.setVisible(v);return change}
function open(){Object.assign(browser,{open:true,visible:true,origin:'https://example.invalid',tabs:[{id:'tab1',title:'Offline guest',origin:'https://example.invalid',active:true}],activeTab:'tab1'})}
ipcMain.handle('action',(_,type,value,owner)=>{
 if(type==='state')return {state:snap()}
 // The real IPC handler rejects a stale session ID with a structured error.
 // Old dock effect cleanup may arrive after session reconciliation; it must not
 // move or expose the native guest belonging to a previous scope.
 if(owner!==state.active){
   assert.equal(type,'interactionBrowserViewport');assert.equal(value?.visible,false);assert.equal(guest.getVisible(),false)
   calls.push({type,visible:false,staleScopeRejected:true});return {error:'stale session'}
 }
 calls.push({type,action:value?.action,visible:value?.visible})
 if(type==='interactionBrowserViewport'){
   if(value.visible){
     const [w,h]=win.getContentSize()
     assert.ok(browser.open&&browser.visible&&!browser.hostObscured&&!state.approval)
     assert.ok(value.x>=0&&value.y>=78&&value.width>=220&&value.height>=150&&value.x+value.width<=w&&value.y+value.height<=h,JSON.stringify(value))
     if(w>=1000)assert.ok(value.x>=Math.max(240,Math.floor(w*.35)))
     viewport={x:value.x,y:value.y,width:value.width,height:value.height};guest.setBounds(viewport);if(nativeVisible(true))update()
   }else{viewport=null;if(nativeVisible(false))update()}
 }else if(type==='interactionBrowser'){
   if(value.action==='hide'){browser.visible=false;nativeVisible(false)}
   else if(value.action==='focus'){browser.visible=true}
   else if(value.action==='close'){browser.open=false;browser.visible=false;browser.tabs=[];nativeVisible(false)}
   else throw Error('unexpected browser action '+value.action)
 }else if(type==='approve'){
   state.approval=null;state.awaiting=false;state.busy=null;state.tasks=[];browser.hostObscured=false;browser.viewportEpoch++
 }else if(type==='select'){
   state.active=value;browser.open=false;browser.visible=false;browser.tabs=[];browser.activeTab=null;nativeVisible(false);viewport=null
 }else throw Error('unexpected offline action '+type)
 return {state:snap()}
})
async function main(){
 const preload=path.join(out,'preload.cjs')
 fs.writeFileSync(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:fn=>{const h=(_,x)=>fn(x);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})")
 await app.whenReady()
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{net++;cb({cancel:true})})
 win=new BrowserWindow({width:1240,height:820,show:false,titleBarStyle:'hidden',titleBarOverlay:{color:'#00000000',symbolColor:'#545651',height:42},webPreferences:{preload,contextIsolation:true,sandbox:true,backgroundThrottling:false}})
 const wc=win.webContents;wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 guest=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,partition:'offline-scroll-guest'}})
 guest.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{net++;cb({cancel:true})})
 win.contentView.addChildView(guest);guest.setVisible(false)
 await guest.webContents.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<h1>Offline native guest</h1><p>Synthetic browser content</p>'))
 await win.loadFile(path.join(out,'index.html'))
 const js=s=>wc.executeJavaScript(s),has=s=>js('!!document.querySelector('+JSON.stringify(s)+')')
 const until=async(fn,label)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(50)}throw Error('timeout '+label)}
 await until(()=>has('[data-run=turn] .message-text'),'reply loaded')
 wc.debugger.attach('1.3');const d=wc.debugger
 const mouse=(type,x,y,rest={})=>d.sendCommand('Input.dispatchMouseEvent',{type,x:Math.round(x),y:Math.round(y),...rest})
 const click=async selector=>{await until(()=>has(selector),'find '+selector);const r=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);assert.ok(r.hit,'host element blocked '+selector);if(guest.getVisible()&&viewport)assert.ok(r.x<viewport.x||r.x>viewport.x+viewport.width||r.y<viewport.y||r.y>viewport.y+viewport.height,'native guest covers host control');await mouse('mouseMoved',r.x,r.y);await mouse('mousePressed',r.x,r.y,{button:'left',buttons:1,clickCount:1});await mouse('mouseReleased',r.x,r.y,{button:'left',buttons:0,clickCount:1});await wait(100)}
 const info=()=>js(`(()=>{const f=document.querySelector('.feed'),r=f.getBoundingClientRect(),points=[.2,.5,.8].map(k=>{const e=document.elementFromPoint(r.x+r.width*.5,r.y+r.height*k);return {hit:f.contains(e),drag:getComputedStyle(e).webkitAppRegion,role:e?.tagName}});return {top:f.scrollTop,bottom:f.scrollHeight-f.clientHeight-f.scrollTop,maximum:f.scrollHeight-f.clientHeight,rect:{x:r.x,y:r.y,w:r.width,h:r.height},points,dialogs:document.querySelectorAll('dialog[open]').length,shade:!!document.querySelector('.shade'),dpr:devicePixelRatio}})()`)
 const wheel=async dy=>{const {rect:r}=await info();await mouse('mouseWheel',r.x+r.w*.5,r.y+r.h*.45,{deltaY:dy,deltaX:0});await wait(90)}
 const probe=async name=>{
   await until(async()=>{const f=await info();return f.maximum>300&&!guest.getVisible()&&!f.dialogs&&!f.shade&&f.points.every(p=>p.hit&&p.drag!=='drag')},'interactive content after '+name)
   let f=await info()
   await js("document.querySelector('.feed').scrollTop=document.querySelector('.feed').scrollHeight");await wait(130)
   for(let i=0;i<3;i++)await wheel(-180)
   const moved=await info();assert.ok(moved.bottom>80,'native up scroll after '+name)
   for(let i=0;i<12;i++){if((await info()).top<3)break;await wheel(-3000)}
   await until(async()=>(await info()).top<3,'native wheel to top')
   const exp=await js("document.querySelector('.operation-toggle').getAttribute('aria-expanded')")
   await click('.operation-toggle');await until(()=>js(`document.querySelector('.operation-toggle').getAttribute('aria-expanded')!==${JSON.stringify(exp)}`),'operation click after '+name)
   const end=await info()
   proofs.push({name,initial:f,moved,end,nativeVisible:guest.getVisible(),guestBounds:guest.getBounds()})
   console.log('CONTENT RECOVERED '+name+' '+JSON.stringify({bottom:moved.bottom,clicked:true,points:end.points,nativeVisible:guest.getVisible()}))
 }
 open();update()
 await until(()=>browser.nativeVisible&&guest.getVisible(),'real native guest wide')
 assert.ok((await info()).rect.x+(await info()).rect.w<=guest.getBounds().x+8)
 // Narrow mode has a native child overlay only while the dock is deliberately open.
 win.setContentSize(850,700)
 await until(()=>guest.getVisible()&&viewport?.x<20,'narrow guest')
 await click('#ix-dock-hide');await until(()=>!guest.getVisible()&&browser.visible===false,'hide guest')
 await probe('narrow browser hide')
 // Real browser settings dialog transition, including same-slot native guest restore.
 await click('#browser-shortcut');await until(()=>guest.getVisible(),'guest reopened')
 await click('#ix-dock-settings');await until(async()=>!guest.getVisible()&&await has('dialog.preferences[open]'),'browser settings hides guest')
 await click('#settings-back');await until(()=>guest.getVisible(),'settings return restores guest')
 await click('#ix-dock-hide');await until(()=>!guest.getVisible(),'guest hidden after settings')
 await probe('settings exit and browser hide')
 // Host approval creates the actual renderer layer, with native guest fenced.
 open();update();await until(()=>guest.getVisible(),'before approval')
 state.approval={permissionMode:'default',id:'approval',sessionId:'a',runId:'turn',kind:'terminal',title:'Synthetic approval',detail:'Offline command',risk:'medium'}
 state.awaiting=true;state.busy='a';state.tasks=[{id:'a',runId:'turn',approvalId:'approval',title:'Offline'}]
 browser.hostObscured=true;browser.viewportEpoch++;nativeVisible(false);update()
 await until(async()=>!guest.getVisible()&&await has('#deny'),'approval covers native guest')
 await click('#deny');await until(()=>!state.approval&&guest.getVisible(),'approval resolved and guest restored')
 await click('#ix-dock-hide');await until(()=>!guest.getVisible(),'guest hidden after approval')
 await probe('approval exit and browser hide')
 await click('#task-manager');await until(()=>has('dialog.tasks-dialog[open]'),'real task dialog')
 await click('dialog.tasks-dialog header button');await until(async()=>!await has('dialog.tasks-dialog[open]'),'task dialog closed')
 await probe('task center close')
 open();update();await until(()=>guest.getVisible(),'native guest before session change')
 // The local host scope transition matches production reconciliation: guest no
 // longer owns the new chat and its native rectangle is hidden.
 state.active='b';browser.open=false;browser.visible=false;browser.tabs=[];browser.activeTab=null;nativeVisible(false);viewport=null;update()
 await until(()=>has('[data-drop-session=b]'),'other chat')
 state.active='a';update();await until(()=>has('[data-run=turn] .message-text'),'restored original chat')
 await probe('session change after browser')
 await wait(100);const shot=await wc.capturePage();assert.ok(!shot.isEmpty());fs.writeFileSync(path.join(out,'layers-recovered.png'),shot.toPNG())
 const result={proofs,calls,net,errors,guestHidden:!guest.getVisible(),native:true}
 assert.equal(net,0);assert.deepEqual(errors,[])
 fs.writeFileSync(path.join(out,'scroll-proof.json'),JSON.stringify(result,null,2))
 guest.webContents.close();app.exit(0)
}
main().catch(e=>{console.error(e.stack);fs.writeFileSync(path.join(out,'scroll-proof.json'),JSON.stringify({proofs,calls,net,errors,fatal:e.message},null,2));app.exit(1)})
