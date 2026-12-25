// UI-only fixture: production renderer and CSP with a no-network synthetic broker.
// The real vault, native worker and approval workflow are separately covered by P68.1 E2E.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_IMAGE_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-image-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated image fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const Sessions=['a','b'].map(id=>({id,title:'合成会话 '+id,model:'合成模型',messages:[],messageCount:0}))
const state={logged:true,revision:0,account:'UI fixture',active:'a',sessions:Sessions,projects:[],models:['合成模型'],agentProfiles:[],permission:{mode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
const refs={a:[],b:[]},pixels=new Map(),calls=[],failedIds=new Set()
let capability={status:'unknown',source:'unknown'},win,seq=0,network=0,errors=[],delayImport=false,delaySend=false
const wait=ms=>new Promise(r=>setTimeout(r,ms)),snap=()=>structuredClone({...state,revision:++state.revision,imageDraft:refs[state.active],imageCapability:capability}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,v,owner)=>{
  if(type==='state')return {state:snap()};assert.equal(owner,state.active)
  if(type==='select'){state.active=v;update();return {state:snap()}}
  calls.push({type,text:typeof v==='string'?v:v.text,count:v.attachmentIds?.length||0})
  if(type!=='send')throw Error('Unexpected non-chat destination')
  const target=Sessions.find(s=>s.id===owner),rr=[...refs[owner]]
  if(delaySend)await wait(350)
  assert.deepEqual(rr.map(x=>x.id),v.attachmentIds||[])
  const turnId='t'+(++seq);target.messages.push({role:'user',text:typeof v==='string'?v:v.text,turnId,attachments:rr},{role:'assistant',text:'合成回复',turnId,model:target.model});target.messageCount=target.messages.length
  refs[owner]=[];update();return {state:snap()}
})
const imageOps=[]
ipcMain.handle('image-ui-fixture',async(_,op,id,...v)=>{
  assert.ok(['a','b'].includes(id))
  if(op==='import'){
    const {bytes,mime}=v[0];assert.equal(mime,'image/png');assert.ok(bytes.byteLength>40)
    if(delayImport)await wait(350)
    const key='sample'+(++seq);const r={id:key,kind:'image',width:64,height:36,mime,bytes:bytes.byteLength,displayName:'图片'}
    refs[id].push(r);pixels.set(key,Buffer.from(bytes));update()
  }else if(op==='draft'){refs[id]=v[0].map(key=>refs[id].find(r=>r.id===key));update()}
  else if(op==='capability'){capability={status:v[1],source:v[1]==='unknown'?'unknown':'manual'};update()}
  else if(op==='preview'){imageOps.push({id,op,key:v[0],full:v[1]});if(failedIds.has(v[0]))return {error:'本地图片不可用'};return {mime:'image/png',bytes:new Uint8Array(pixels.get(v[0]))}}
  else if(op==='reuse'){const [turn,key]=v;const r=Sessions.find(s=>s.id===id).messages.find(m=>m.role==='user'&&m.turnId===turn)?.attachments.find(r=>r.id===key);assert.ok(r);refs[id].push(r);update()}
  else throw Error('Unknown image fixture operation')
  return {ok:true}
})
const js=code=>win.webContents.executeJavaScript(code)
const selector=s=>'document.querySelector('+JSON.stringify(s)+')'
const visible=s=>js('!!'+selector(s))
const until=async(fn,name)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await js(selector(s)+'.click()');await wait(25)}
const text=async v=>{await js('(()=>{const e=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')}
const key=async(selectorString,opts)=>{await js(selector(selectorString)+'.dispatchEvent(new KeyboardEvent("keydown",'+JSON.stringify({bubbles:true,cancelable:true,...opts})+'))')}
async function paste({bad=false,plainOnly=false}={}){
  await js('(async()=>{const dt=new DataTransfer();dt.setData("text/plain", "example clipboard text");'+(plainOnly?'':'const canvas=document.createElement("canvas");canvas.width=64;canvas.height=36;const g=canvas.getContext("2d");g.fillStyle="#347d79";g.fillRect(0,0,64,36);g.fillStyle="white";g.fillText(String(crypto.getRandomValues(new Uint8Array(1))[0]),8,24);const b=await new Promise(r=>canvas.toBlob(r));dt.items.add(new File([b], "sample.'+(bad?'svg':'png')+'", {type:"'+(bad?'image/svg+xml':'image/png')+'"}));dt.setData("text/html","<img src=example.invalid>");')+'const e=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(e,"clipboardData",{value:dt});const handled=!document.querySelector("textarea").dispatchEvent(e);if(handled!=='+(!plainOnly)+')throw Error("Incorrect native paste handling")})()')
}
const first='[aria-label="待发送图片"] .mf-thumb',desk=()=>js('document.querySelector("textarea").value')
async function shot(name){win.webContents.invalidate();await wait(240);const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())}
;(async()=>{
  // Synthetic preload exposes only these fixture-bound channels: no Node, no clipboard,
  // no arbitrary URL/file lookup, no access to a signed-in application.
  const fixturePreload=path.join(out,'ui-preload.cjs')
  fs.writeFileSync(fixturePreload,`const {contextBridge,ipcRenderer}=require('electron')
  contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)},images:Object.fromEntries(['import','preview','draft','reuse','capability'].map(k=>[k,(...args)=>ipcRenderer.invoke('image-ui-fixture',k,...args)]))})`,{flag:'wx'})
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
  win=new BrowserWindow({show:false,width:940,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:fixturePreload}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>visible('textarea'),'composer')
  await paste({plainOnly:true});await text('保留这个草稿');await paste({bad:true})
  await until(()=>visible('[aria-label="关闭图片提示"]'),'bad file local feedback')
  assert.equal(await desk(),'保留这个草稿');assert.equal(await js('document.querySelector("#send").disabled'),true)
  await click('[aria-label="关闭图片提示"]')
  // An import pending in A is never applied to B. Both navigation and the B input remain usable.
  delayImport=true;await paste();await click('[data-session-select="b"]');await text('独立草稿')
  await until(()=>refs.a.length===1,'A import resolves after navigation');assert.equal(refs.b.length,0)
  assert.equal(await desk(),'独立草稿');assert.equal(await visible(first),false)
  await click('[data-session-select="a"]');await until(()=>visible(first),'A image restored');assert.equal(await desk(),'保留这个草稿')
  delayImport=false;await paste();await until(()=>refs.a.length===2,'second image')
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await js('Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="标记为支持视觉").click()')
  await js('Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="确认此模型支持图片").click()')
  await until(async()=>!(await js('document.querySelector("#send").disabled')),'manual exact-model capability')
  const before=refs.a.map(x=>x.id);await key(first,{altKey:true,key:'ArrowRight'})
  await until(()=>refs.a[0].id===before[1],'keyboard reorder');await until(()=>visible('.mf-local-image.ready canvas'),'real thumbnail decode')
  await text('/search example');await key('textarea',{key:'Enter'});assert.equal(calls.length,0)
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await text('对照颜色');await key('textarea',{key:'Enter',isComposing:true});await key('textarea',{key:'Enter',shiftKey:true});assert.equal(calls.length,0)
  for(const size of [760,940,1240]){
    win.setContentSize(size,780);await until(()=>js('innerWidth==='+size),'viewport resize '+size)
    if(size===760){
      // Native hidden test windows coalesce resize notifications until a paint.
      await js('window.dispatchEvent(new Event("resize"))');await until(()=>visible('.app.narrow'),'React narrow viewport')
      if(await visible('.rail-scrim'))await click('.rail-scrim')
      await until(()=>visible('.app.narrow.sidebar-collapsed'),'close narrow sidebar')
      await until(()=>js('(()=>{const e=document.querySelector("button.mf-thumb"),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()'),'thumbnail hit target not obscured')
    }
    await wait(160)
    assert.ok(await js('document.body.scrollWidth<=innerWidth+1'),'width '+size)
    assert.ok(await js('(()=>{const e=document.querySelector("#send").getBoundingClientRect(),p=document.querySelector(".composer").getBoundingClientRect();return e.right<=p.right+1&&e.left>=p.left-1&&e.bottom<=innerHeight+1})()'),'submit accessible '+size)
    if(size===760||size===1240)await shot('composer-'+size+'-dpi150')
  }
  assert.ok(await js('devicePixelRatio>=1.45'))
  await click(first);await until(()=>visible('dialog[open] .mf-local-image.ready'),'full image');await js('document.querySelector("dialog").dispatchEvent(new Event("cancel",{cancelable:true}))')
  await until(async()=>!(await visible('dialog[open]')),'preview dismissed')
  // Send first draft, edit it while action result is delayed, then submit again quickly:
  // local guard must not issue a second request or erase the newer draft.
  delaySend=true;await click('#send');await text('未发送的新草稿');await key('textarea',{key:'Enter'});await until(()=>refs.a.length===0,'delayed admission');assert.equal(calls.length,1)
  assert.deepEqual(calls[0],{type:'send',text:'对照颜色',count:2});assert.equal(await desk(),'未发送的新草稿')
  await until(()=>visible('.history-images'), 'history row');assert.equal(await visible('.mf-history-grid canvas'),false)
  failedIds.add(before[0]);await click('.history-images > summary');await until(()=>visible('.mf-history-grid .mf-missing'),'missing historical image local placeholder')
  assert.match(await js('document.querySelector(".user").innerText'),/对照颜色/)
  await click('[aria-label="再次引用图 1"]');await until(()=>refs.a.length===1,'explicit reattach');assert.equal(calls.length,1)
  await key(first,{key:'Delete'});await until(()=>refs.a.length===0,'keyboard remove')
  await shot('history-and-new-draft')
  const failedTurn=Sessions[0].messages.at(-1);failedTurn.runState='failed';failedTurn.error='合成网关拒绝';update()
  await until(()=>visible('.mf-restore-text'),'failed image turn recovery')
  assert.equal(await js('document.querySelector(".mf-restore-text").disabled'),true)
  await click('.mf-restore-text');assert.equal(await desk(),'未发送的新草稿')
  // Simulate a fresh renderer with only persisted failed history, no transient text map.
  await win.reload();await until(()=>visible('.mf-restore-text'),'restored historical retry after reload')
  assert.equal(await js('document.querySelector(".mf-restore-text").disabled'),false)
  await click('.mf-restore-text');assert.equal(await desk(),'对照颜色');assert.equal(calls.length,1);assert.equal(refs.a.length,0)
  assert.equal(network,0);assert.deepEqual(errors,[])
  console.log('P681 UI RENDERER OK: isolated paste plain/files/error, cross-session delayed import, manual model capability, native image draw + dialog, keyboard move/remove, IME/shift enter, search blocked, 760/940/1240 at 150%, duplicate send lock, newer draft preservation, lazy missing history, reattach without send, failed turn text restore after reload without overwriting newer drafts; zero requests.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
