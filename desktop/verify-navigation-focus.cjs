// The actual shipped renderer, with a synthetic project and no installed profile or external requests.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.MANBO_NAV_FIXTURE,baseline=process.env.MANBO_NAV_BASELINE==='1',visual=process.env.MANBO_NAV_VISUAL==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-nav-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('Isolated navigation fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const s={id:'a',title:'fixture',projectId:'p',root:'D:\\Synthetic\\nav',model:'offline',messages:[],messageCount:0}
const state={rendererScope:'nav-owner',logged:true,revision:0,account:'fixture',active:'a',sessions:[s,{...s,id:'b',projectId:null,root:null,title:'other'}],projects:[{id:'p',name:'project',root:s.root}],models:['offline'],permission:{mode:'default'},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},agentProfiles:[],mcp:[],interaction:{browser:{allowed:true,embedded:true,tabs:[]},computer:{windows:[]}},context:{model:'offline',knownWindow:false}}
let win,network=0;const calls=[],errors=[],opened=[],directoryOps=[]
let openProjectDirectory
const projectA=path.join(out,'Alpha'),projectB=path.join(out,'中文 项目')
fs.mkdirSync(projectA);fs.mkdirSync(projectB)
s.root=projectA;state.projects[0].root=projectA
state.projects.push({id:'second',name:'中文项目',root:projectB},{id:'missing',name:'已移动项目',root:path.join(out,'missing')})
ipcMain.handle('action',async(_,type,value,owner)=>{if(type!=='state'){assert.equal(owner,state.active)
  if(type==='openProjectDirectory'){
    directoryOps.push(value)
    try{await openProjectDirectory({key:'fixture',projects:state.projects},state.rendererScope,value,async p=>{opened.push(p);return ''})}
    catch(e){return {error:e.message}}
    return {state:structuredClone({...state,revision:++state.revision})}
  }
  if(type==='toggleProject'){const p=state.projects.find(p=>p.id===value);p.collapsed=!p.collapsed;return {state:structuredClone({...state,revision:++state.revision})}}
  calls.push(type);if(type==='renameSession')s.title=value.title;else if(type==='pinSession')s.pinned=!s.pinned;else throw Error('Unexpected '+type)}return {state:structuredClone({...state,revision:++state.revision})}})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=x=>win.webContents.executeJavaScript(x),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),focused=s=>js('document.activeElement===('+node(s)+')')
