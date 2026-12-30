// Offline real renderer, a private synthetic in-flight task, and an off-display,
// non-activating window. Never send input to a user's HWND or start a real task.
const {app,BrowserWindow,ipcMain,session,screen}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const execFile=require('node:util').promisify(require('node:child_process').execFile)
const dir=process.env.MANBO_SETTINGS_HIT_FIXTURE
if(process.platform!=='win32'||!dir||path.dirname(fs.realpathSync.native(dir)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-settings-hit-[a-f0-9]{32}$/.test(path.basename(dir)))throw Error('isolated Windows fixture required')
const baseline=process.env.MANBO_SETTINGS_HIT_BASELINE==='1',scale=process.env.MANBO_SETTINGS_HIT_SCALE
if(!['1','1.5'].includes(scale))throw Error('test DPI must be 100% or 150%')
app.setPath('userData',path.join(dir,'profile'));app.commandLine.appendSwitch('force-device-scale-factor',scale);app.commandLine.appendSwitch('disable-background-networking')
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const model='offline',current={id:'test-chat',runId:'in-flight',status:'running'}
const taskStart=Date.now()-540000
const state={rendererScope:'isolated',logged:true,active:current.id,busy:current.id,account:'fixture',revision:1,sessions:[{id:current.id,title:'Synthetic chat',model,messages:[{role:'user',id:'q',turnId:current.runId,text:'Offline fixture task'},{role:'assistant',id:'a',turnId:current.runId,model,text:'Offline task in progress',tools:[],runState:'running'}],messageCount:2}],projects:[],models:[model],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:false},taskLimit:3,tasks:[{...current,startedAt:taskStart}],recentTasks:[],skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:false,open:false,tabs:[],embedded:true,visible:false},computer:{windows:[]}},updates:{},context:{model,knownWindow:false}}
const log={baseline,scale,checks:[],errors:[],unexpected:[],network:0}
let win
ipcMain.handle('action',(_,type)=>{if(!['state','interactionBrowserViewport'].includes(type)){log.unexpected.push(type);throw Error('Unexpected offline action '+type)}return {state:structuredClone(state)}})
async function main(){
 await app.whenReady()
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{log.network++;cb({cancel:true})})
 fs.writeFileSync(path.join(dir,'preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:()=>()=>{}})")
 const displays=screen.getAllDisplays().map(x=>x.bounds),outside=b=>displays.every(m=>b.x+b.width<=m.x||b.y+b.height<=m.y||b.x>=m.x+m.width||b.y>=m.y+m.height)
 const x=Math.min(...displays.map(d=>d.x))-2000,y=Math.min(...displays.map(d=>d.y))-1200
 win=new BrowserWindow({x,y,width:1248,height:824,show:false,skipTaskbar:true,useContentSize:true,titleBarStyle:'hidden',titleBarOverlay:{color:'#00000000',symbolColor:'#545651',height:42},webPreferences:{preload:path.join(dir,'preload.cjs'),nodeIntegration:false,sandbox:true,contextIsolation:true,backgroundThrottling:false}})
 const wc=win.webContents,js=s=>wc.executeJavaScript(s);wc.on('console-message',e=>{if(e.level==='error')log.errors.push(e.message)})
 await win.loadFile(path.join(dir,'index.html'))
 assert.ok(outside(win.getBounds()),'staged off-display');win.showInactive();assert.ok(outside(win.getBounds()),'fixture stayed off-display')
 const until=async(fn,why)=>{for(let i=0;i<90;i++){if(await fn())return;await delay(30)}throw Error('timed out: '+why)}
 await until(()=>js("!!document.querySelector('#settings-open')"),'mount real renderer')
 wc.debugger.attach('1.3');const d=wc.debugger,mouse=(type,p,extra={})=>d.sendCommand('Input.dispatchMouseEvent',{type,x:p[0],y:p[1],...extra})
 const click=async p=>{await mouse('mouseMoved',p);await mouse('mousePressed',p,{button:'left',buttons:1,clickCount:1});await mouse('mouseReleased',p,{button:'left',buttons:0,clickCount:1})}
 const key=async(k,n)=>{for(const type of ['keyDown','keyUp'])await d.sendCommand('Input.dispatchKeyEvent',{type,key:k,code:k,windowsVirtualKeyCode:n,...(k==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})})}
 const point=s=>js('(()=>{const e=document.querySelector('+JSON.stringify(s)+');const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
 const open=async()=>{await click(await point('#settings-open'));await until(()=>js("!!document.querySelector('.preferences[open] #settings-back')"),'open Settings');await delay(160)}
 const closed=()=>until(()=>js("!document.querySelector('.preferences[open]')"),'return to active task')
 const hwnd=win.getNativeWindowHandle().readUIntLE(0,Math.min(6,win.getNativeWindowHandle().length)).toString()
 for(const width of [1248,720]){
   win.setBounds({x,y,width,height:824});assert.ok(outside(win.getBounds()));await delay(125)
   await open()
   const g=await js(`(()=>{const b=document.querySelector('#settings-back'),r=b.getBoundingClientRect(),q=document.querySelector('.pref-search input').getBoundingClientRect(),t=navigator.windowControlsOverlay?.getTitlebarAreaRect(),c=Math.round(r.x+r.width/2);return {label:b.textContent,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,button:[r.x,r.y,r.width,r.height],caption:t&&[t.x,t.y,t.width,t.height],points:{top:[c,r.y+2],middle:[c,r.y+r.height/2],bottom:[c,r.bottom-2],left:[r.x+2,r.y+r.height/2],right:[r.right-2,r.y+r.height/2],search:[q.x+q.width/2,q.y+q.height/2],drag:[innerWidth*.46,18],minimize:[innerWidth-114,20],maximize:[innerWidth-68,20],close:[innerWidth-22,20]}}})()`)
   assert.equal(g.label,'\u8fd4\u56de\u4efb\u52a1','actual busy-state return control')
   const file=path.join(dir,'points-'+width+'.json');fs.writeFileSync(file,JSON.stringify({...g,hwnd,pid:process.pid}))
   const {stdout}=await execFile('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'verify-settings-hit-native.ps1'),'-Evidence',file],{windowsHide:true,timeout:15000})
   const native=JSON.parse(stdout),row={width,...g,native,closedVia:[]};log.checks.push(row)
   fs.writeFileSync(path.join(dir,'settings-'+width+'.png'),(await wc.capturePage()).toPNG())
   if(baseline){await key('Escape',27);await closed();continue}
   for(const id of ['top','middle','bottom','left','right','search'])assert.equal(native[id][0],1,'expected HTCLIENT at '+id+': '+JSON.stringify(row))
   assert.equal(native.drag[0],2,'blank caption remains HTCAPTION')
   assert.ok(g.caption&&g.caption[3]>0&&g.caption[2]<g.viewport[0],'native window controls overlay reserved')
   assert.equal(native.minimize[0],8,'native minimize remains HTMINBUTTON; not clicked')
   assert.equal(native.maximize[0],9,'native maximize remains HTMAXBUTTON; not clicked')
   assert.equal(native.close[0],20,'native close button remains HTCLOSE; not clicked')
   for(const id of ['top','middle','bottom','left','right']){
     assert.equal(await js("document.querySelector('#settings-back').contains(document.elementFromPoint("+g.points[id].join(',')+"))"),true,'DOM hit '+id)
     await click(g.points[id]);await closed();row.closedVia.push(id);await open()
   }
   await click(g.points.search);await d.sendCommand('Input.insertText',{text:'fixture'});assert.equal(await js("document.querySelector('.pref-search input').value"),'fixture')
   await key('Escape',27);await closed();row.closedVia.push('Escape');await open()
   await js("document.querySelector('#settings-back').focus()");await key('Enter',13);await closed();row.closedVia.push('Enter')
   assert.ok(await js("!!document.querySelector('main .feed') && document.body.textContent.includes('Offline fixture task')"),'returned to original chat')
 }
 assert.equal(state.tasks[0].startedAt,taskStart);assert.equal(state.tasks[0].status,'running');assert.deepEqual(log.unexpected,[]);assert.deepEqual(log.errors,[]);assert.equal(log.network,0)
 if(baseline)assert.ok(log.checks.some(r=>r.native.top[0]===2||r.native.middle[0]===2),'expected reproduction of original native caption intercept')
 wc.debugger.detach();win.destroy()
}
main().then(()=>finish(0),e=>{log.failure=String(e.stack);console.error(e);finish(1)})
function finish(code){fs.writeFileSync(path.join(dir,'evidence.json'),JSON.stringify(log,null,2));app.exit(code)}
