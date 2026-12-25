// Real renderer/preload and native ICO on an isolated temporary test app.
// No account authorization or model request. Only synthetic state is supplied.
const {app,BrowserWindow,ipcMain,session,nativeImage}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_FORGE_UI_FIXTURE
if(!out||!(path.isAbsolute(out)&&path.resolve(out).toLowerCase()===path.resolve(require('node:os').tmpdir()).toLowerCase()&&/^manbo-forge-ui-[a-f\d]{32}$/i.test(path.basename(out)))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated temporary fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false}
const state={revision:0,logged:false,local:true,account:'离线示例',active:'session-demo',sessions:[{id:'session-demo',title:'欢迎体验',model:'示例模型',messages:[],messageCount:0}],projects:[],models:['示例模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',autoSessionTitles:true,interaction:{browser,computer:{windows:[],supported:true,target:null}},updates:{currentVersion:'0.19.1',status:'disabled',message:'正式签名发布尚未配置。',checkingAllowed:false,downloadAllowed:false,installAllowed:false}}
const calls=[],network=[],errors=[];let win
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  assert.equal(owner,state.active);calls.push(t)
  if(t==='interactionBrowserViewport'){assert.equal(v.visible,false);return {state:snap()}}
  throw Error('Unexpected action '+t)
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code).catch(e=>{throw Error(code+': '+e.message+'; '+JSON.stringify(errors))}),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
const visible=s=>js('!!'+sel(s))
const text=s=>js(sel(s)+'?.innerText||""')
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(100)}
async function capture(name){
  win.webContents.invalidate();await wait(180);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000);fs.writeFileSync(path.join(out,name+'.png'),buf)
}
const matchMark=async(selector)=>{
  const svg=fs.readFileSync(path.join(out,'forge-icon.svg'),'utf8')
  assert.ok(await js('(()=>{const expected=new DOMParser().parseFromString('+JSON.stringify(svg)+',"image/svg+xml");const actual='+sel(selector)+';const geometry=n=>[...n.querySelectorAll("rect,path")].map(el=>[el.tagName.toLowerCase(),...["fill","width","height","rx","d"].map(k=>el.getAttribute(k))]);return JSON.stringify(geometry(actual))===JSON.stringify(geometry(expected))})()'),selector+' matches the official vector')
}
;(async()=>{
  await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  const icon=path.join(out,'forge-icon.ico')
  const img=nativeImage.createFromPath(icon);assert.ok(!img.isEmpty(),'actual Electron ICO decode')
  win=new BrowserWindow({show:false,width:1240,height:850,useContentSize:true,autoHideMenuBar:true,icon,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>visible('.login h1'),'login entry')
  assert.equal(await js('document.title'),'Manbo Forge');await until(()=>win.getTitle()==='Manbo Forge','native title')
  assert.equal(await text('.login h1'),'登录 Manbo Forge')
  assert.equal(await text('.login .brand'),'Manbo Forge')
  assert.match(await text('#browser'),/使用 ManboAPI 账号登录/)
  await matchMark('.login .brand .mark');await matchMark('.login .art g')
  await capture('forge-login-1240')
  await click('#manual')
  assert.match(await text('.login form'),/使用 ManboAPI 密钥连接模型/)
  assert.match(await text('.envlogin'),/ManboAPI 密钥/)
  assert.deepEqual(calls,[])
  state.logged=true;update()
  await until(()=>visible('.welcome-mark .mark'),'logged-in welcome')
  assert.equal(await text('.side .brand'),'Manbo Forge');await matchMark('.side .mark');await matchMark('.welcome-mark .mark')
  for(const width of [850,1240,1600]){
    await resize(width)
    assert.ok(await js('document.body.scrollWidth<=innerWidth+1'))
    assert.ok(await js('document.querySelector(".side-brand .brand").getBoundingClientRect().right<=document.querySelector(".side").getBoundingClientRect().right+1'))
    await capture('forge-welcome-'+width)
  }
  state.sessions[0].messages=[{role:'user',text:'你好，帮我了解一下这个项目。'},{role:'assistant',text:'你好！我可以协助分析项目、查阅资料并组织后续工作。',model:'示例模型'}];state.sessions[0].messageCount=2;update()
  await until(()=>visible('.answer .author'),'assistant response')
  assert.equal(await text('.author strong'),'Manbo Forge')
  await matchMark('.author .mark');await resize(1240);await capture('forge-chat')
  await click('#settings-open');await click('#updates-open')
  assert.match(await text('.update-settings'),/Manbo Forge/)
  assert.equal(await text('#current-version'),'v0.19.1')
  await capture('forge-version')
  await click('#profile-open');assert.match(await text('.pref-profile'),/ManboAPI 账户/);await click('#settings-back')
  // Browser empty dock copy uses new brand and retains manual-open behavior.
  await click('#browser-shortcut');await until(()=>visible('.ix-dock-empty'),'empty manual browser')
  assert.match(await text('.ix-dock-empty'),/Manbo Forge/)
  await capture('forge-browser')
  assert.doesNotMatch(await text('body'),/Manbo Agent/)
  assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  assert.ok(calls.every(c=>c==='interactionBrowserViewport'))
  console.log('FORGE RENDERER OK: native ICO/title, login/auth platform wording, vector consistency, new chat and assistant, browser, settings/update brand, 850/1240/1600 layout; no network or actual account.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