const until=async(f,label)=>{for(let i=0;i<90;i++){if(await f())return;await wait(20)}throw Error('Timeout: '+label)}
const input=(m,p)=>win.webContents.debugger.sendCommand('Input.'+m,p)
const keys={F10:121,Enter:13,Tab:9,Escape:27,ArrowDown:40,ArrowUp:38,End:35,Home:36}
async function key(k,shift=false){for(const type of [k==='Enter'?'keyDown':'rawKeyDown','keyUp'])await input('dispatchKeyEvent',{type,key:k,code:k,windowsVirtualKeyCode:keys[k],modifiers:shift?8:0,...(type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})});await wait(35)}
async function click(sel,button='left'){const {x,y}=await js('(()=>{const n='+node(sel)+';n.scrollIntoView({block:"nearest"});const r=n.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()');for(const type of ['mouseMoved','mousePressed','mouseReleased'])await input('dispatchMouseEvent',{type,x,y,...(type==='mouseMoved'?{}:{button,clickCount:1})});await wait(40)}
async function bounds(sel){assert.ok(await js('(()=>{const n='+node(sel)+',r=n.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()'),sel+' accessible bounds')}
async function capture(name){await wait(80);if(visual){const painted=new Promise(r=>win.webContents.once('paint',r));win.webContents.invalidate();await Promise.race([painted,wait(600)])}const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())}
const sessionTrigger='[data-session-menu="a"]',projectTrigger='[data-project-menu="p"]',first='.side-context [data-action="rename"]',accountFirst='.identity-menu button'
async function projectContext(width){
  const row='[data-project-toggle="second"]',action='[data-action="open-directory"]',before=opened.length
  const collapsed=await js(node(row)+'.getAttribute("aria-expanded")')
  await click(row,'right');await until(()=>has(action),'project context menu');await bounds(action)
  assert.equal(await js(node(row)+'.getAttribute("aria-expanded")'),collapsed)
  if(visual)await capture('project-context-'+width)
  await click(action);await until(async()=>!await has(action),'dismiss') // closed by selection
  assert.deepEqual(opened.slice(before),[projectB]);assert.deepEqual(directoryOps.at(-1),{id:'second',scope:state.rendererScope})
  assert.equal(state.active,'a');assert.equal(await focused(row),true)
  await key('F10',true);await until(()=>has(action),'Shift+F10 menu');await key('Escape');assert.equal(await focused(row),true)
  await click('[data-project-toggle="missing"]','right');await click(action)
  await until(()=>js('document.querySelector(".toast")?.textContent.includes("项目目录不存在")'),'missing directory feedback')
  assert.equal(opened.length,before+1)
  await click(row);await until(()=>js(node(row)+'.getAttribute("aria-expanded")!=='+JSON.stringify(collapsed)),'left toggle unchanged')
  await click(row);await until(()=>js(node(row)+'.getAttribute("aria-expanded")==='+JSON.stringify(collapsed)),'left toggle restores')
  await click(projectTrigger);await click(action);assert.deepEqual(opened.slice(before),[projectB,projectA])
}
async function checkWidth(width){
  win.setContentSize(width,740);await until(()=>js('innerWidth==='+width),'width');await wait(80)
  if(!await has('#wallet'))await click('.sidebar-toggle')
  await until(()=>has('#wallet'),'sidebar');if(visual){await projectContext(width);return}assert.ok(await js('Math.abs(devicePixelRatio-1.5)<.05'))
  await click('#wallet');await bounds('.identity-menu')
  const accountOpensFocused=await focused(accountFirst)
  if(!baseline)await capture('account-'+width)
  if(!baseline){assert.equal(accountOpensFocused,true,'account opens on first item');await key('ArrowDown');assert.equal(await focused('#usage-open'),true);await key('Home');assert.equal(await focused(accountFirst),true)}
  await key('Escape');assert.equal(await has('.identity-menu'),false);if(!baseline)assert.equal(await focused('#wallet'),true)
  await click(projectTrigger);await bounds('.side-context')
  const projectOpensFocused=await focused(first)
  if(!baseline){assert.equal(projectOpensFocused,true);await key('End');assert.equal(await focused('[data-action="archive"]'),true)}
  await key('Escape');if(!baseline)assert.equal(await focused(projectTrigger),true)
  await click(sessionTrigger);await bounds('.side-context')
  const sessionOpensFocused=await focused(first)
  if(!baseline)await capture('thread-menu-'+width)
  if(!baseline){assert.equal(sessionOpensFocused,true);await key('ArrowDown');assert.equal(await focused('[data-action="pin"]'),true);await key('Escape');assert.equal(await focused(sessionTrigger),true);await key('Enter');assert.equal(await focused(first),true)}
  await click(first);await until(()=>has('#rename-input'),'rename');await bounds('.rename-dialog');assert.equal(await focused('#rename-input'),true)
  if(!baseline)await capture('rename-'+width)
  await key('Tab');assert.equal(await focused('.rename-dialog footer button'),true);await key('Escape')
  const renameEscapeFromButton=!await has('#rename-input')
  if(baseline){assert.deepEqual([accountOpensFocused,projectOpensFocused,sessionOpensFocused,renameEscapeFromButton],[false,false,false,false]);await click('.rename-dialog footer button')}
  if(!baseline){
    assert.equal(renameEscapeFromButton,true);await until(()=>focused(sessionTrigger),'rename restores origin')
    await key('Enter');await key('Enter');await until(()=>focused('#rename-input'),'keyboard rename')
    await js('document.querySelector("#rename-input").addEventListener("compositionstart",e=>window.imeTest=e.isTrusted,{once:true})');await input('imeSetComposition',{text:'新',selectionStart:1,selectionEnd:1});await until(()=>js('window.imeTest===true'),'native composition start')
    await key('Escape');assert.equal(await has('#rename-input'),true,'composing Escape never closes rename')
    await input('imeSetComposition',{text:'',selectionStart:0,selectionEnd:0})
    for(let i=0;i<7;i++){await key('Tab',i>=4);assert.ok(await js('document.querySelector(".rename-dialog").contains(document.activeElement)'),'rename keeps keyboard inside')}
    await key('Escape');await until(()=>focused(sessionTrigger),'cancel restore')
    await key('Enter');await key('Tab');assert.equal(await has('.side-context'),false);assert.equal(await js('document.activeElement!==document.body'),true)
    const before=calls.length;await click(sessionTrigger);await click(first);await input('insertText',{text:'!'});await key('Enter');await until(async()=>!await has('#rename-input'),'rename saved')
    assert.equal(await focused(sessionTrigger),true);assert.deepEqual(calls.slice(before),['renameSession'])
    await click(sessionTrigger);await click('[data-action="pin"]');await until(()=>focused(sessionTrigger),'pin/unpin remount restores originating row')
    await click('#wallet');await click('.identity-menu button:nth-last-of-type(2)');await until(()=>has('dialog.preferences[open]'),'settings via account');await key('Escape');await until(async()=>!await has('dialog.preferences[open]'),'close settings')
    assert.equal(await focused('#wallet'),true,'return from account settings to trigger')
  }
  if(!baseline)await projectContext(width)
  console.log(JSON.stringify({width,accountOpensFocused,projectOpensFocused,sessionOpensFocused,renameEscapeFromButton}))
}
;(async()=>{({openProjectDirectory}=await import('./project-explorer.mjs'));const preload=path.join(out,'preload.cjs');fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
win=new BrowserWindow({show:false,width:1240,height:740,useContentSize:true,webPreferences:{preload,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,offscreen:visual}})
win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
await win.loadFile(path.join(out,'index.html'));await until(()=>has('#wallet'),'initial sidebar');win.webContents.debugger.attach('1.3')
await checkWidth(1240);await checkWidth(760);win.webContents.debugger.detach();assert.equal(network,0);assert.deepEqual(calls,baseline||visual?[]:['renameSession','pinSession','renameSession','pinSession']);assert.deepEqual(errors,[])
console.log('NAVIGATION OK '+(baseline?'baseline':'candidate'));app.quit()
})().catch(e=>{console.error(e.stack,errors);app.exit(1)})
