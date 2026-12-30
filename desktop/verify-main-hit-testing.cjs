const {app,BrowserWindow,ipcMain,session,screen}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const os=require('node:os'),out=process.env.MANBO_MAIN_HIT_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-main-hit-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('isolated fixture required')
const mode='product'
app.setPath('userData',path.join(out,'profile-'+mode));app.setPath('temp',path.join(out,'temp'));app.commandLine.appendSwitch('disable-background-networking')
const wait=ms=>new Promise(r=>setTimeout(r,ms)),model='offline'
const long=Array.from({length:80},(_,i)=>'### Synthetic section '+i+'\n\nSynthetic long text '+i).join('\n\n')
const responses=Array.from({length:60},(_,i)=>[{role:'user',id:'q'+i,turnId:'turn'+i,text:'Synthetic query'},{role:'assistant',id:'a'+i,turnId:'turn'+i,runState:'succeeded',model,text:i===59?long:'Synthetic result',tools:[]}]).flat()
const mk=(id,rows)=>({id,title:'Synthetic '+id,model,messages:rows,messageCount:rows.length})
const state={rendererScope:'isolated-owner',logged:true,active:'a',account:'fixture',revision:0,sessions:[mk('a',responses),mk('b',responses.slice(0,2)),mk('c',[])],projects:[],models:[model],agentProfiles:[],permission:{mode:'default',available:false,globalMode:'default'},taskLimit:3,tasks:[],recentTasks:[],skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:true,open:false,tabs:[],embedded:true,visible:false},computer:{windows:[]}},updates:{},context:{model,knownWindow:false}}
const snap=()=>structuredClone({...state,revision:++state.revision})
let win,network=0,errors=[],proofs=[],calls=[]
ipcMain.handle('action',(_,type,value)=>{if(type==='select'){state.active=value;calls.push(type)}else if(type!=='state'&&type!=='interactionBrowserViewport')throw Error('Unexpected offline action '+type);return {state:snap()}})
fs.mkdirSync(path.join(out,'temp'),{recursive:true})
fs.writeFileSync(path.join(out,'preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:fn=>{const h=(_,x)=>fn(x);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})")
async function main(){
 await app.whenReady();app.setAccessibilitySupportEnabled(true)
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1248,height:824,useContentSize:true,titleBarStyle:'hidden',titleBarOverlay:{color:'#00000000',symbolColor:'#545651',height:42},webPreferences:{preload:path.join(out,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}})
 const wc=win.webContents,js=s=>wc.executeJavaScript(s)
 wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'))
 const until=async(fn,label,n=100)=>{for(let i=0;i<n;i++){if(await fn())return;await wait(20)}throw Error('timeout '+label)}
 await until(()=>js("!!document.querySelector('main .feed')"),'mount')
 wc.debugger.attach('1.3');const d=wc.debugger;await d.sendCommand('Accessibility.enable')
 const displays=screen.getAllDisplays().map(x=>x.bounds)
 const outside=b=>displays.every(m=>b.x+b.width<=m.x||b.y+b.height<=m.y||b.x>=m.x+m.width||b.y>=m.y+m.height)
 const off={x:Math.min(...displays.map(m=>m.x))-2500,y:Math.min(...displays.map(m=>m.y))-1800,width:1248,height:824}
 win.setSkipTaskbar(true);win.setBounds(off);if(!outside(win.getBounds()))throw Error('fixture clamped')
 win.showInactive();if(!outside(win.getBounds())){win.hide();throw Error('clamped after show')}
 const input=(type,x,y,extra={})=>d.sendCommand('Input.dispatchMouseEvent',{type,x:Math.round(x),y:Math.round(y),...extra})
 const click=async(sel)=>{
 const r=await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`)
 if(!r?.hit)throw Error('selector not hittable '+sel)
 await input('mouseMoved',r.x,r.y);await input('mousePressed',r.x,r.y,{button:'left',buttons:1,clickCount:1});await input('mouseReleased',r.x,r.y,{button:'left',buttons:0,clickCount:1})
 }
 await js(`window.__events=[];for(const k of ['pointerdown','pointerup','click','wheel','focusin'])document.addEventListener(k,e=>{if(window.__events.length<3000)window.__events.push({type:k,target:e.target.tagName,cls:String(e.target.className?.baseVal||e.target.className||''),inMain:!!e.target.closest?.('main'),inDialog:!!e.target.closest?.('dialog[open]'),inSide:!!e.target.closest?.('.side')})},{capture:true,passive:true})`)
 const dom=()=>js(`(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};const box=q=>{const e=document.querySelector(q);if(!e)return null;const k=getComputedStyle(e),r=rect(e);return {rect:r,display:k.display,visibility:k.visibility,pointer:k.pointerEvents,opacity:k.opacity,inert:e.inert,aria:e.getAttribute('aria-hidden'),anim:e.getAnimations().map(a=>({state:a.playState,current:a.currentTime})),hits:[.15,.5,.85].map(n=>{const x=r.x+r.w*.5,y=r.y+r.h*n,h=document.elementFromPoint(x,y);return {inside:e.contains(h),tag:h?.tagName,cls:String(h?.className?.baseVal||h?.className||''),stack:document.elementsFromPoint(x,y).slice(0,5).map(a=>({tag:a.tagName,cls:String(a.className?.baseVal||a.className||'')}))}})}};return {main:box('main'),feed:box('.feed'),composer:box('.composer'),side:box('.side'),dialogs:document.querySelectorAll('dialog[open]').length,hidden:document.hidden,focus:document.activeElement?.tagName}})()`)
 const probe=async label=>{const r=await dom();const bad=!r.main.hits.every(h=>h.inside)||(r.feed&&!r.feed.hits.every(h=>h.inside))||(r.composer&&!r.composer.hits.every(h=>h.inside));proofs.push({label,dom:r,bad});if(bad)console.log('BAD '+JSON.stringify({label,dom:r}));return bad}
 await wait(220);assert.equal(await probe('initial'),false)
 for(let i=0;i<48;i++){
  await click('#settings-open');await until(()=>js("!!document.querySelector('dialog.preferences[open]')"),'settings open')
  await click('#context-open');await click('#general-open')
  if(i%4===0)await wait(200);else await wait(i%4*35)
  // Real settings modal scroll input before close.
  const p=await js("(()=>{const r=document.querySelector('.pref-scroll').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
  await input('mouseWheel',p[0],p[1],{deltaX:0,deltaY:450})
  if(i%3===0)await wait(175)
  await click('#settings-back');await until(()=>js("!document.querySelector('dialog.preferences[open]')"),'settings close')
  if(await probe('close-immediate-'+i)){await wait(400);if(await probe('close-persist-'+i)){break}}
  await wait(175)
  if(await probe('close-settle-'+i)){await wait(400);if(await probe('close-persist-'+i)){break}}
  if(i%2===0){
   // User's actual path: open search from sidebar and switch back to a chat.
   await click('#library-open');await until(()=>js("!!document.querySelector('.library-view')"),'search open')
   if(await probe('search-immediate-'+i)){await wait(400);if(await probe('search-persist-'+i)){break}}
   await wait(170);if(await probe('search-settle-'+i)){await wait(400);if(await probe('search-persist-'+i)){break}}
   await click('#library-query');await d.sendCommand('Input.insertText',{text:'Synthetic'})
   await until(()=>js("document.querySelector('#library-query').value==='Synthetic'"),'actual text input in search');await click('[data-library-kind=chat]')
   // Use actual sidebar entry, including same-session navigation back to chat.
   const found=await js("(()=>{const e=[...document.querySelectorAll('.chat-row .nav-label')].find(x=>x.textContent.includes('Synthetic a'));if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
   assert.ok(found);await input('mouseMoved',found[0],found[1]);await input('mousePressed',found[0],found[1],{button:'left',buttons:1,clickCount:1});await input('mouseReleased',found[0],found[1],{button:'left',buttons:0,clickCount:1})
   await until(()=>js("!!document.querySelector('main .feed')"),'return chat sidebar')
   if(await probe('search-return-immediate-'+i)){await wait(400);if(await probe('search-return-persist-'+i)){break}}
   await wait(175);if(await probe('search-return-settle-'+i)){await wait(400);if(await probe('search-return-persist-'+i)){break}}
  }
  // clicks actual composer hit and main wheel, use CDP.
  await click('.composer textarea');if(i===0){await d.sendCommand('Input.insertText',{text:'synthetic draft not sent'});await until(()=>js("document.querySelector('.composer textarea').value==='synthetic draft not sent'"),'actual composer input')};const f=await js("(()=>{const r=document.querySelector('.feed').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
  await input('mouseWheel',f[0],f[1],{deltaX:0,deltaY:-250});await wait(25)
 }
 const bad=proofs.filter(x=>x.bad).map(x=>x.label)
 if(bad.length){win.setBounds({...off,width:1304});await wait(250);await probe('resize-after-bad')}
 const a=await d.sendCommand('Accessibility.getFullAXTree')
 const data={mode,proofs,network,errors,calls,events:await js('window.__events'),bad,axMain:a.nodes.filter(x=>x.role?.value==='main').map(x=>({ignored:x.ignored,reasons:x.ignoredReasons?.map(y=>y.name),childCount:x.childIds?.length})),gpu:app.getGPUFeatureStatus()}
 fs.writeFileSync(path.join(out,'result-'+mode+'.json'),JSON.stringify(data,null,2));console.log(JSON.stringify({mode,checks:proofs.length,bad,errors,network}));assert.deepEqual(bad,[],'main input hit-test lost');assert.equal(proofs.length,193,'all routes tested');assert.ok(proofs.every(x=>x.dom.main.anim.length===0),'persistent main must not be animated');assert.ok(data.axMain.some(x=>!x.ignored),'main AX subtree');assert.ok(data.events.some(x=>x.type==='wheel'&&x.inMain),'actual wheel to chat feed');assert.ok(data.events.some(x=>x.type==='click'&&x.inMain),'actual main click');assert.deepEqual(errors,[]);assert.equal(network,0);d.detach();win.destroy();app.exit(0)
}
main().catch(e=>{console.error(e.stack);fs.writeFileSync(path.join(out,'failure-'+mode+'.json'),JSON.stringify({proofs,network,errors,calls,error:e.stack},null,2));app.exit(1)})