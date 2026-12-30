// P62 dynamic-browser renderer-only acceptance. Actual application UI/preload,
// synthetic, in-memory IPC. Does not exercise live model or native app access.
const {app,BrowserWindow,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P62_UI_FIXTURE
if(!out||!/^manbo-p62-ui-[A-Za-z0-9-]+$/.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated UI fixture required')
app.setPath('userData',path.join(out,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
let state={revision:0,logged:true,account:'示例账户',active:'session-demo',sessions:[{id:'session-demo',title:'测试工作台',model:'demo-1',messages:[],messageCount:0}],projects:[],models:['demo-1'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],interaction:{browser:{enabled:false,open:false,origin:'',canBack:false,canForward:false,tabs:[],activeTab:null,takeover:false,vision:false,runAccess:false},computer:{windows:[],supported:true,target:null}}}
let win,log=[],classed=false,tabIndex=0
const uid='window-demo-1',target={id:uid,label:'记事本 · 1',app:'记事本'}
function snap(){return {...state,revision:++state.revision}}
const update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
 assert.equal(e.sender,win.webContents)
 if(t==='state')return {state:snap()}
 assert.equal(owner,state.active);log.push({t,v})
 const b=state.interaction.browser,c=state.interaction.computer
 if(t==='interactionBrowserEnable')Object.assign(b,{enabled:v,open:false,origin:'',canBack:false,canForward:false,tabs:[],activeTab:null,takeover:false,vision:false,runAccess:false})
 else if(t==='interactionBrowserVision'){assert.ok(!state.busy&&!b.takeover);b.vision=v}
 else if(t==='interactionBrowser'){
  assert.ok(b.enabled)
  const makeTab=url=>({id:'tab-'+(++tabIndex),origin:new URL(url).origin,title:'示例网页 '+tabIndex})
  function syncActive(){for(const t of b.tabs)t.active=t.id===b.activeTab;b.open=!!b.tabs.length;b.origin=b.tabs.find(t=>t.id===b.activeTab)?.origin||''}
  if(v.action==='open'||v.action==='newTab'){
   if(state.busy&&!b.takeover)throw Error('Busy Agent')
   const tab=makeTab(v.url),index=b.tabs.findIndex(t=>t.id===b.activeTab)
   if(v.action==='open'&&index>=0)b.tabs[index]=tab;else b.tabs.push(tab)
   b.activeTab=tab.id
  }
  else if(v.action==='switchTab'){assert.ok(!state.busy||b.takeover);assert.ok(b.tabs.some(t=>t.id===v.tab));b.activeTab=v.tab}
  else if(v.action==='closeTab'){assert.ok(!state.busy||b.takeover);b.tabs=b.tabs.filter(t=>t.id!==v.tab);if(b.activeTab===v.tab)b.activeTab=b.tabs.at(-1)?.id||null}
  else if(v.action==='takeover'){assert.ok(b.open);b.takeover=true;b.runAccess=false}
  else if(v.action==='release'){assert.ok(b.takeover);b.takeover=false}
  else if(v.action==='close'){Object.assign(b,{tabs:[],activeTab:null,takeover:false,vision:false,runAccess:false})}
  syncActive()
 }else if(t==='interactionComputerList'){c.windows=classed?[target]:[];classed=true}
 else if(t==='interactionComputerSelect'){assert.deepEqual(v,{targetId:uid});c.target=target}
 else if(t==='interactionComputerClear'){c.target=null;c.windows=[]}
 else if(t==='permission'){state.permission={...state.permission,mode:v}}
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
 await click('#interaction-shortcut');assert.equal(await has('#interaction-panel'),true)
 assert.equal(await has('#ix-url'),false);assert.equal(log.length,0,'opening panel does not grant or navigate')
 await click('#ix-browser-enable');await until(()=>has('#ix-url'),'browser enabled')
 await input('#ix-url','javascript:void(0)');await click('.ix-open');assert.equal(log.filter(x=>x.t==='interactionBrowser').length,0);assert.equal(await has('.ix-error'),true)
 await input('#ix-url','https://docs.example.test/start');await click('.ix-open');await until(()=>has('#ix-origin'),'browser open')
 assert.equal(await get('#ix-origin'),'https://docs.example.test');assert.equal(await has('[data-browser-tab="tab-1"]'),true)
 await click('#ix-new-tab');assert.equal(await get('.ix-address label'),'新标签网址')
 await input('#ix-url','https://app.example.test/form?a=1');await click('.ix-open')
 assert.equal(log.at(-1).v.action,'newTab');assert.equal(await get('#ix-origin'),'https://app.example.test')
 assert.equal(await has('[data-browser-tab="tab-2"]'),true)
 await click('[data-browser-tab="tab-1"]');assert.equal(await get('#ix-origin'),'https://docs.example.test')
 assert.equal(await js('document.querySelector("#ix-browser-vision").checked'),false)
 await click('#ix-browser-vision');assert.equal(log.at(-1).t,'interactionBrowserVision');assert.equal(log.at(-1).v,true)
 await click('#ix-browser-vision');assert.equal(log.at(-1).v,false)
 await snapUI('p62-browser-ready',1180,900)
 state.busy=state.active;state.interaction.browser.runAccess=true;state.tasks=[{id:state.active,runId:'active-run',status:'处理中',title:'示例任务'}];update();await wait(100)
 assert.equal(await js('document.querySelector("#ix-new-tab").disabled'),true)
 assert.equal(await js('document.querySelector("#ix-browser-vision").disabled'),true)
 assert.equal(await js('document.querySelector("[data-browser-tab=tab-2]").disabled'),true)
 await click('#ix-takeover');assert.equal(log.at(-1).v.action,'takeover');assert.ok((await get('.ix-control-status')).includes('Agent 网页操作已暂停'))
 assert.equal(await js('document.querySelector("#ix-new-tab").disabled'),false)
 assert.equal(await js('document.querySelector("#ix-browser-vision").disabled'),true)
 assert.equal(await js('document.querySelector("[data-browser-tab=tab-2]").disabled'),false)
 await click('[data-browser-tab="tab-2"]');assert.equal(await get('#ix-origin'),'https://app.example.test')
 await click('#ix-release');assert.equal(log.at(-1).v.action,'switchTab','opening confirmation is not release');assert.equal(await has('#ix-release-confirm'),true)
 assert.ok((await get('.ix-release-confirm')).includes('本轮 Agent 不会恢复控制'))
 await snapUI('p62-takeover-confirm',1180,900);await snapUI('p62-takeover-compact',680,740)
 await click('#ix-release-confirm');assert.equal(log.at(-1).v.action,'release');assert.ok((await get('.ix-control-status')).includes('本轮 Agent 不可操作'));assert.equal(await js('document.querySelector("#ix-new-tab").disabled'),true)
 state.busy=null;state.tasks=[];update();await wait(90)
 await click('[data-browser-tab-close="tab-2"]');assert.equal(await has('[data-browser-tab="tab-2"]'),false);assert.equal(await get('#ix-origin'),'https://docs.example.test')
 await click('[aria-label="关闭浏览器窗口"]');assert.equal(await has('#ix-origin'),false)
 await click('#ix-browser-enable');assert.equal(await has('#ix-url'),false)
 await click('#settings-back');const s=state.sessions[0]
 s.messages=[{id:'o1',turnId:'r1',role:'assistant',model:'demo-1',runState:'succeeded',text:'已完成。',tools:[
  {callId:'c1',name:'browser_type',args:{text:'SENSITIVE_SAMPLE_INPUT'},label:'SENSITIVE_SAMPLE_LABEL',output:'SENSITIVE_SAMPLE_RESULT',phase:'success',status:'已完成'},
  {callId:'c2',name:'browser_future',args:{text:'SENSITIVE_SAMPLE_UNKNOWN'},label:'SENSITIVE_SAMPLE_LABEL2',output:'SENSITIVE_SAMPLE_RESULT2',phase:'success',status:'已完成'},
  {callId:'c3',name:'browser_screenshot',args:{},label:'SENSITIVE_SAMPLE_LABEL3',output:'data:image/png;base64,SENSITIVE_SAMPLE_IMAGE',phase:'success',status:'已完成'}]}]
 update();await click('.operation-toggle');for(const n of [1,2,3])await click('details.tool-event:nth-child('+n+') summary')
 assert.ok(!(await get('body')).includes('SENSITIVE_SAMPLE'),'interaction audit omits even unknown browser_ tool sensitive values')
 assert.ok((await get('body')).includes('向网页输入'));assert.ok((await get('body')).includes('浏览器操作'))
 state.permission={mode:'default',available:true};state.busy=state.active;state.awaiting=true;state.tasks=[{id:state.active,runId:'r2',title:'示例任务',approvalId:'a1'}];state.approval={permissionMode:'default',id:'a1',runId:'r2',sessionId:state.active,kind:'browser',title:'输入网页文本',detail:'目标：https://app.example.test\n控件：联系信息（名称）\n输入：测试名称',risk:'此操作仅输入指定文本。'}
 update();await until(()=>has('#allow'),'approval panel')
 assert.ok((await get('article[role="dialog"]')).includes('输入：测试名称'));assert.ok((await get('article[role="dialog"]')).includes('https://app.example.test'));assert.ok((await get('article[role="dialog"]')).includes('允许本次浏览器操作？'))
 await click('#approval-full');assert.equal(state.permission.mode,'full');assert.equal(state.approval.id,'a1');assert.ok((await get('article[role="dialog"]')).includes('权限已切换'))
 await click('#approval-default');assert.equal(state.permission.mode,'default');assert.equal(state.approval.id,'a1');assert.equal(await get('#allow'),'仅允许本次')
 await click('#deny');assert.equal(log.at(-1).v.allow,false)
 state.busy=state.active;state.awaiting=true;state.tasks=[{id:state.active,runId:'r3',title:'示例任务',approvalId:'a2'}];state.approval={id:'a2',runId:'r3',sessionId:state.active,kind:'browser',title:'批准网页网络提交',detail:'POST https://app.example.test/form\n请求摘要：测试联系信息',risk:'此操作将信息发送至指定网站。'}
 update();await until(()=>has('#allow'),'network approval');assert.ok((await get('article[role="dialog"]')).includes('POST https://app.example.test/form'));assert.ok((await get('article[role="dialog"]')).includes('请求摘要'));await click('#deny')
 assert.equal(err.length,0,JSON.stringify(err));console.log('P62 RENDERER OK: synthetic IPC; tab navigation, busy-mode takeover, explicit release, approval privacy & running permission switching.');app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
