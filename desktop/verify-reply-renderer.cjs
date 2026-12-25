// Real renderer / Chromium, synthetic local state and action broker only.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_REPLY_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-reply-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated reply fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const sampleTime=new Date(2026,11,15,20,35).getTime()
const base=[{role:'user',text:'早先的用户消息',turnId:'run1'},{role:'assistant',text:'早先的模型答复。'.repeat(120),model:'fixture-model',turnId:'run1',startedAt:sampleTime,runState:'succeeded'},
 {role:'user',text:'最新用户消息',turnId:'run2',createdAt:sampleTime},{role:'assistant',text:'最新模型答复',model:'fixture-model',turnId:'run2',startedAt:sampleTime+60000,runState:'succeeded'}]
const state={logged:true,revision:0,rendererScope:'fixture-reply-a',account:'合成账号',active:'a',sessions:[{id:'a',title:'回复验收对话',model:'fixture-model',messages:structuredClone(base),messageCount:4},{id:'b',title:'另一个合成会话',model:'fixture-model',messages:structuredClone(base.slice(0,2)),messageCount:2}],projects:[],models:['fixture-model','other-model'],agentProfiles:[],permission:{mode:'default',available:false,configAvailable:true},tasks:[],recentTasks:[],taskLimit:3,schedules:[],skills:{items:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
let win,network=0,rejectSend=true,scopeRev=0,unknown=false,preview=null
const calls=[],errors=[]
const active=()=>state.sessions.find(s=>s.id===state.active)
const targets=()=>active().messages.map((m,index)=>({index,role:m.role,token:index+'.'+(state.active+scopeRev).padEnd(64,'0').slice(0,64),preview:m.text.slice(0,160),truncated:m.text.length>1200,redacted:false}))
const retract=()=>({turnId:active().messages.at(-1)?.turnId,available:!unknown,revision:'r'+scopeRev,reason:unknown?'文件结果未知，请先核对。':'',recovery:unknown?'unknown':null})
const snapshot=()=>structuredClone({...state,revision:++state.revision,replyTargets:targets(),messageRetraction:retract(),retractPreview:preview})
const update=()=>win.webContents.send('state',snapshot())
ipcMain.handle('action',async(_,type,value,owner)=>{
 if(type==='state')return {state:snapshot()}
 assert.equal(owner,state.active);calls.push({type,value})
 const s=active()
 if(type==='select'){state.active=value;scopeRev++;preview=null}
 else if(type==='model'){s.model=value;scopeRev++}
 else if(type==='send'){
   assert.equal(value.replyToken,targets()[1].token);assert.equal(value.text,'保留未发送草稿')
   if(rejectSend){rejectSend=false;return {error:'合成未接纳，当前回复未发送。'}}
   s.messages.push({role:'user',text:value.text,turnId:'run3',reply:{available:true,...targets()[1],token:undefined}},{role:'assistant',text:'合成回复结果',model:s.model,turnId:'run3',runState:'succeeded'})
   s.messageCount=s.messages.length
 }else if(type==='retractPreview'){
   assert.equal(value.turnId,retract().turnId);assert.ok(!unknown)
   preview={turnId:value.turnId,revision:retract().revision,token:'fixture-preview',warning:'核对文件当前状态后才执行。',files:[{path:'src/合成文件.ts',operation:'restore',diff:'- before\n+ after',stats:{added:1,removed:1}}],alreadyUndone:0}
 }else if(type==='retractConfirm'){
   assert.equal(value.turnId,preview.turnId);assert.equal(value.revision,preview.revision);assert.equal(value.token,preview.token)
   s.messages.splice(-2);s.messageCount=s.messages.length;preview=null
 }else if(type==='retractDismiss'){
   assert.equal(value.turnId,retract().turnId);assert.equal(value.revision,retract().revision);assert.equal(unknown,true);unknown=false
 }else throw Error('Unexpected fixture action '+type)
 update();return {state:snapshot()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s))
const until=async(fn,name)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(40)}throw Error('UI timeout '+name)}
const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const e='+node(s)+';if(e.disabled)throw Error("disabled");e.click()})()');await wait(30)}
const fill=v=>js('(()=>{const e=document.querySelector("textarea");e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const text=()=>js('document.querySelector("textarea").value')
async function choose(id){if(!await has('[data-session-select="'+id+'"]'))await click('.main-header .sidebar-toggle');await click('[data-session-select="'+id+'"]');await until(()=>state.active===id,'session select');await wait(75)}
async function shot(name,w,h){
 win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize');await js('window.dispatchEvent(new Event("resize"))')
 if(await has('.rail-scrim'))await click('.rail-scrim')
 await until(()=>js('!document.querySelector(".rail-scrim")'),'sidebar not obscuring target')
 assert.ok(await js('(()=>{const el=document.querySelector(".reply-retract-dialog")||document.querySelector(".composer"),r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&devicePixelRatio>=1.45})()'),'visible bounds '+name)
 await until(()=>js('(()=>{const el=document.querySelector(".reply-retract-dialog")||document.querySelector(".reply-draft"),r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()'),'target hit test '+name)
 win.webContents.invalidate();await wait(300);await win.webContents.capturePage();await wait(300);const image=await win.webContents.capturePage();assert.ok(!image.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),image.toPNG())
}
// Chromium input (not DOM .click or synthetic :hover). Keep these tests entirely
// outside the shipped renderer so they cannot expose test IPC in the client.
async function testMessageFooter(){
 const driver=win.webContents.debugger;driver.attach('1.3')
 const send=(method,args)=>driver.sendCommand(method,args)
 const mouse=(type,x,y)=>send('Input.dispatchMouseEvent',{type,x,y,...(type==='mouseMoved'?{}:{button:'left',clickCount:1})})
 const key=async(name,code,num)=>{for(const type of [name==='Enter'?'keyDown':'rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:name,code,windowsVirtualKeyCode:num,...(name==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})})}
 const point=async(selector,scroll=false)=>js('(()=>{const e='+node(selector)+';'+(scroll?'e.scrollIntoView({block:"center",behavior:"instant"});':'')+'const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
 const rowsel=i=>'[data-message-index="'+i+'"]',bar=i=>rowsel(i)+' > .message-actions'
 const mode=(i,visible)=>js('(()=>{const s=getComputedStyle('+node(bar(i))+');return s.opacity==='+(visible?'"1"':'"0"')+'&&s.pointerEvents==='+(visible?'"auto"':'"none"')+'})()')
 const boxes=()=>js('Array.from(document.querySelectorAll("[data-message-index]"),e=>[e.offsetTop,e.offsetHeight,e.offsetWidth])')
 const shotFrame=async name=>{await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(250);let image;for(let i=0;i<6;i++){image=await win.webContents.capturePage();if(!image.isEmpty())break;await wait(180)}assert.ok(image&&!image.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),image.toPNG())}
 const allQuiet=async()=>{await js('document.activeElement?.blur()');await mouse('mouseMoved',1,1);await until(async()=>!(await js('document.querySelector("[data-message-index]:hover")!==null')),'pointer outside') }
 try{
   const labels=await js('Array.from(document.querySelectorAll("[data-message-index]"),e=>e.querySelector("time")?.textContent??null)')
   assert.deepEqual(labels,[null,'12月15日 20:35','12月15日 20:35','12月15日 20:36'])
   assert.equal(await js('document.querySelectorAll(".user-wrap [data-message-edit]").length'),2)
   assert.ok(await js('!!document.querySelector(".user-wrap[data-message-index=\\\"2\\\"] [data-retract-turn]")'))
   assert.equal(await js('document.querySelectorAll(".answer [data-retract-turn],.answer [data-message-edit]").length'),0)
   for(const width of [1240,760]){
     win.setContentSize(width,width===760?620:790);await until(()=>js('innerWidth==='+width),'footer dimensions')
     if(await has('.rail-scrim'))await click('.rail-scrim')
     assert.ok(await js('matchMedia("(hover:hover) and (pointer:fine)").matches&&devicePixelRatio>=1.45'),'desktop media')
     for(const index of [0,1,2,3]){
       const selector='[data-message-reply="'+index+'"]'
       const btn=await point(selector,true)
       await allQuiet();await until(()=>mode(index,false),'quiet '+index)
       const geometry=await boxes()
       const textEl=index%2?'.message-text':'.user'
       // Hover near the bottom of the body, also for the multiline assistant
       // whose start may be clipped above the viewport.
       const b=await js('(()=>{const r='+node(rowsel(index)+' '+textEl)+'.getBoundingClientRect();return{x:r.left+Math.min(r.width/2,16),y:r.bottom-3}})()')
       await mouse('mouseMoved',b.x,b.y);await until(()=>mode(index,true),'body hover '+index)
       for(const other of [0,1,2,3])if(other!==index)assert.ok(await mode(other,false),'only hovered message reveals metadata')
       await mouse('mouseMoved',btn.x,btn.y);await until(()=>mode(index,true),'footer reachable '+index)
       assert.ok(await js('(()=>{const e='+node(selector)+';return e.contains(document.elementFromPoint('+btn.x+','+btn.y+'))})()'))
       assert.deepEqual(await boxes(),geometry)
       if(index===2){await shotFrame('message-hover-'+width);await mouse('mousePressed',btn.x,btn.y);await mouse('mouseReleased',btn.x,btn.y);await until(()=>has('.reply-draft'),'physical reply click');await click('#reply-cancel')}
       await mouse('mouseMoved',1,1);await until(()=>mode(index,false),'mouseout '+index)
       assert.deepEqual(await boxes(),geometry)
       if(index===2){
         await shotFrame('message-idle-'+width)
         const editBtn=await point('[data-message-edit="2"]',true)
         const bubble=await point(rowsel(2)+' .user',true);const editTarget=await point('[data-message-edit="2"]')
         await mouse('mouseMoved',bubble.x,bubble.y);await until(()=>mode(2,true),'edit hover')
         await mouse('mouseMoved',editTarget.x,editTarget.y);await mouse('mousePressed',editTarget.x,editTarget.y);await mouse('mouseReleased',editTarget.x,editTarget.y)
         await until(()=>has('.message-editor'),'actual edit icon click')
         assert.equal(await js(node('.message-editor textarea')+'.value'),'最新用户消息');assert.ok(await js(node('#message-edit-submit')+'.disabled'))
         await shotFrame('message-editor-'+width);await click('#message-edit-cancel')
         await until(async()=>!await has('.message-editor'),'cancel does not change fixture history')
         assert.equal(active().messages.length,4);assert.equal(calls.length,0);await allQuiet()
       }
     }
     const id=2
     await js(node(rowsel(id))+'.focus()');await key('Tab','Tab',9)
     await until(()=>js('document.activeElement?.dataset.messageReply==="2"'),'keyboard tabs to hidden group');assert.ok(await mode(id,true))
     await key('Enter','Enter',13);await until(()=>has('.reply-draft'),'keyboard selects reply');await click('#reply-cancel');await allQuiet()
   }
   await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
   await until(()=>js('matchMedia("(hover:none),(pointer:coarse)").matches'),'touch fallback enabled')
   assert.ok(await mode(2,true));assert.ok(await js(node('[data-message-reply="2"]')+'.offsetHeight>=36'))
   await send('Emulation.setTouchEmulationEnabled',{enabled:false})
   await until(()=>js('matchMedia("(hover:hover) and (pointer:fine)").matches'),'mouse restored')
   win.setContentSize(1240,790);await until(()=>js('innerWidth===1240'),'restore size')
   console.log('MESSAGE FOOTER OK: actual Chromium mouse hover/out/click, only current row, invariant geometry, long/short & undated history, keyboard Tab/Enter, touch emulation; 760/1240 at 150% DPI.')
 }finally{driver.detach()}
}
;(async()=>{
 const preload=path.join(out,'preload.cjs')
 fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,s)=>fn(s);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('[data-message-reply="0"]'),'any visible message action')
 await testMessageFooter()
 await fill('保留未发送草稿');await click('[data-message-reply="0"]')
 assert.ok(await has('[aria-label="回复消息草稿"]'));assert.equal(await text(),'保留未发送草稿')
 await click('[data-reply-jump="0"]');await until(()=>js('document.activeElement.dataset.messageIndex==="0"'),'source jump')
 await click('#reply-cancel');assert.equal(calls.length,0);assert.equal(await text(),'保留未发送草稿')
 await fill('');await click('[data-message-reply="1"]');assert.ok(await js(node('#send')+'.disabled'))
 await fill('/search public');await until(()=>has('.reply-error'),'search blocked');assert.ok(await js(node('#send')+'.disabled'))
 await fill('保留未发送草稿');await shot('reply-draft-1240',1240,790);await shot('reply-draft-760',760,560)
 await click('#send');await until(()=>js(node('.reply-error')+'?.textContent.includes("合成未接纳")'),'failed admission retains draft')
 assert.equal(await text(),'保留未发送草稿');assert.ok(await has('.reply-draft'))
 await click('#send');await until(()=>has('[data-reply-history="1"]'),'history quote restored from state');assert.equal(await has('.reply-draft'),false);assert.equal(await text(),'')
 await click('[data-reply-history="1"]');await until(()=>js('document.activeElement.dataset.messageIndex==="1"'),'history jump')
 await choose('b');await click('[data-message-reply="0"]');assert.ok(await has('.reply-draft'));await choose('a');assert.equal(await has('.reply-draft'),false)
 await click('[data-message-reply="4"]');assert.ok(await has('.reply-draft'))
 await fill('撤回时不提交新草稿')
 await click('[data-retract-turn="run3"]');await until(()=>has('#retract-confirm'),'verified preview')
 await js('(()=>{const e=document.querySelector("#retract-confirm");e.focus();e.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}))})()')
 await until(()=>js('document.activeElement.getAttribute("aria-label")==="关闭撤回窗口"'),'modal focus wraps')
 await js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
 assert.equal(calls.filter(x=>x.type==='send').length,2,'no accidental composer send through modal')
 assert.equal(active().messages.length,6);assert.ok(await has('.retract-files'));await click('.retract-files summary');await shot('retract-diff-760',760,560);await shot('retract-diff-1240',1240,790)
 await click('#retract-confirm');await until(async()=>!await has('.reply-retract-dialog')&&active().messages.length===4,'confirm latest only')
 assert.equal(await has('.reply-draft'),false,'removed source clears draft')
 assert.equal(await text(),'撤回时不提交新草稿')
 unknown=true;update();await until(()=>has('#retract-recovery'),'uncertain outcome warning')
 await click('#retract-recovery');await until(()=>has('#retract-dismiss'),'unknown dialog retains session/disk')
 assert.ok(await js(node('#retract-confirm')+'.disabled'));await click('#retract-dismiss');await until(async()=>!await has('.reply-retract-dialog'),'explicit preserve')
 assert.equal(active().messages.length,4)
 await click('[data-message-reply="1"]');assert.ok(await has('.reply-draft'))
 state.rendererScope='fixture-reply-b';scopeRev++;update();await until(async()=>!await has('.reply-draft'),'account switch invalidates draft')
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.deepEqual(calls.filter(x=>x.type==='send').map(x=>x.value.text),['保留未发送草稿','保留未发送草稿'])
 console.log('P70 REPLY RENDERER OK: any message reply, draft/cancel/source jump, search/no implicit submit, failed admission and accepted history, scope isolation, latest-turn withdrawal file preview/diff/explicit confirm, uncertain outcome preserve, 760/1240 at 150% DPI; zero network.')
 app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
