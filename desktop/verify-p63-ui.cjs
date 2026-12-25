// P63 UI acceptance: real Electron renderer/preload + synthetic trusted IPC +
// a separate native WebContentsView loading local fixture markup, never user data.
const {app,BrowserWindow,WebContentsView,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P63_UI_FIXTURE
if(!out||!/^manbo-p63-ui-[A-Za-z0-9-]+$/.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated UI fixture required')
app.setPath('userData',path.join(out,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
let state={revision:0,logged:true,account:'示例账户',active:'session-demo',sessions:[{id:'session-demo',title:'示例研究任务',model:'demo-1',messages:[],messageCount:0}],projects:[],models:['demo-1'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false},computer:{windows:[],supported:true,target:null}}}
let win,guest,viewport=null,log=[],serial=0
const b=state.interaction.browser
const wait=ms=>new Promise(r=>setTimeout(r,ms))
function snap(){return {...state,revision:++state.revision}}
const update=()=>win.webContents.send('state',snap())
function setNative(visible){
 const changed=b.nativeVisible!==visible
 b.nativeVisible=visible;guest?.setVisible(visible)
 if(changed)update()
}
function tabs(url,action='open'){
 const origin=new URL(url).origin,tab={id:'tab-'+(++serial),title:'示例网页 '+serial,origin}
 if(action==='newTab')b.tabs.push(tab);else b.tabs=[tab]
 b.open=true;b.visible=true;b.activeTab=tab.id;b.origin=origin
 for(const t of b.tabs)t.active=t.id===tab.id
}
ipcMain.handle('action',(e,t,v,owner)=>{
 assert.equal(e.sender,win.webContents)
 if(t==='state')return {state:snap()}
 assert.equal(owner,state.active);log.push({t,v})
 if(t==='interactionBrowserViewport'){
   if(v.visible){
    const [w,h]=win.getContentSize();assert.ok(v.x>=0&&v.y>=78&&v.width>=220&&v.height>=150,JSON.stringify(v))
    assert.ok(v.x+v.width<=w&&v.y+v.height<=h,JSON.stringify(v))
    if(w>=1000)assert.ok(v.x>=Math.max(240,Math.floor(w*.35)),JSON.stringify(v))
    assert.ok(!state.approval&&!b.hostObscured,'native view must not cover approval or native dialog')
    assert.ok(b.open&&b.visible)
    viewport=v;guest.setBounds({x:v.x,y:v.y,width:v.width,height:v.height});setNative(true)
   }else{viewport=null;setNative(false)}
 }else if(t==='interactionBrowser'){
   assert.ok(b.allowed)
   if(v.action==='hide'){assert.ok(b.open);b.visible=false;setNative(false)}
   else if(v.action==='focus'){assert.ok(b.open);b.visible=true}
   else if(v.action==='takeover'){b.takeover=true;b.runAccess=false}
   else if(v.action==='release'){assert.ok(b.takeover);b.takeover=false}
   else if(v.action==='open'||v.action==='newTab'){tabs(v.url,v.action)}
   else if(v.action==='close'){Object.assign(b,{open:false,visible:false,origin:'',tabs:[],activeTab:null});setNative(false)}
   else throw Error('Unexpected action '+v.action)
 }else if(t==='interactionBrowserEnable'){
   Object.assign(b,{enabled:v,allowed:v})
   if(!v){Object.assign(b,{open:false,visible:false,tabs:[],origin:'',activeTab:null});setNative(false)}
 }else if(t==='interactionBrowserVision'){b.vision=v}
 else if(t==='approve'){state.approval=null;state.awaiting=false;state.busy=null;state.tasks=[]}
 else if(t==='send'){
   state.sessions[0].messages.push({id:'u'+Date.now(),role:'user',text:v},{id:'a'+Date.now(),role:'assistant',text:'你好，普通会话已完成。',tools:[]})
 }
 else throw Error('Unexpected action '+t)
 return {state:snap()}
})
;(async()=>{
 await app.whenReady();win=new BrowserWindow({width:1280,height:820,show:false,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(out,'preload.cjs'),backgroundThrottling:false}})
 const err=[];win.webContents.on('console-message',e=>{if(e.level==='error')err.push(e.message)})
 guest=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});win.contentView.addChildView(guest);guest.setVisible(false)
 const html='<!doctype html><meta charset="utf-8"><style>body{font:14px Segoe UI,sans-serif;padding:28px;background:#f5f7fb;color:#293442}h1{font-size:23px}article{padding:20px;margin-top:20px;background:white;border:1px solid #d8dfea;border-radius:12px}h2{font-size:15px}small{color:#78879c}a{color:#456ba5}</style><small>EXAMPLE · 本地测试网页</small><h1>浏览器测试工作台</h1><article><h2>研究资料</h2><p>这张页面由测试夹具本地生成，用于展示浏览器原生区域。</p><p><a>查看示例资料</a></p></article>'
 await guest.webContents.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))
 await win.loadFile(path.join(out,'index.html'))
 const js=s=>win.webContents.executeJavaScript(s)
 const q=s=>JSON.stringify(s)
 const has=s=>js('!!document.querySelector('+q(s)+')')
 const get=s=>js('(document.querySelector('+q(s)+')?.innerText||"").trim()')
 const until=async(fn,label)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(70)}throw Error('Timed out: '+label+'; '+await get('body')+'; '+JSON.stringify({viewport,b,logs:log.slice(-5)}))}
 const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const el=document.querySelector('+q(s)+');if(el.disabled)throw Error("disabled");el.click()})()');await wait(110)}
 const input=async(s,v)=>{await js('(()=>{const el=document.querySelector('+q(s)+');Object.getOwnPropertyDescriptor("TEXTAREA"===el.tagName?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(el,'+q(v)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()');await wait(80)}
 async function snapUI(name){
   await wait(180);assert.ok(viewport&&b.nativeVisible)
   const viewBounds=guest.getBounds(), pageText=await guest.webContents.executeJavaScript('document.body.innerText')
   assert.ok(pageText.includes('浏览器测试工作台'),'native guest contains fixture')
   assert.deepEqual(viewBounds,{x:viewport.x,y:viewport.y,width:viewport.width,height:viewport.height})
   // Headless/hidden window capture is not guaranteed to include a composited
   // native child. Temporarily remove the test view, then capture HOST chrome
   // alone and record actual attached geometry independently.
   win.contentView.removeChildView(guest);await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(240)
   try{
     const img=await win.webContents.capturePage();fs.writeFileSync(path.join(out,name+'-host.png'),img.toPNG())
     fs.writeFileSync(path.join(out,name+'-geometry.json'),JSON.stringify({viewport,host:img.getSize(),content:win.getContentSize(),pageText,rect:await js('document.querySelector("#browser-dock").getBoundingClientRect().toJSON()')}))
   }finally{win.contentView.addChildView(guest);guest.setBounds(viewBounds);guest.setVisible(true)}
 }
 await until(()=>has('#team-mode'),'initial main');assert.equal(await has('#browser-dock'),false);assert.equal(log.length,0)
 await input('textarea[aria-label="输入消息"]','你好');await click('#send')
 assert.ok((await get('.thread')).includes('普通会话已完成'));assert.equal(await has('#browser-dock'),false)
 // Agent-side first open: no user settings interaction or opt-in needed.
 state.busy=state.active;state.tasks=[{id:state.active,runId:'first-open',status:'处理中',title:'打开网页'}]
 tabs('https://docs.example.test/path');b.runAccess=true;update()
 await until(()=>has('#browser-dock'),'auto side panel')
 await until(()=>!!viewport&&b.nativeVisible,'bounded native viewport')
 assert.equal(await has('.main-header'),true);assert.ok(viewport.x>=win.getContentSize()[0]*.35)
 await snapUI('p63-auto-open')
 // Simulate the main-process native-dialog fence. No renderer DOM/modal change
 // and no resize: the host flag must force an identical fresh viewport.
 const sameViewport={...viewport}
 b.hostObscured=true;b.viewportEpoch++;setNative(false);update()
 await until(()=>!viewport&&log.at(-1).t==='interactionBrowserViewport'&&!log.at(-1).v.visible,'native dialog hides viewport')
 assert.ok((await get('#browser-viewport')).includes('系统对话框'))
 const count=log.filter(x=>x.t==='interactionBrowserViewport'&&x.v.visible).length
 b.hostObscured=false;b.viewportEpoch++;update()
 await until(()=>b.nativeVisible&&!!viewport,'native dialog clears, same geometry resubmitted')
 assert.deepEqual(viewport,sameViewport);assert.ok(log.filter(x=>x.t==='interactionBrowserViewport'&&x.v.visible).length>count)
 // Fast open/close may coalesce into one renderer state; epoch alone still
 // invalidates the dedupe even if the final boolean did not change.
 const fast=log.filter(x=>x.t==='interactionBrowserViewport'&&x.v.visible).length
 b.viewportEpoch+=2;setNative(false);update()
 await until(()=>b.nativeVisible&&log.filter(x=>x.t==='interactionBrowserViewport'&&x.v.visible).length>fast,'epoch-only reattach')
 assert.deepEqual(viewport,sameViewport)
 // Native must be removed from approval; when approval resolves, same slot is re-admitted.
 state.approval={permissionMode:'default',id:'a1',runId:'first-open',sessionId:state.active,kind:'browser',title:'批准网页操作',detail:'目标：https://docs.example.test',risk:'逐次审批'}
 state.awaiting=true;state.tasks[0].approvalId='a1';setNative(false);update()
 await until(()=>has('#allow'),'approval must be visible');await until(()=>!b.nativeVisible,'approval hides native guest');assert.equal(await has('#browser-dock'),true)
 assert.equal(await has('.shade'),false)
 assert.equal(await has('#browser-dock .browser-review #allow'),true)
 assert.equal(await has('#browser-viewport[hidden]'),true)
 assert.equal(await js('getComputedStyle(document.querySelector("#ix-dock-hide")).webkitAppRegion'), 'no-drag')
 assert.ok(sameViewport.y>=78&&sameViewport.y<115)
 const pre=log.filter(v=>v.t==='interactionBrowserViewport'&&v.v.visible).length
 await click('#deny');await until(()=>b.nativeVisible,'fresh viewport after approval')
 assert.ok(log.filter(v=>v.t==='interactionBrowserViewport'&&v.v.visible).length>pre)
 await click('#ix-dock-hide');await until(()=>!b.nativeVisible&&!b.visible,'hide instead of close')
 assert.equal(b.tabs.length,1);assert.equal(await has('#browser-dock'),false)
 await click('#browser-shortcut');await until(()=>b.nativeVisible,'reopened same tab');assert.equal(b.tabs[0].id,'tab-1')
 // Link in chat enters same browser in a new tab. It must not open a system browser.
 state.sessions[0].messages.push({role:'assistant',id:'links',text:'相关资料：[示例链接](https://links.example.test/article)'})
 update();await click('.message-browser-link');assert.equal(b.tabs.length,2);assert.equal(b.origin,'https://links.example.test')
 await click('#ix-dock-settings');await until(()=>has('#interaction-panel'),'browser settings');assert.equal(await has('#browser-dock'),false);assert.equal(b.nativeVisible,false)
 assert.equal(await js('document.querySelector("#ix-browser-enable").getAttribute("aria-label")'),'允许使用内置浏览器（全局）');assert.equal(await js('document.querySelector("#ix-browser-enable").checked'),true)
 assert.equal(await has('#ix-url'),false,'new settings contains policy, not the actual browser')
 assert.equal(await js('document.querySelector("#ix-browser-vision").checked'),false)
 await click('#settings-back');await until(()=>b.nativeVisible,'restore from settings')
 win.setContentSize(1240,820)
 state.sessions[0].model='deepseek-v4-flash-long-model-name';state.models.push(state.sessions[0].model);update()
 await until(()=>js('innerWidth===1240 && document.querySelector("#model").innerText.includes("long-model-name")'),'default window long model')
 assert.ok(await js('document.querySelector("#model").getBoundingClientRect().right<=document.querySelector("#permission").getBoundingClientRect().left'),'model overlaps permission')
 win.setContentSize(850,700);await until(()=>viewport?.x<=15&&b.nativeVisible,'narrow full-width viewport')
 await snapUI('p63-compact')
 // User takeover, explicit release, and global switch remain independently exposed.
 await click('#ix-takeover');assert.equal(b.takeover,true)
 await click('#ix-release');assert.ok((await get('.ix-release-confirm')).includes('本轮 Agent 不会恢复控制'))
 await click('#ix-release-confirm');assert.equal(b.takeover,false)
 await click('#ix-dock-settings');await until(()=>has('#interaction-panel'),'policy settings')
 await click('#ix-browser-enable');assert.equal(b.allowed,false);assert.equal(b.open,false);assert.equal(b.nativeVisible,false)
 await click('#settings-back');assert.equal(await has('#browser-dock'),false)
 assert.deepEqual(err,[])
 console.log('P63 RENDERER OK: ordinary chat unmodified, first Agent open auto side panel, native bounded guest, approval/modal/native dialog fence and same-geometry restore, tab persistence, transcript link, narrow, takeover, global policy.')
 guest.webContents.close();app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
