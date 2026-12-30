// Exercise the production renderer in an isolated Electron window using Chromium input dispatch.
// All text is synthetic. Real HTTP(S) is denied; no model or user data is accessed.
const {app,BrowserWindow,ipcMain,session,nativeTheme}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.MANBO_SCROLL_FIXTURE,baseline=process.env.MANBO_SCROLL_BASELINE==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-scroll-proof-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('isolated fixture required')
app.setPath('userData',path.join(out,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
const model='offline',longText=Array.from({length:65},(_,i)=>'### Section '+(i+1)+'\n\nSynthetic long reply text for mouse selection, section '+(i+1)+'.\n\n- Item One\n- Item Two').join('\n\n')
const tool={name:'read_file',phase:'completed',status:'已完成',callId:1,label:'synthetic.txt',output:'Synthetic result',durationMs:23}
const rows=[{role:'user',id:'q1',text:'Synthetic long answer',turnId:'turn1',createdAt:1},{role:'assistant',id:'a1',model,text:longText,tools:[tool],turnId:'turn1',runState:'succeeded',createdAt:2}]
const a={id:'a',title:'Synthetic reply',model,messages:rows,messageCount:rows.length},b={id:'b',title:'Other synthetic chat',model,messages:[],messageCount:0}
const state={rendererScope:'fixture-owner',logged:true,active:'a',account:'fixture',revision:0,sessions:[a,b],projects:[],models:[model],agentProfiles:[],permission:{mode:'default',available:false,globalMode:'default'},taskLimit:3,tasks:[],recentTasks:[],skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:true,open:false,tabs:[],embedded:true},computer:{windows:[]}},updates:{},context:{model,knownWindow:false}}
let win,network=0,errors=[],calls=[]
const wait=ms=>new Promise(r=>setTimeout(r,ms)),snap=()=>structuredClone({...state,revision:++state.revision})
ipcMain.handle('action',async(_,type,value,owner)=>{
 if(type==='select'){state.active=value;calls.push(type)}
 else if(type==='interactionBrowserViewport'){calls.push(type)}
 else if(type!=='state')throw Error('unexpected host action '+type)
 return {state:snap()}
})
const result={baseline,checks:[],violations:[],traces:[]}
function check(name,ok,details){result.checks.push({name,ok:!!ok,details});if(!ok)result.violations.push(name);console.log((ok?'PASS ':'FAIL ')+name+' '+JSON.stringify(details||{}))}
async function until(f,label,limit=120){for(let i=0;i<limit;i++){if(await f())return;await wait(25)}throw Error('timeout '+label)}
async function main(){
 const preload=path.join(out,'preload.cjs')
 fs.writeFileSync(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:fn=>{const h=(_,x)=>fn(x);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})")
 await app.whenReady()
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 nativeTheme.themeSource='light'
 // The same hidden title bar/overlay settings as the real Windows app.
 win=new BrowserWindow({show:false,width:1240,height:820,titleBarStyle:'hidden',titleBarOverlay:{color:'#00000000',symbolColor:'#545651',height:42},webPreferences:{preload,backgroundThrottling:false,contextIsolation:true,sandbox:true,nodeIntegration:false}})
 const wc=win.webContents,js=s=>wc.executeJavaScript(s),update=()=>wc.send('state',snap())
 wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'))
 await until(()=>js("!!document.querySelector('[data-run=turn1] .message-text')"),'real chat mount')
 wc.debugger.attach('1.3')
 const d=wc.debugger
 const send=(type,x,y,more={})=>d.sendCommand('Input.dispatchMouseEvent',{type,x:Math.round(x),y:Math.round(y),...more})
 const info=()=>js(`(()=>{const f=document.querySelector('.feed'),r=f.getBoundingClientRect(),x=r.x+r.width*.55,y=r.y+r.height*.45,h=document.elementFromPoint(x,y);return {top:f.scrollTop,maximum:f.scrollHeight-f.clientHeight,bottom:f.scrollHeight-f.clientHeight-f.scrollTop,height:f.clientHeight,width:f.clientWidth,rect:{x:r.x,y:r.y,w:r.width,h:r.height},hit:h?.className?.baseVal||h?.className||h?.tagName,hitFeed:f.contains(h),dialogs:document.querySelectorAll('dialog[open]').length,scrim:!!document.querySelector('.rail-scrim'),dpr:devicePixelRatio,viewport:[innerWidth,innerHeight],overflow:getComputedStyle(f).overflowY,first:+(f.querySelector('[data-message-index]')?.dataset.messageIndex??-1),mounted:f.querySelectorAll('[data-message-index]').length}})()`)
 const wheel=async dy=>{const {rect:r}=await info();await send('mouseWheel',r.x+r.w*.55,r.y+r.h*.51,{deltaX:0,deltaY:dy});await wait(130)}
 const click=async selector=>{const r=await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);if(!r||!r.hit)return false;await send('mouseMoved',r.x,r.y);await send('mousePressed',r.x,r.y,{button:'left',buttons:1,clickCount:1});await send('mouseReleased',r.x,r.y,{button:'left',buttons:0,clickCount:1});await wait(70);return true}
 const shot=async name=>{await wait(100);await js('Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),new Promise(r=>setTimeout(r,300))])');wc.invalidate();await wc.capturePage();await wait(180);let im=await wc.capturePage();assert.ok(!im.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),im.toPNG())}
 const bottom=async()=>{await wait(160);await js("document.querySelector('.feed').scrollTop=document.querySelector('.feed').scrollHeight");await until(async()=>(await info()).bottom<3,'settled bottom')}
 async function clickRace(){
   state.active='a'
   rows[1].text='Synthetic initial reply.'
   rows[1].runState='running'
   state.busy='a';state.tasks=[{id:'a',runId:'turn1',title:'Synthetic active',startedAt:Date.now()}]
   update();await until(()=>js("document.querySelector('[data-run=turn1] .message-text')?.textContent==='Synthetic initial reply.'"),'short running reply')
   await wait(150)
   const locate=()=>js(`(()=>{const el=document.querySelector('[data-run=turn1] .operation-toggle'),r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,top:r.top,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),expanded:el.getAttribute('aria-expanded')}})()`)
   const prior=await locate();assert.ok(prior.hit)
   await send('mouseMoved',prior.x,prior.y);await send('mousePressed',prior.x,prior.y,{button:'left',buttons:1,clickCount:1});await wait(90)
   rows[1].text+='\n\n'+Array.from({length:30},(_,i)=>'Synthetic appended paragraph '+i+'.').join('\n\n')
   update();await until(()=>js("document.querySelector('.answer .message-text')?.textContent.endsWith('Synthetic appended paragraph 29.')"),'host update during pointer down');await wait(140)
   const shifted=await locate()
   await send('mouseReleased',prior.x,prior.y,{button:'left',buttons:0,clickCount:1});await wait(150)
   let post=await locate()
   check('host update during pointer press preserves real operation click',Math.abs(shifted.top-prior.top)<3&&post.expanded!==prior.expanded,{prior,shifted,post,feed:await info()})
   await shot('pointer-press-stream')
 }
 if(process.env.MANBO_SCROLL_CLICK_ONLY==='1'){
  await clickRace()
  result.network=network;result.errors=errors
  fs.writeFileSync(path.join(out,'scroll-proof.json'),JSON.stringify(result,null,2))
  console.log('CLICK RESULT '+JSON.stringify({violations:result.violations,network}))
  app.exit(baseline?0:result.violations.length?1:0);return
 }
 await until(async()=>{let i=await info();return i.maximum>1500&&i.bottom<4},'initial auto follow')
 await js(`window._input=[];for(const type of ['wheel','pointerdown','pointerup','click','scroll'])document.addEventListener(type,e=>{const f=document.querySelector('.feed');if(f&&(f.contains(e.target)||e.target===f))window._input.push({type: e.type,top:f.scrollTop,target:e.target.tagName,trusted:e.isTrusted,delta:e.deltaY})},true)`)
 let initial=await info()
 check('completed long reply has a scrollable hit-tested feed',initial.hitFeed&&initial.maximum>1500&&initial.overflow==='auto',initial)
 await wheel(-360);let moved=await info();check('native wheel up moves completed answer',moved.top<initial.top-50,moved)
 await wheel(110);await wheel(110);await wheel(110);let down=await info();check('native wheel down moves completed answer',down.top>moved.top+40,down)
 await shot('completed-wheel')
 // Hit the real operation toggle at the top via several genuine wheel gestures.
 for(let i=0;i<20;i++){if((await info()).top<4)break;await wheel(-2400)}
 await until(async()=>{const q=await info();return q.top<4},'wheel to beginning')
 let hit=await click('[data-run=turn1] .operation-toggle')
 let expanded=await js("document.querySelector('[data-run=turn1] .operation-toggle')?.getAttribute('aria-expanded')==='true'")
 check('real operation button clickable',hit&&expanded,await info())
 // Select a visible paragraph using real mouse-down/move/up, not a programmatic selection.
 let selection=await js(`(()=>{const f=document.querySelector('.feed'),v=f.getBoundingClientRect();for(const p of f.querySelectorAll('.message-text p')){const r=p.getBoundingClientRect();if(r.y>=v.y+8&&r.bottom<=v.bottom-8&&r.width>160){const t=p.firstChild,range=document.createRange();if(t?.nodeType!==3||t.length<14)continue;range.setStart(t,1);range.setEnd(t,13);const x=range.getBoundingClientRect();return {x1:x.left,y:x.top+x.height/2,x2:x.right}}}return null})()`)
 if(selection){await send('mouseMoved',selection.x1,selection.y);await send('mousePressed',selection.x1,selection.y,{button:'left',buttons:1,clickCount:1});await send('mouseMoved',selection.x2,selection.y,{button:'left',buttons:1});await send('mouseReleased',selection.x2,selection.y,{button:'left',buttons:0,clickCount:1});await wait(60)}
 check('real text drag selection',!!selection&&(await js('getSelection().toString().length'))>0,{selectionLength:await js('getSelection().toString().length')})
 await shot('completed-top-operation')
 // Scrollbar thumb drag (including real track hit; no scrollTop assignment in the drag).
 const scrollRect=await js(`(()=>{const f=document.querySelector('.feed'),r=f.getBoundingClientRect();return {right:r.right,y:r.y,h:f.clientHeight,bar:f.offsetWidth-f.clientWidth,scroll:f.scrollHeight}})()`)
 if(scrollRect.bar>0){const thumb=Math.max(20,scrollRect.h*scrollRect.h/scrollRect.scroll),x=scrollRect.right-scrollRect.bar/2,y=scrollRect.y+thumb/2;await send('mouseMoved',x,y);await send('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});await send('mouseMoved',x,y+scrollRect.h*.48,{button:'left',buttons:1});await send('mouseReleased',x,y+scrollRect.h*.48,{button:'left',buttons:0,clickCount:1});await wait(100)}
 let dragged=await info();check('native scrollbar thumb drag moves long answer',scrollRect.bar>0&&dragged.top>200,{bar:scrollRect.bar,...dragged})
 await bottom()
 rows[1].runState='running';state.busy='a';state.tasks=[{id:'a',runId:'turn1',title:'Synthetic active',startedAt:Date.now()}]
 update();await wait(100)
 // Small genuine wheel steps interleaved with the actual host state stream.
 // Prior implementation could keep resetting the bottom when each step was <90px.
 let trace=[]
 for(let i=0;i<16;i++){
  await wheel(-28);let afterWheel=await info()
  rows[1].text+='\n\nstream chunk '+i;update()
  await until(()=>js(`document.querySelector('.answer .message-text').textContent.endsWith('stream chunk ${i}')`),'stream commit')
  await wait(20)
  let afterState=await info();trace.push({i,wheel:afterWheel.bottom,afterState:afterState.bottom,top:afterState.top})
 }
 result.traces.push({name:'streaming native wheel',trace})
 let reading=await info()
 check('streaming answer can leave tail with repeated gentle wheel',reading.bottom>180,{reading,trace})
 await shot('streaming-wheel')
 let before=await info()
 for(let i=16;i<22;i++){rows[1].text+='\n\nstream chunk '+i;update();await wait(35)}
 await until(()=>js("document.querySelector('.answer .message-text').textContent.endsWith('stream chunk 21')"),'stream final')
 let after=await info()
 check('reading anchor is not pulled back by stream',before.bottom>180&&Math.abs(before.top-after.top)<6,{before,after})
 // A user explicitly returning to the tail may resume follow.
 for(let i=0;i<20;i++){if((await info()).bottom<3)break;await wheel(2400)}
 let tail=await info();rows[1].text+='\n\nstream chunk 22';update();await until(()=>js("document.querySelector('.answer .message-text').textContent.endsWith('stream chunk 22')"),'tail stream');await wait(60)
 check('return to tail resumes follow',(await info()).bottom<4&&tail.bottom<4,{tail,after:await info()})
 rows[1].runState='succeeded';state.busy=null;state.tasks=[];update();await wait(80)
 // Completed transcript plus unrelated state revisions must also allow gentle scrolling.
 await bottom();let completeTrace=[]
 for(let i=0;i<10;i++){await wheel(-28);let v=await info();update();await wait(35);completeTrace.push({wheel:v.bottom,state:(await info()).bottom})}
 result.traces.push({name:'completed answer during unrelated host updates',trace:completeTrace})
 check('completed answer remains scrollable under background status updates',(await info()).bottom>150,{trace:completeTrace,after:await info()})
 // Actual narrow viewport and high-DPI. A narrow sidebar is a real, intentional
 // modal-like scrim; close it with the actual mouse, then ensure content recovers.
 win.setContentSize(780,610)
 await until(()=>js('Math.abs(innerWidth-780)<3&&devicePixelRatio>0'),'DPI narrow')
 let narrow=await info()
 if(narrow.scrim){check('narrow sidebar scrim closes with a real click',await click('.rail-scrim'),narrow);await until(()=>js("!document.querySelector('.rail-scrim')"),'scrim close')}
 await bottom();let narrow0=await info();await wheel(-160);await wheel(-160);await wheel(-160);let narrow1=await info()
 check('narrow 150% content hit-test and scroll',narrow1.hitFeed&&narrow1.top<narrow0.top-50,{before:narrow0,after:narrow1})
 await shot('narrow-150')
 // Distinct conversation and return, without losing the real scroll viewport.
 state.active='b';update();await until(()=>js("!!document.querySelector('[data-drop-session=b]')"),'other session')
 state.active='a';update();await until(()=>js("!!document.querySelector('[data-run=turn1] .message-text')"),'original restored')
 await until(async()=> (await info()).bottom<4,'tail after switch')
 let switched=await info();await wheel(-160);await wheel(-160);await wheel(-160)
 check('session switch leaves new feed interactive',(await info()).top<switched.top-50,{before:switched,after:await info()})
 // Bounded history window: page backward using actual wheel events and preserve
 // a visible old row while new tail content arrives.
 const history=[]
 for(let i=0;i<80;i++){
   history.push({id:'history-q'+i,role:'user',turnId:'h'+i,text:'Synthetic history question '+i,createdAt:100+i})
   history.push({id:'history-a'+i,role:'assistant',turnId:'h'+i,model,runState:'succeeded',text:'Synthetic history answer '+i+'\n\nDetails of the synthetic conversation.',tools:[],createdAt:200+i})
 }
 state.active='b';update();await until(()=>js("!!document.querySelector('[data-drop-session=b]')"),'history prep other')
 a.messages=history;a.messageCount=history.length;state.active='a';update()
 await until(async()=>{const q=await info();return q.first===120&&q.bottom<3},'history tail mount')
 for(let i=0;i<18;i++){if((await info()).first<120)break;await wheel(-1800)}
 const older=await info()
 check('native wheel loads bounded older history',older.first<120&&older.first>=0&&older.mounted<=120&&older.hitFeed,older)
 const anchor=await js(`(()=>{const f=document.querySelector('.feed'),r=f.getBoundingClientRect();const row=[...f.querySelectorAll('[data-message-index]')].find(e=>{const q=e.getBoundingClientRect();return q.top>=r.top&&q.bottom<=r.bottom});return row?{index:row.dataset.messageIndex,top:row.getBoundingClientRect().top}:null})()`)
 history.at(-1).text+='\n\nSynthetic later status update.';update();await wait(100)
 const anchor2=anchor?await js(`document.querySelector('[data-message-index="${anchor.index}"]')?.getBoundingClientRect().top`):null
 check('distant history remains anchored during tail update',!!anchor&&Number.isFinite(anchor2)&&Math.abs(anchor.top-anchor2)<3,{anchor,after:anchor2})
 for(let i=0;i<24;i++){let h=await info();if(h.bottom<3&&h.first===120)break;await wheel(2500)}
 const back=await info();check('bounded history returns to live tail',back.first===120&&back.bottom<3&&back.mounted===40&&back.hitFeed,back)
 a.messages=rows;a.messageCount=rows.length;state.active='b';update();await until(()=>js("!!document.querySelector('[data-drop-session=b]')"),'reset short race')
 state.active='a';update();await until(()=>js("!!document.querySelector('[data-run=turn1] .message-text')"),'race chat restored')
 await clickRace()
 const events=await js('window._input');result.inputTrace=events.slice(-100)
 result.inputCounts=Object.fromEntries(['wheel','scroll','pointerdown','pointerup','click'].map(k=>[k,events.filter(e=>e.type===k&&e.trusted).length]))
 result.calls=calls;result.network=network;result.errors=errors
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.ok(result.inputCounts.wheel>0)
 fs.writeFileSync(path.join(out,'scroll-proof.json'),JSON.stringify(result,null,2))
 console.log('RESULT '+JSON.stringify({checks:result.checks.length,violations:result.violations,inputs:result.inputCounts,network}))
 app.exit(baseline?0:result.violations.length?1:0)
}
main().catch(e=>{console.error(e.stack);result.fatal=e.message;fs.writeFileSync(path.join(out,'scroll-proof.json'),JSON.stringify(result,null,2));app.exit(1)})
