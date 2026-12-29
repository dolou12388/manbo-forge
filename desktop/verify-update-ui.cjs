// Real product Chromium renderer/preload. Updates are simulated trusted IPC
// states only: no model, account, network, installer invocation or app restart.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_UPDATE_UI_FIXTURE
if(!out||!(path.isAbsolute(out)&&path.resolve(out).toLowerCase()===path.resolve(require('node:os').tmpdir()).toLowerCase()&&/^manbo-update-ui-[a-f\d]{32}$/i.test(path.basename(out)))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated temporary fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false}
const base={currentVersion:'0.19.0',status:'disabled',trustMode:'disabled',message:'正式签名发布尚未配置，自动更新暂不可用。',checkingAllowed:false,downloadAllowed:false,installAllowed:false}
const state={revision:0,logged:true,account:'离线示例',active:'session-demo',sessions:[{id:'session-demo',title:'示例会话',model:'示例模型',messages:[],messageCount:0}],projects:[],models:['示例模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',autoSessionTitles:true,interaction:{browser,computer:{windows:[],supported:true,target:null}},updates:{...base}}
const calls=[],network=[],errors=[];let win,liveUpdates
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
const setUpdate=(status,fields={})=>{state.updates={...base,status,trustMode:status==='disabled'?'disabled':'authenticode',message:'',...fields};update()}
ipcMain.handle('action',async(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  assert.equal(owner,state.active);assert.equal(v,undefined);calls.push(t)
  if(liveUpdates&&t==='updateCheck'){await liveUpdates.runtime.check();return {state:snap()}}
  if(t==='updateCheck'){
    assert.equal(state.updates.checkingAllowed,true)
    state.updates={...base,trustMode:state.updates.trustMode,status:'checking',message:'正在检查正式发布版本。'}
  }else if(t==='updateDownload'){
    assert.equal(state.updates.status,'available');assert.equal(state.updates.downloadAllowed,true)
    state.updates={...base,trustMode:state.updates.trustMode,targetTrustMode:state.updates.targetTrustMode,status:'downloading',version:'0.19.1',progress:0}
  }else if(t==='updateInstall'){
    assert.equal(state.updates.status,'ready');assert.equal(state.updates.installAllowed,true)
    assert.equal(state.tasks.length,0);assert.ok(!state.busy&&!state.approval)
    state.updates={...base,trustMode:state.updates.trustMode,targetTrustMode:state.updates.targetTrustMode,status:'ready',version:'0.19.1',message:'离线验收：已接收明确安装请求。'}
  }else throw Error('Unexpected action '+t)
  return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code).catch(e=>{throw Error(code+': '+e.message+'; '+JSON.stringify(errors))}),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
const visible=s=>js('!!'+sel(s))
const text=s=>js(sel(s)+'?.innerText||""')
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(100)}
async function capture(name){
  await js('new Promise(r=>{setTimeout(r,100);requestAnimationFrame(()=>requestAnimationFrame(r))})')
  win.webContents.invalidate();await wait(180);await win.webContents.capturePage();await wait(160);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000);fs.writeFileSync(path.join(out,name+'.png'),buf)
}
async function expectStatus(status){await until(async()=>(await text('.update-status[role="status"] .update-status-title')).includes(status),status)}
function callsEqual(want){assert.deepEqual(calls,want)}
;(async()=>{
  await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:850,useContentSize:true,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>visible('#settings-open'),'entry')
  // Passive account-side indicator is driven only by a verified newer release.
  // Opening it navigates to settings, never starts a check/download/installation.
  assert.equal(await visible('#account-update-badge'),false)
  for(const [status,fields] of [['current',{version:'0.19.0'}],['available',{version:'0.19.0'}],['available',{version:'0.18.9'}],['available',{version:'0.19.1-preview'}],['checking',{version:'0.19.1'}],['error',{version:'0.19.1'}],['available',{version:'0.19.1',trustMode:'disabled'}]]){
    setUpdate(status,fields);await wait(80);assert.equal(await visible('#account-update-badge'),false)
  }
  setUpdate('available',{version:'0.19.1',checkingAllowed:true,downloadAllowed:true,trustMode:'ed25519'})
  await until(()=>visible('#account-update-badge'),'new version badge');assert.equal(await text('#account-update-badge'),'v0.19.1')
  assert.match(await js(sel('#account-update-badge')+'.getAttribute("aria-label")'),/发现新版 v0\.19\.1/);callsEqual([])
  await capture('update-account-new-wide');await click('#account-update-badge');await expectStatus('有可用更新');callsEqual([])
  // New-version entry is opt-in and never substitutes local notes for missing signed text.
  assert.equal(await visible('.release-log'),false)
  const debuggerAPI=win.webContents.debugger;debuggerAPI.attach('1.3')
  const key=async(name,mods=[])=>{const vk={Enter:13,Escape:27,Tab:9}[name];for(const type of [name==='Enter'?'keyDown':'rawKeyDown','keyUp'])await debuggerAPI.sendCommand('Input.dispatchKeyEvent',{type,key:name,code:name,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:mods.includes('shift')?8:0,...(name==='Enter'&&type==='keyDown'?{text:'\r'}:{})});await wait(70)}
  await js(sel('#update-notes-open')+'.focus()');await key('Enter');assert.match(await text('.edition-body'),/暂无更新说明/)
  assert.equal(await js('document.activeElement.id'),'release-log-close')
  await key('Tab',['shift']);assert.ok(await js('document.activeElement===Array.from(document.querySelectorAll(".release-log button")).at(-1)'))
  await key('Tab');assert.equal(await js('document.activeElement.id'),'release-log-close')
  await key('Escape');await until(async()=>!await visible('.release-log'),'native Escape dismisses child only')
  assert.equal(await js('document.activeElement.id'),'update-notes-open',await js("JSON.stringify({focused:document.activeElement.outerHTML.slice(0,200),dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.className)})"))
  assert.equal(await visible('#update-download'),true)
  setUpdate('available',{version:'0.30.0',currentVersion:'0.29.0',trustMode:'ed25519',checkingAllowed:true,downloadAllowed:true,releaseNotes:['合成离线新版摘要']})
  await until(async()=>(await text('.update-status-title')).includes('v0.30.0'),'fixture release updated')
  await click('#update-notes-open')
  assert.match(await text('.edition-body'),/合成离线新版摘要/)
  assert.equal(await js('document.querySelectorAll(".release-log a,.release-log img").length'),0)
  await key('Tab')
  assert.ok(await js('document.querySelector(".release-log").contains(document.activeElement)'))
  await capture('update-log-verified-wide')
  // An unverified/withdrawn feed must also remove an *already open* remote entry.
  setUpdate('error',{currentVersion:'0.29.0',version:'0.30.0',releaseNotes:['合成离线新版摘要']})
  await until(async()=>!(await text('.release-log')).includes('合成离线新版摘要'),'stale release removed')
  await key('Escape');assert.equal(await js('document.activeElement.id'),'release-log-open')
  for(const width of [760,1240]){
    await resize(width);await click('#release-log-open')
    assert.ok(await js('!!document.querySelector(".release-log[open]")'))
    assert.match(await text('.edition-body'),/媒体库/)
    assert.equal(await visible('.release-log [data-version="0.27.2"]'),false)
    await click('.release-edition[data-version="0.28.0"] button');assert.match(await text('.edition-body'),/后台/)
    assert.ok(await js('(()=>{const r=document.querySelector(".release-log").getBoundingClientRect(),a=document.querySelector(".release-log-list");return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&a.scrollWidth<=a.clientWidth+1})()'))
    await capture('update-log-local-'+width)
    await click('#release-log-close');assert.equal(await js('document.activeElement.id'),'release-log-open')
  }
  debuggerAPI.detach()
  setUpdate('available',{version:'0.19.1',checkingAllowed:true,downloadAllowed:true,trustMode:'ed25519'})
  await click('#settings-back');if(!await visible('#wallet'))await click('.sidebar-toggle');await until(()=>visible('#account-update-badge'),'badge nav return')
  setUpdate('downloading',{version:'0.19.1',progress:42});await until(async()=>(await text('#account-update-badge'))==='42%','passive progress')
  await capture('update-account-progress');callsEqual([])
  setUpdate('ready',{version:'0.19.1',installAllowed:true});await until(async()=>(await text('#account-update-badge'))==='待安装','ready badge')
  await resize(760);if(!await visible('#account-update-badge'))await click('.sidebar-toggle')
  await until(()=>visible('#account-update-badge'),'narrow account badge');assert.ok(await js('(()=>{const r=document.querySelector("#account-update-badge").getBoundingClientRect(),w=document.querySelector("#wallet").getBoundingClientRect(),footer=document.querySelector(".identity-footer").getBoundingClientRect();return r.left>=w.right-1&&r.right<=footer.right+1&&r.bottom<=innerHeight+1})()'),'badge beside account, not over sidebar')
  await capture('update-account-ready-narrow');await click('#account-update-badge');await expectStatus('更新已准备就绪');callsEqual([]);assert.equal(await visible('#update-install-confirm'),false)
  await click('#settings-back');await resize(1240);if(!await visible('#wallet'))await click('.sidebar-toggle')
  setUpdate('disabled',{message:base.message});await until(async()=>!await visible('#account-update-badge'),'badge withheld when disabled');callsEqual([])
  await click('#settings-open');await click('#updates-open');await expectStatus('自动更新暂不可用')
  assert.equal(await text('#current-version'),'v0.19.0')
  assert.match(await text('.update-status'),/正式签名发布尚未配置/)
  assert.equal(await visible('#update-install'),false);assert.equal(await visible('#update-download'),false)
  assert.equal(await visible('#update-trust-notice'),false);assert.equal(await visible('#update-check'),false)
  assert.equal(await js('document.querySelectorAll(".update-settings input,.update-settings select,.update-settings a").length'),0,'no feed/cert setting')
  await click('#release-log-open');assert.match(await text('.edition-body'),/暂无更新说明/);await click('#release-log-close')
  await capture('update-ui-disabled');callsEqual([])
  // Runtime drives transitions; entering the page never starts network or IPC.
  setUpdate('idle',{checkingAllowed:true});await expectStatus('尚未检查更新');callsEqual([])
  await click('#update-check');await expectStatus('正在检查更新')
  assert.equal(await js(sel('#update-check')+'.disabled'),true);await click('#update-check');callsEqual(['updateCheck'])
  setUpdate('current',{checkingAllowed:true,message:'当前已经是最新正式版本。'});await expectStatus('已是最新版本')
  await click('#update-check');await expectStatus('正在检查更新')
  setUpdate('available',{version:'0.19.1',checkingAllowed:true,downloadAllowed:true});await expectStatus('有可用更新')
  assert.match(await text('.update-status-title'),/v0\.19\.1/)
  await click('#update-download');await expectStatus('正在下载更新')
  assert.equal(await js(sel('progress')+'.value'),0)
  setUpdate('downloading',{version:'0.19.1',progress:35.3});await until(async()=>(await text('.update-progress')).includes('35%'),'progress')
  assert.equal(await js(sel('progress')+'.value'),35);await capture('update-ui-downloading')
  setUpdate('error',{checkingAllowed:true,message:'下载中断，请重新检查更新。'});await expectStatus('更新未完成')
  assert.match(await text('.update-status'),/下载中断/);await capture('update-ui-error')
  assert.equal(await visible('#update-install'),false);callsEqual(['updateCheck','updateCheck','updateDownload'])
  await click('#update-check');await expectStatus('正在检查更新')
  setUpdate('available',{version:'0.19.1',checkingAllowed:true,downloadAllowed:true});await expectStatus('有可用更新');await click('#update-download');await expectStatus('正在下载更新')
  setUpdate('ready',{version:'0.19.1',installAllowed:true});await expectStatus('更新已准备就绪')
  const beforeInstall=['updateCheck','updateCheck','updateDownload','updateCheck','updateDownload']
  callsEqual(beforeInstall)
  // Confirmation may be cancelled, and active work invalidates the confirmation.
  await click('#update-install');assert.equal(await visible('#update-install-confirm'),true);callsEqual(beforeInstall)
  await click('#update-cancel');assert.equal(await visible('#update-install-confirm'),false);callsEqual(beforeInstall)
  await click('#update-install');assert.equal(await visible('#update-install-confirm'),true)
  state.busy=state.active;state.tasks=[{id:state.active,runId:'sample-run',status:'处理中',title:'不可被更新中断的任务'}];update()
  await until(async()=>!await visible('#update-install-confirm'),'busy closes confirm')
  assert.equal(await js(sel('#update-install')+'.disabled'),true);await click('#update-install');callsEqual(beforeInstall)
  await capture('update-ui-busy')
  state.busy=null;state.tasks=[];update();await until(()=>js('!'+sel('#update-install')+'.disabled'),'idle install ready')
  await click('#update-install')
  for(const width of [850,1240,1600]){
    await resize(width)
    assert.ok(await js('document.querySelector(".pref-scroll").scrollWidth<=document.querySelector(".pref-scroll").clientWidth+1'))
    assert.ok(await js('document.querySelector("#update-install-confirm").getBoundingClientRect().right<=innerWidth+1'))
    await capture('update-ui-confirm-'+width)
  }
  // An update release changed while confirming: confirmation is invalidated.
  setUpdate('ready',{version:'0.19.2',installAllowed:true});await until(async()=>!await visible('#update-install-confirm'),'new release invalidated confirmation');callsEqual(beforeInstall)
  setUpdate('ready',{version:'0.19.1',installAllowed:true});await until(async()=>(await text('.update-status-title')).includes('v0.19.1'),'version restored')
  await wait(100);await click('#update-install');await until(()=>visible('#update-install-confirm'),'confirmation visible');await click('#update-install-confirm')
  const normalInstall=beforeInstall.concat('updateInstall')
  callsEqual(normalInstall);assert.match(await text('.update-status'),/已接收明确安装请求/)
  assert.equal(await visible('#update-trust-notice'),false)
  // The user requested removing the redundant status-area banner, not the
  // installation caveat or any signature/failure enforcement.
  setUpdate('available',{version:'0.19.1',trustMode:'ed25519',targetTrustMode:'ed25519',checkingAllowed:true,downloadAllowed:true});await expectStatus('有可用更新')
  assert.equal(await visible('#update-trust-notice'),false)
  assert.doesNotMatch(await text('.update-settings'),/临时签名 · Ed25519|以固定公钥核验发布签名及完整性/)
  assert.equal(await visible('#update-trust-migration'),false);callsEqual(normalInstall)
  await capture('update-ui-temporary-available')
  setUpdate('ready',{version:'0.19.1',trustMode:'ed25519',targetTrustMode:'ed25519',installAllowed:true});await expectStatus('更新已准备就绪')
  callsEqual(normalInstall);assert.equal(await visible('#update-install-confirm'),false)
  await click('#update-install');assert.match(await text('#update-trust-confirm'),/未验证可信 Windows Authenticode/)
  assert.match(await text('#update-install-confirm'),/接受临时限制/)
  callsEqual(normalInstall);await capture('update-ui-temporary-confirm')
  await click('#update-cancel');assert.equal(await visible('#update-trust-confirm'),false);callsEqual(normalInstall)
  await click('#update-install');await click('#update-install-confirm')
  const temporaryInstall=normalInstall.concat('updateInstall');callsEqual(temporaryInstall)
  // If the target trust mode changes on the same version, obtain fresh acknowledgement.
  setUpdate('ready',{version:'0.19.1',trustMode:'ed25519',targetTrustMode:'ed25519',installAllowed:true});await expectStatus('更新已准备就绪')
  await until(()=>js('!!'+sel('#update-install')+'&&!'+sel('#update-install')+'.disabled'),'temporary re-confirm enabled after previous fixture request')
  await click('#update-install');await until(()=>visible('#update-trust-confirm'),'temporary confirmation')
  setUpdate('ready',{version:'0.19.1',trustMode:'ed25519',targetTrustMode:'authenticode',installAllowed:true})
  await until(async()=>!await visible('#update-install-confirm'),'trust transition closes old confirmation')
  assert.match(await text('#update-trust-migration'),/失败不会回退到临时模式/)
  callsEqual(temporaryInstall);await click('#update-install')
  assert.match(await text('#update-trust-confirm'),/不再接受临时模式更新/)
  assert.doesNotMatch(await text('#update-install-confirm'),/接受临时限制/)
  callsEqual(temporaryInstall);await capture('update-ui-migration-confirm')
  await click('#update-install-confirm');callsEqual(temporaryInstall.concat('updateInstall'))
  setUpdate('disabled');await expectStatus('自动更新暂不可用')
  assert.equal(await visible('#update-trust-notice'),false);assert.equal(await visible('#update-install'),false)
  callsEqual(temporaryInstall.concat('updateInstall'))
  liveUpdates=await require('./verify-changelog-runtime.cjs').openFixture(out,u=>{state.updates=u;update()})
  try{
    state.updates=liveUpdates.runtime.view();update();await expectStatus('尚未检查更新')
    // The real packaged updater compares against this test process's Electron
    // version, so choose a synthetic target higher than Electron as well.
    liveUpdates.serve('900000.0.1',['signed text']);await click('#update-check')
    await until(()=>['available','error'].includes(liveUpdates.runtime.view().status),'signed runtime result')
    assert.equal(liveUpdates.runtime.view().status,'available',JSON.stringify(liveUpdates.runtime.evidence()))
    await expectStatus('有可用更新');await click('#update-notes-open');assert.match(await text('.edition-body'),/signed text/)
    await click('#release-log-close')
    liveUpdates.serve('900000.0.2',null);await click('#update-check');await until(()=>liveUpdates.runtime.view().status==='available','legacy runtime result')
    await expectStatus('有可用更新');await click('#update-notes-open');assert.match(await text('.edition-body'),/暂无更新说明/);await click('#release-log-close')
    liveUpdates.serve('900000.0.3',['signed text'],true);await click('#update-check');await expectStatus('更新未完成')
    assert.equal(await visible('#update-notes-open'),false);assert.equal(await visible('#update-download'),false)
    assert.equal(liveUpdates.runtime.view().releaseNotes,undefined)
    assert.deepEqual(liveUpdates.calls,['latest.yml','latest.yml','latest.yml']);assert.deepEqual(liveUpdates.unexpected,[])
  }finally{liveUpdates.close();liveUpdates=null}
  assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  console.log('UPDATE RENDERER OK: account badge verified newer only, passive progress/ready and narrow navigation, disabled formal config, current version, explicit checks, latest/available, progress/errors/retry, download-ready, confirmation/cancel/busy/version/trust invalidation, 850/1240/1600 bounds, redundant Ed25519 banner absent but installation and migration warnings retained, local release history, 760/1240 widths, keyboard Escape and focus restoration, actual Ed25519 feed → Electron updater → version-bound UI, legacy no notes, corrupted signed notes blocked, no external network or installation.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
