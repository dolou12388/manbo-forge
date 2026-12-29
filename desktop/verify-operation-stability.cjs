// Actual renderer/Chromium with synthetic host snapshots and no tools or network.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.FORGE_OPERATION_FIXTURE,baseline=process.env.FORGE_OPERATION_BASELINE==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-operation-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const model='fixture',root='D:\\Synthetic\\operations',turn='active',now=Date.now()
const rows=Array.from({length:12},(_,i)=>[{role:'user',text:'早期消息 '+i,turnId:'old'+i},{role:'assistant',model,text:'早期正文。'.repeat(80),turnId:'old'+i,runState:'succeeded'}]).flat()
const answer={role:'assistant',model,turnId:turn,runState:'running',text:'正在分析项目。'.repeat(32),tools:[{name:'read_file',label:'src/fixture-0.ts',callId:0,status:'准备中',phase:'requested'}]}
rows.push({role:'user',turnId:turn,text:'核对项目，输出报告。',reply:{available:true,index:1,role:'assistant',preview:'早期正文'}},answer)
const s={id:'a',title:'合成会话',model,root,projectId:'p',messages:rows,messageCount:rows.length}
const state={logged:true,revision:0,rendererScope:'fixture-operations',account:'synthetic',active:'a',sessions:[s],projects:[{id:'p',name:'合成项目',root}],models:[model],agentProfiles:[],permission:{mode:'default'},tasks:[{id:'a',runId:turn,title:'合成任务',startedAt:now}],recentTasks:[],busy:'a',taskLimit:3,skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:false,tabs:[]},computer:{windows:[]}},searchEngine:'bing'}
let win,network=0,stamp=10
const errors=[],actions=[],results={baseline,frames:[]}
const snap=()=>structuredClone({...state,revision:++state.revision})
ipcMain.handle('action',async(_,type,value,owner)=>{if(type!=='state'){actions.push({type,value,owner});throw Error('Unexpected host action '+type)}return {state:snap()}})
const wait=t=>new Promise(r=>setTimeout(r,t)),js=code=>win.webContents.executeJavaScript(code).catch(e=>{throw Error(code.slice(0,240)+': '+e.message+' '+errors.join('; '))}),q=s=>'document.querySelector('+JSON.stringify(s)+')'
async function until(fn,why){for(let i=0;i<120;i++){if(await fn())return;await wait(25)}throw Error('Timeout: '+why+' '+errors.join('; '))}
const cdp=(method,p)=>win.webContents.debugger.sendCommand(method,p)
const group='[data-run="active"] .operation-group',toggle=group+' .operation-toggle',preview=group+' .operation-preview',status=preview+' .tool-status',body='[data-run="active"] .message-text',feed='.feed'
const has=s=>js('!!'+q(s)),click=s=>js(q(s)+'.click()')
const metric=()=>js(`(()=>{const f=${q(feed)},g=${q(group)},p=${q(preview)},b=${q(body)};return {scroll:f.scrollTop,total:f.scrollHeight,remaining:f.scrollHeight-f.clientHeight-f.scrollTop,height:g.getBoundingClientRect().height,previewHeight:p?.getBoundingClientRect().height||0,previewRows:p?.querySelectorAll('.tool-event').length||0,bodyOffset:b.getBoundingClientRect().top-f.getBoundingClientRect().top+f.scrollTop,bodyViewport:b.getBoundingClientRect().top-f.getBoundingClientRect().top,status:p?.querySelector('.tool-status')?.title||null}})()`)
async function paint(label){
  answer.elapsed=++stamp;win.webContents.send('state',snap())
  await until(()=>js(q('[data-run="active"] .author')+'.innerText.includes("用时 '+stamp+' 秒")'),'render '+label)
  // Hidden Chromium may run requestAnimationFrame at 1 Hz even with
  // backgroundThrottling disabled. Wait for host commit/effects, then read
  // actual layout; no dependency on an invisible compositor paint cadence.
  await wait(30)
  const frame=await metric();results.frames.push({label,...frame});return frame
}
function span(list,key){return Math.max(...list.map(f=>f[key]))-Math.min(...list.map(f=>f[key]))}
async function pointer(selector){
 const pt=await js(`(()=>{let e=${q(selector)};e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),f=${q(feed)}.getBoundingClientRect(),y=(Math.max(r.top,f.top)+Math.min(r.bottom,f.bottom))/2;return {x:r.left+16,y}})()`)
 for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,...pt,button:'left',clickCount:1})
}
async function key(key,code){for(const type of [key==='Enter'?'keyDown':'rawKeyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code,...(key==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})})}
;(async()=>{
 await app.whenReady();const preload=path.join(out,'preload.cjs')
 fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:f=>{const h=(_,s)=>f(s);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:800,useContentSize:true,webPreferences:{preload,contextIsolation:true,sandbox:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));win.webContents.debugger.attach('1.3');await cdp('Emulation.setDeviceMetricsOverride',{width:1240,height:800,deviceScaleFactor:1.5,mobile:false})
 await until(()=>has(status),'initial requested')
 // No answer text changes during the short tool burst: measured feed motion
 // comes from renderer disclosure geometry, not streaming text.
 await paint('start')
 for(let i=0;i<8;i++){
   if(i){answer.tools.push({name:'read_file',label:'src/fixture-'+i+'.ts',callId:i,status:'准备中',phase:'requested'});const requested=await paint('request-'+i);assert.equal(requested.status,'准备中')}
   Object.assign(answer.tools.at(-1),{status:'已完成',phase:'completed',output:'读取成功'})
   const completed=await paint('complete-'+i);assert.equal(completed.status,baseline?null:'已完成')
 }
 const shell={name:'run_terminal',label:'fixture command',callId:100,status:'执行中',phase:'executing',live:true,output:'line 1'}
 answer.tools.push(shell);await paint('terminal-start')
 shell.output=Array.from({length:150},(_,i)=>'fixture line '+i).join('\n');await paint('terminal-long-output')
 shell.live=false;shell.phase='completed';shell.status='已完成';await paint('terminal-completed')
 const short=results.frames.filter(x=>/^(start|request-|complete-)/.test(x.label)),terminal=results.frames.slice(-3)
 results.short={heightDelta:span(short,'height'),scrollDelta:span(short,'scroll'),bodyOffsetDelta:span(short,'bodyOffset')}
 results.terminal={heightDelta:span(terminal,'height'),scrollDelta:span(terminal,'scroll'),bodyOffsetDelta:span(terminal,'bodyOffset')}
 for(const sample of [...short,...terminal])assert.ok(sample.remaining<=2,'follow bottom lost: '+JSON.stringify(sample))
 for(const kind of ['short','terminal'])for(const field of ['heightDelta','scrollDelta','bodyOffsetDelta'])assert.ok(baseline?results[kind][field]>18:results[kind][field]<=1,kind+' '+field+' '+JSON.stringify(results[kind]))
 // Reading earlier history does not follow later tool/answer updates.
 await js('(()=>{const f='+q(feed)+';f.scrollTop=500;f.dispatchEvent(new Event("scroll"))})()');await wait(50);const oldScroll=(await metric()).scroll
 answer.tools.push({name:'read_file',label:'read while reviewing',callId:101,status:'准备中',phase:'requested'})
 await paint('reader-scrolled');assert.ok(Math.abs((await metric()).scroll-oldScroll)<2,'reader pulled down')
 await pointer('[data-message-index="1"] .message-text')
 await until(()=>js('document.activeElement?.dataset.messageIndex==="1"'),'actual content pointer focus')
 results.pointerOutline=await js('getComputedStyle(document.activeElement).outlineStyle')
 assert.equal(results.pointerOutline,baseline?'solid':'none')
 // Deliberate keyboard source jump still places focus at the source and
 // retains visible keyboard focus. Content clicks must not remove reply UI.
 await js(q('.reply-history-link')+'.focus()');await until(()=>js('document.activeElement?.classList.contains("reply-history-link")'),'reference button focused');await key('Enter',13)
 await until(()=>js('document.activeElement?.dataset.messageIndex==="1"'),'keyboard source jump')
 results.keyboardOutline=await js('getComputedStyle(document.activeElement).outlineStyle');assert.equal(results.keyboardOutline,'solid')
 if(!baseline){
   // Open the exact live terminal via its collapsed preview; group remains
   // expanded and the row remains open while another update completes it.
   shell.live=true;shell.phase='executing';shell.status='执行中';await paint('terminal-live-again')
   const detail='[data-operation-tool="a:active:tool:8:100"]'
   await click(preview+' '+detail+' > summary')
   await until(()=>has(group+' .operation-list '+detail+'[open] pre'),'manual exact details')
   shell.output+='\nlatest terminal output';await paint('terminal-manually-expanded')
   assert.ok(await js(q(group+' .operation-list '+detail+'[open] pre')+'.textContent.endsWith("latest terminal output")'))
   shell.live=false;shell.phase='completed';shell.status='已完成';await paint('manual-completed');assert.ok(await has(detail+'[open]'))
   await click(toggle);await until(()=>has(preview),'collapse after inspecting')
   assert.equal(await has(preview+' details[open]'),false)
 }
 const pending={name:'run_terminal',label:'approval command',callId:102,status:'待审批',phase:'awaiting_approval'};answer.tools.push(pending)
 state.tasks[0].approvalId='approval';state.approval={id:'approval',kind:'shell',sessionId:'a',runId:turn,title:'Windows PowerShell',detail:'fixture approved command',root,cwd:root,timeoutSeconds:60,permissionMode:'default',risk:'Fixture'};state.awaiting=true
 await paint('awaiting-approval');await until(()=>has('#deny'),'approval still visible')
 assert.equal(await js(q(status)+'.title'),'待审批');delete state.tasks[0].approvalId;delete state.approval;state.awaiting=false
 pending.phase='unknown';pending.status='结果未知';await paint('unknown-result')
 assert.ok(await js(q(group+' .operation-critical')+'.textContent.includes("结果未知")'))
 // Completion should collapse automatically only once, not keep old live
 // previews indefinitely; exact critical summary remains in history.
 state.busy=null;state.tasks=[];answer.runState='succeeded';await paint('turn-completed')
 assert.equal(await has(preview),false);assert.ok(await has(group+' .operation-critical'))
 await click(toggle);await until(()=>has(group+' .operation-list'),'full history')
 await js('document.querySelectorAll('+JSON.stringify(group+' .tool-bundle > button[aria-expanded="false"]')+').forEach(b=>b.click())');await wait(40)
 assert.equal(await js('document.querySelectorAll('+JSON.stringify(group+' .operation-list .tool-event')+').length'),answer.tools.length)
 assert.equal(actions.length,0);assert.equal(network,0);assert.deepEqual(errors,[])
 if(!baseline)results.transcript=await require('./verify-transcript-scenarios.cjs')({answer,state,snap,win,until,has,js,click,key,wait,out});assert.equal(actions.length,0);assert.equal(network,0);assert.deepEqual(errors,[])
 results.network=network;fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(results,null,2));console.log('OPERATION STABILITY OK',JSON.stringify({baseline,short:results.short,terminal:results.terminal,pointerOutline:results.pointerOutline,keyboardOutline:results.keyboardOutline,network}));app.quit()
})().catch(e=>{console.error(e.stack);fs.writeFileSync(path.join(out,'failure-frames.json'),JSON.stringify(results,null,2));app.exit(1)})
