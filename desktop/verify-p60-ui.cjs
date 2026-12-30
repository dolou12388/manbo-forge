// P60 renderer-only acceptance. Real desktop/index.html, JSX, CSS and preload;
// synthetic, in-memory IPC. Does not exercise live model or native app access.
const {app,BrowserWindow,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P60_UI_FIXTURE
if(!out||!/^manbo-p60-ui-[A-Za-z0-9-]+$/.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated UI fixture required')
app.setPath('userData',path.join(out,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
let state={revision:0,logged:true,account:'示例账户',active:'session-demo',sessions:[{id:'session-demo',title:'测试工作台',model:'demo-1',messages:[],messageCount:0}],projects:[],models:['demo-1'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],interaction:{browser:{enabled:false,open:false,origin:'',canBack:false,canForward:false},computer:{windows:[],supported:true,target:null}}}
let win,log=[],classed=false
const uid='window-demo-1',target={id:uid,label:'记事本 · 1',app:'记事本'}
function snap(){return {...state,revision:++state.revision}}
const update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
 assert.equal(e.sender,win.webContents)
 if(t==='state')return {state:snap()}
 assert.equal(owner,state.active);log.push({t,v})
 const b=state.interaction.browser,c=state.interaction.computer
 if(t==='interactionBrowserEnable')Object.assign(b,{enabled:v,open:false,origin:'',canBack:false,canForward:false})
 else if(t==='interactionBrowser'){
  assert.ok(b.enabled)
  if(v.action==='open')Object.assign(b,{open:true,origin:new URL(v.url).origin,canBack:false,canForward:false})
  if(v.action==='close')Object.assign(b,{open:false,origin:''})
 }else if(t==='interactionComputerList'){c.windows=classed?[target]:[];classed=true}
 else if(t==='interactionComputerSelect'){assert.deepEqual(v,{targetId:uid});c.target=target}
 else if(t==='interactionComputerClear'){c.target=null;c.windows=[]}
 else if(t==='approve'){state.busy=null;state.awaiting=false;state.approval=null;state.tasks=[]}
 else throw Error('Unexpected action '+t)
 return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
;(async()=>{
 await app.whenReady();win=new BrowserWindow({width:1180,height:800,show:false,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(out,'preload.cjs'),backgroundThrottling:false}})
 const err=[];win.webContents.on('console-message',e=>{if(e.level==='error')err.push(e.message)})
 await win.loadFile(path.join(out,'index.html'))
 const js=s=>win.webContents.executeJavaScript(s)
 const q=s=>JSON.stringify(s)
 const has=s=>js('!!document.querySelector('+q(s)+')')
 const get=s=>js('(document.querySelector('+q(s)+')?.innerText||"").trim()')
 const until=async(fn,label)=>{for(let i=0;i<70;i++){if(await fn())return;await wait(70)}throw Error('Timed out: '+label+'; '+await get('body'))}
 const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const b=document.querySelector('+q(s)+');if(b.disabled)throw Error("disabled");b.click()})()');await wait(100)}
 const input=async(s,v,select=false)=>{await js('(()=>{const el=document.querySelector('+q(s)+');Object.getOwnPropertyDescriptor('+ (select?'HTMLSelectElement':'HTMLInputElement')+'.prototype,"value").set.call(el,'+q(v)+');el.dispatchEvent(new Event('+(select?'"change"':'"input"')+',{bubbles:true}));})()');await wait(60)}
 const snapUI=async(name,w,h)=>{win.setContentSize(w,h);await wait(190);await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(140)
  const geom=await js('(()=>{const el=document.querySelector("#interaction-panel")||document.querySelector(".ar-settings"),parent=el.closest(".pref-scroll");return {viewport:innerWidth,doc:document.documentElement.scrollWidth,panel:parent.scrollWidth-parent.clientWidth,w:el.clientWidth}})()');assert.ok(geom.doc<=geom.viewport+2&&geom.panel<=2&&geom.w>=250,JSON.stringify(geom))
  const img=await win.webContents.capturePage();assert.ok(img.getSize().width>=w-2)
  fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())}
 await until(()=>has('#team-mode'),'initial renderer')
 assert.equal(await get('#team-mode'),'单 Agent')
 await click('#team-mode');await click('#team-quick-settings');assert.equal(await get('#team-open'),'协同');assert.equal(await get('.ar-settings h1'),'协同')
 await snapUI('p60-collaboration',1140,800);await click('#settings-back')
 await click('#interaction-shortcut');assert.equal(await has('#interaction-panel'),true);assert.equal(await has('#ix-url'),false);assert.equal(await has('#ix-window'),false)
 assert.equal(log.length,0,'opening does not enumerate or grant')
 await snapUI('p60-browser-computer-idle',1180,800)
 await click('#ix-browser-enable');await until(()=>has('#ix-url'),'browser enabled')
 await input('#ix-url','javascript:void(0)');await click('.ix-open');assert.equal(log.filter(x=>x.t==='interactionBrowser').length,0);assert.equal(await has('.ix-error'),true)
 await input('#ix-url','https://docs.example.test/start');await click('.ix-open');await until(()=>has('#ix-origin'),'browser open')
 assert.equal(await get('#ix-origin'),'https://docs.example.test')
 await click('#ix-list');assert.equal(await has('#ix-empty'),true)
 await click('#ix-list');assert.equal(await has('#ix-window'),true);assert.equal(await js('document.querySelector("#ix-connect").disabled'),true)
 await input('#ix-window',uid,true);await click('#ix-connect');assert.equal(await get('#ix-target'),target.label)
 await snapUI('p60-browser-computer-connected',1180,820);await snapUI('p60-browser-computer-compact',680,700)
 await click('#ix-disconnect');await click('[aria-label="关闭浏览器窗口"]');assert.equal(await has('#ix-origin'),false)
 await click('#ix-browser-enable');assert.equal(await has('#ix-url'),false)
 await click('#settings-back');const s=state.sessions[0]
 s.messages=[{id:'o1',turnId:'r1',role:'assistant',model:'demo-1',runState:'succeeded',text:'已完成。',tools:[{callId:'c1',name:'computer_type',args:{text:'SENSITIVE_SAMPLE'},label:'SENSITIVE_SAMPLE',output:'SENSITIVE_SAMPLE',phase:'success',status:'已完成'}]}]
 update();await click('.operation-toggle');await click('details.tool-event summary');assert.ok(!(await get('body')).includes('SENSITIVE_SAMPLE'),'operation transcript omits sensitive tool arguments/output')
 state.busy=state.active;state.awaiting=true;state.tasks=[{id:state.active,runId:'r2',title:'示例任务',approvalId:'a1'}];state.approval={id:'a1',runId:'r2',sessionId:state.active,kind:'browser',title:'读取已打开的网页',detail:'目标：https://docs.example.test\n操作：读取页面摘要',risk:'摘要将发送给当前模型。'}
 update();await until(()=>has('#allow'),'approval panel');assert.ok((await get('article[role="dialog"]')).includes('允许本次浏览器操作？'));assert.ok(!(await get('article[role="dialog"]')).includes('工作目录'))
 await click('#deny');assert.equal(log.at(-1).v.allow,false)
 state.permission={mode:'full',available:true};state.busy=state.active;state.awaiting=true;state.tasks=[{id:state.active,runId:'r3',title:'示例任务',approvalId:'a2'}];state.approval={id:'a2',runId:'r3',sessionId:state.active,kind:'computer',title:'读取窗口控件',detail:'目标：记事本 · 1\\n操作：读取可用控件',risk:'控件摘要将发送给当前模型。'}
 update();await until(()=>has('#allow'),'computer approval even in Full');assert.ok((await get('article[role="dialog"]')).includes('允许本次窗口操作？'));assert.ok((await get('article[role="dialog"]')).includes('记事本 · 1'));assert.equal(await get('#allow'),'仅允许本次');assert.ok(!(await get('article[role="dialog"]')).includes('工作目录'))
 await click('#deny');assert.equal(log.at(-1).v.allow,false)
 assert.equal(err.length,0,JSON.stringify(err));console.log('P60 RENDERER OK: 4 screenshots; rename, initial no grants, browser opt-in/invalid URL/manual nav/close, empty refresh, select/clear, narrow layout, approval+audit privacy. Synthetic IPC only.');app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
