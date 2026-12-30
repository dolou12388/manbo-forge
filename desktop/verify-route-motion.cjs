// Runs in a temporary Electron profile with a mocked Manbo host; no network or paid models.
const {app,BrowserWindow,ipcMain,session}=require('electron'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.MANBO_ROUTE_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-route-proof-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const user={id:'a',title:'测试会话',model:'fixture',messages:[],messageCount:0}
const state={logged:true,active:'a',revision:0,account:'测试账号',sessions:[user],projects:[],models:['fixture'],agentProfiles:[],permission:{mode:'default',available:false,globalMode:'default'},taskLimit:3,tasks:[],recentTasks:[],skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:true,open:false,tabs:[]},computer:{windows:[]}},updates:{}}
let win;const wait=ms=>new Promise(r=>setTimeout(r,ms)),snap=()=>structuredClone({...state,revision:++state.revision})
ipcMain.handle('action',async(_,type)=>{if(type!=='state')throw Error('unexpected host action '+type);return {state:snap()}})
;(async()=>{
 const preload=path.join(out,'preload.cjs');fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:fn=>{const h=(_,x)=>fn(x);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`)
 await app.whenReady();let network=0;session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,useContentSize:true,width:1240,height:790,webPreferences:{preload,backgroundThrottling:false,contextIsolation:true,sandbox:true}})
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 const js=s=>win.webContents.executeJavaScript(s),update=()=>win.webContents.send('state',snap())
 const until=async(fn,label)=>{for(let i=0;i<125;i++){if(await fn())return;await wait(35)}throw Error('timeout '+label)}
 const shot=async name=>{await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await win.webContents.capturePage();await wait(220);const image=await win.webContents.capturePage();assert.ok(!image.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),image.toPNG())}
 await win.loadFile(path.join(out,'index.html'));await until(()=>js('!!document.querySelector("textarea")'),'chat')
 // Instrument the actual WAAPI after startup (not the implementation). Record
 // scheduled frame values before finish, and count all route runs under load.
 await js(`window._samples=[];window._native=Element.prototype.animate;Element.prototype.animate=function(frames,opts){const anim=window._native.call(this,frames,opts);if(opts?.duration===145){window._last=anim;window._samples.push({target:this.tagName,cls:this.className,duration:opts.duration,frames});}return anim};window._composer=document.querySelector('textarea');window._composer.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(window._composer,'草稿不会消失');window._composer.dispatchEvent(new Event('input',{bubbles:true}));window._underlay=document.querySelector('main');void 0;`)
 for(let i=0;i<12;i++)update();await wait(95)
 assert.equal(await js('window._samples.length'),0);assert.equal(await js('document.activeElement===window._composer'),true)
 await js("document.querySelector('#library-open').click()");await until(()=>js("!!document.querySelector('#library-query')"),'search')
 assert.equal(await js('window._samples.length'),0);assert.equal(await js('window._underlay===document.querySelector("main")'),true)
 assert.equal(await js("document.activeElement.id"),'library-query')
 await js("document.querySelector('#library-back').click()");await until(()=>js("document.querySelector('textarea')?.value==='草稿不会消失'"),'draft restored')
 assert.equal(await js('window._samples.length'),0)
 await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true}))")
 await until(()=>js("!!document.querySelector('dialog.preferences[open]')"),'settings')
 await js("document.querySelector('#context-open').click()")
 await until(()=>js("window._samples.at(-1)?.cls==='pref-content' && document.querySelector('#context-open')?.getAttribute('aria-current')==='page' || (window._samples.length===2 && document.querySelector('.pref-content h1')?.textContent.includes('上下文'))"),'settings content')
 const tabs=await js("({n:window._samples.length, key:window._samples.at(-1)})");assert.equal(tabs.n,2);assert.equal(tabs.key.duration,145)
 // Freeze a real animated frame for inspection, then finish it and capture the
 // settled frame. Node identity, focus, scroll and link hit-testing stay live.
 await js("window._last.pause();window._last.currentTime=52");await shot('motion-settings-frame-52ms')
 await js("window._last.finish()");await shot('motion-settings-settled-1240')
 const total=await js('window._samples.length');await js("const sc=document.querySelector('.pref-scroll');sc.scrollTop=70;window._scroll=sc.scrollTop;window._pref=document.querySelector('.pref-content');document.querySelector('#context-open').focus()")
 for(let i=0;i<32;i++)update();await wait(160)
 assert.equal(await js("window._samples.length"),total);assert.equal(await js("window._pref===document.querySelector('.pref-content') && document.activeElement.id==='context-open' && document.querySelector('.pref-scroll').scrollTop===window._scroll"),true)
 await js("document.querySelector('#settings-back').click()");await until(()=>js("!document.querySelector('dialog.preferences')"),'return chat')
 const count=await js('window._samples.length');await js("document.querySelector('#task-manager').click()");await until(()=>js("!!document.querySelector('dialog.tasks-dialog[open]')"),'task center');await js("document.querySelector('#task-tab-recent').click()");await until(()=>js("document.querySelector('#task-tab-recent')?.getAttribute('aria-pressed')==='true'"),'task panel');assert.equal(await js('window._samples.length'),count+2);await js("document.querySelector('[aria-label=关闭任务管理器]').click()");await until(()=>js("!document.querySelector('dialog.tasks-dialog')"),'task close')
 win.setContentSize(760,560);await until(()=>js('innerWidth===760'),'narrow')
 assert.equal(await js('document.documentElement.scrollWidth<=innerWidth+1'),true);await shot('motion-chat-760')
 const noReplay=await js('window._samples.length');user.messages=[{role:'user',text:'本地夹具',turnId:'turn',createdAt:1},{role:'assistant',text:'片段',turnId:'turn',tools:[],createdAt:2}];user.messageCount=2;update();await until(()=>js("!!document.querySelector('.thread')"),'existing transcript');await js("window._liveInput=document.querySelector('textarea');window._liveInput.focus()")
 for(let i=1;i<=14;i++){user.messages[1].text='片段 '+i;user.messages[1].tools=[{name:'read_file',label:'fixture.txt',status:i===14?'已完成':'进行中',phase:i===14?'completed':'executing',callId:1}];update();await wait(12)}
 assert.equal(await js('window._samples.length'),noReplay);assert.equal(await js("window._samples.some(s=>s.target==='MAIN')"),false);assert.equal(await js('window._liveInput===document.activeElement'),true)
 // Emulate the system setting via Chromium's own media query, not a JS mock.
 win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
 assert.equal(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"),true)
 const before=await js('window._samples.length');await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))")
 await until(()=>js("!!document.querySelector('#library-query')"),'reduced motion search')
 assert.equal(await js('window._samples.length'),before);assert.equal(await js('document.documentElement.scrollWidth<=innerWidth+1'),true);await shot('motion-search-reduced-760')
 win.webContents.debugger.detach();assert.equal(network,0);assert.deepEqual(errors,[])
 console.log('MOTION E2E PASS: stable unanimated main across search/chat, local settings/task transitions, 44 host updates and 14 streamed text/tool updates without replay, focused node + retained draft/scroll, 1240/760, real reduced-motion and no network');app.exit(0)
})().catch(e=>{console.error(e);app.exit(1)})
