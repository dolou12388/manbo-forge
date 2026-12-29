// Production renderer + synthetic settings broker. Never uses an installed profile,
// starts an updater or contacts a model, website, desktop target or private account.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_SETTINGS_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-settings-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated settings fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const roster=[{id:'front',name:'界面设计师',model:'fixture-claude',capability:'页面布局、组件和交互',enabled:true},{id:'backend',name:'后端工程师',model:'fixture-gpt',capability:'API 接口、数据库和联调',enabled:true}]
const state={logged:true,revision:0,account:'合成账号',active:'a',sessions:[{id:'a',title:'合成会话',model:'fixture-gpt',messages:[],messageCount:0}],projects:[],models:['fixture-gpt','fixture-claude'],agentProfiles:roster,permission:{mode:'default',globalMode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',autoSessionTitles:true,interaction:{browser:{allowed:true,enabled:true,embedded:true,tabs:[],open:false,vision:false},computer:{windows:[],supported:true}},updates:{status:'available',checkingAllowed:true,downloadAllowed:true,currentVersion:'0.19.0',version:'0.19.1',trustMode:'ed25519',message:'已找到可用更新。'}}
Object.assign(state,{taskNotifications:true,taskNotices:[]})
let win,network=0;const errors=[],calls=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,v,owner)=>{
  if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value:v})
  if(type==='autoSessionTitles')state.autoSessionTitles=v
  else if(type==='taskNotifications'){assert.equal(typeof v,'boolean');state.taskNotifications=v;if(!v)state.taskNotices=[]}
  else if(type==='taskNotificationDismiss')state.taskNotices=state.taskNotices.filter(x=>x.id!==v)
  else if(type==='taskNotificationOpen'){assert.ok(state.taskNotices.some(x=>x.id===v));state.taskNoticeNavigation={nonce:'synthetic-nav',id:'a',runId:'run-a'};state.taskNotices=[]}
  else if(type==='searchEngine')state.searchEngine=v
  else if(type==='model')state.sessions[0].model=v
  else if(type==='globalPermission')state.permission.globalMode=v
  else if(type==='saveAgentProfile'){const p=roster.find(p=>p.id===v.id);if(p)Object.assign(p,v);else roster.push({...v,id:'new'})}
  else if(type==='removeAgentProfile'){const i=roster.findIndex(p=>p.id===v.id);assert.ok(i>=0);roster.splice(i,1)}
  else if(type==='interactionBrowserEnable')Object.assign(state.interaction.browser,{allowed:v,enabled:v})
  else if(type==='interactionBrowserVision')state.interaction.browser.vision=v
  else if(type==='interactionBrowserViewport'){}
  else if(type==='interactionComputerList')state.interaction.computer.windows=[{targetId:'window',label:'合成计算器'}]
  else if(type==='interactionComputerSelect'){assert.equal(v.targetId,'window');state.interaction.computer.target=state.interaction.computer.windows[0]}
  else if(type==='interactionComputerClear')state.interaction.computer.target=null
  else if(type==='updateCheck'){}
  else if(type==='updateDownload')Object.assign(state.updates,{status:'ready',installAllowed:true,message:'已通过发布签名和完整性校验。'})
  else throw Error('Unexpected fixture action '+type)
  update();return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
const node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s))
const until=async(fn,name)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await js(node(s)+'.click()');await wait(35)}
const option=(s,v)=>js('(()=>{const e='+node(s)+';e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()')
const fill=(s,v)=>js('(()=>{const e='+node(s)+';Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const contains=(s,x)=>js(node(s)+'.innerText.includes('+JSON.stringify(x)+')')
async function shot(name,selector,width){
  win.setContentSize(width,790);await until(()=>js('innerWidth==='+width),'viewport '+width)
  await js('window.dispatchEvent(new Event("resize"))');await wait(120)
  await js(node(selector)+'.scrollIntoView({block:"nearest"})')
  assert.ok(await js('(()=>{const n=document.querySelector(".pref-scroll");const p=n.getBoundingClientRect();return n.scrollWidth<=n.clientWidth+2&&p.left>=0&&p.right<=innerWidth+2})()'),'settings overflow '+name)
  // Simulated 150% DPI: verify real painted frames instead of CSS-only assumptions.
  assert.ok(await js('devicePixelRatio>=1.45'))
  win.webContents.invalidate();await win.webContents.capturePage();await wait(250)
  const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
  const preload=path.join(out,'ui-preload.cjs')
  fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron')
  contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>has('#team-mode'),'composer')
  await click('#team-mode');await until(()=>has('#team-quick-settings'),'quick team menu');await click('#team-quick-settings');await until(()=>has('dialog.preferences[open] #auto-enable'),'settings')
  await click('#general-open');await until(()=>has('#auto-session-titles'),'general')
  await shot('general-1240','.pref-content h1',1240);await shot('general-760','#global-permission',760)
  assert.equal(await js(node('#task-notifications')+'.checked'),true)
  await click('#task-notifications');await until(()=>state.taskNotifications===false,'task notification opt-out')
  await shot('general-notifications-off-760','#task-notifications',760)
  await click('#task-notifications');await until(()=>state.taskNotifications===true,'task notification re-enable')
  await fill('.pref-search input','提醒');await until(()=>has('#general-open'),'notification setting search')
  await fill('.pref-search input','');await until(()=>has('#team-open'),'notification search cleared')
  assert.ok(await js('Array.from(document.querySelectorAll(".pref-nav-links button")).every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1})'),'narrow nav without hidden categories')
  await fill('.pref-search input','mcp');await until(()=>has('#mcp-open'),'narrow search')
  assert.equal(await has('#team-open'),false);await fill('.pref-search input','');await until(()=>has('#team-open'),'search cleared')
  await option('select[aria-label="当前会话模型"]','fixture-claude');await until(()=>state.sessions[0].model==='fixture-claude','change model')
  await click('#auto-session-titles');await until(()=>state.autoSessionTitles===false,'toggle title')
  await option('#search-engine','ddg');await until(()=>state.searchEngine==='ddg','change search')
  await option('#global-permission','full');await until(()=>state.permission.globalMode==='full','change permission')
  assert.ok(await contains('.pref-content','费用'));assert.ok(await contains('.pref-content','搜索词'));assert.equal(await js('document.querySelector("#global-permission").value'),'full');assert.deepEqual(await js('Array.from(document.querySelector("#global-permission").options).map(o=>o.value)'),['default','full']);assert.ok(await js('!!document.querySelector("#global-permission-note").textContent.trim()'))
  await click('#team-open');await click('#auto-enable');await until(()=>has('#auto-pool'),'auto roster')
  await option('#auto-limit','2');await click('#peer-collaboration');await until(()=>contains('.ar-peer-setting','6'),'peer cost')
  await shot('team-auto-1240','.ar-turn',1240)
  await click('#team-enable');await until(()=>has('.pref-assistant'),'manual')
  await option('select[aria-label="助手 1 成员"]','front');await option('select[aria-label="助手 2 成员"]','backend');await until(()=>contains('.pref-assistant:nth-child(2) .ar-pool','fixture-gpt'),'manual member selection')
  await shot('team-manual-760','.ar-turn',760)
  await click('[data-agent-edit="front"]');await until(()=>has('#agent-editor'),'edit')
  await shot('team-editor-760','#agent-editor',760)
  await fill('#agent-name','交互设计师');await click('#agent-save');await until(()=>roster[0].name==='交互设计师','member save')
  await click('#team-off');await until(()=>js('document.querySelector("#team-off").checked&&!document.querySelector(".pref-assistant")&&!document.querySelector("#auto-route")'),'explicit no collaboration')
  await click('#interaction-open');await until(()=>has('#ix-browser-enable'),'interaction')
  await shot('interaction-1240','#ix-title',1240);await shot('interaction-760','#ix-title',760)
  await click('#ix-browser-vision');await until(()=>state.interaction.browser.vision===true,'vision')
  await click('#ix-list');await until(()=>has('#ix-window'),'window list');await option('#ix-window','window');await click('#ix-connect');await until(()=>has('#ix-target'),'connect')
  await click('#ix-disconnect');await until(()=>!state.interaction.computer.target,'disconnect')
  await click('#ix-browser-enable');await until(()=>!state.interaction.browser.allowed,'disable browser')
  await click('#ix-browser-enable');await until(()=>state.interaction.browser.allowed,'enable browser')
  await click('#updates-open');await until(()=>has('#update-download'),'updates')
  await shot('update-1240','.update-settings',1240);await click('#update-check');await click('#update-download')
  await until(()=>has('#update-install'),'ready')
  await click('#update-install');await until(()=>has('#update-install-confirm'),'explicit confirmation')
  assert.ok(await contains('#update-trust-confirm','Authenticode'))
  await shot('update-confirm-760','#update-install-confirm',760)
  await click('#update-cancel');await until(async()=>!(await has('#update-install-confirm')),'cancel confirmation')
  await click('#settings-back');await until(async()=>!(await has('dialog.preferences')),'return to chat')
  // Check actual, uncluttered product popup at the narrowest desktop width.
  win.setContentSize(760,560);await until(()=>js('innerWidth===760'),'narrow popup')
  state.taskNotices=[{id:'fixture-popup',kind:'approval',text:'任务等待你的审批'}];update()
  await until(()=>has('[data-task-notice="approval"]'),'narrow task popup')
  assert.ok(await js('(()=>{const e=document.querySelector(".task-progress-notices"),r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight})()'))
  assert.equal(await js(node('.task-progress-note')+'.textContent'),'任务等待你的审批')
  await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await win.webContents.capturePage();await wait(200)
  fs.writeFileSync(path.join(out,'task-notification-760.png'),(await win.webContents.capturePage()).toPNG())
  const opened=calls.length;await click('[data-task-notice="approval"] .task-progress-open');await until(async()=>!await has('.task-progress-notices'),'notification click handled')
  assert.deepEqual(calls.slice(opened),[{type:'taskNotificationOpen',value:'fixture-popup'}])
  state.taskNotices=[{id:'fixture-dismiss',kind:'succeeded',text:'任务已完成'}];update()
  await until(()=>has('[data-task-notice="succeeded"]'),'new completion')
  await click('[data-task-notice="succeeded"] button[aria-label="关闭任务提醒"]');await until(async()=>!await has('.task-progress-notices'),'dismiss completion')
  assert.equal(network,0);assert.deepEqual(errors,[])
  assert.ok(!calls.some(c=>c.type==='updateInstall'||c.type==='send'))
  console.log('SETTINGS UI OK: 1240/760 150% DPI; general preference actions; auto/manual roster, peer cost and member editor; browser toggle/vision; computer list/select/clear; update check/download/cancel confirm; zero network traffic or real operations.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
