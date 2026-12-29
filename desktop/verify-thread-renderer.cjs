// Offline measurement against the shipped entry point, its real textarea and host state subscription.
// Counts are measured by Chromium coverage in a separate pass from timing; no production instrumentation.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_THREAD_PERF,baseline=process.env.MANBO_THREAD_BASELINE==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-thread-perf-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const long=process.env.MANBO_THREAD_LONG==='1',full=process.env.MANBO_THREAD_FULL==='1'
const bytes=value=>require('node:v8').serialize(value).byteLength
const n=long?400:48,model='offline',rows=[],table='| 项目 | 结果 |\n| --- | --- |\n| 布局 | 完成 |\n| 回归 | 完成 |',doc='https://example.invalid/report'
for(let i=0;i<n;i++){
 const turnId='t'+i,source={id:'S1',sessionId:'a',turnId,kind:'web',title:'资料 '+i,checkedAt:'2026-01-01T00:00:00Z',url:doc}
 rows.push({id:'q'+i,role:'user',text:'整理第 '+i+' 轮报告。',turnId,createdAt:1760000000000+i},{id:'a'+i,role:'assistant',model,turnId,createdAt:1760000010000+i,runState:'succeeded',sources:i%12===0?[source]:[],text:'## 第 '+i+' 轮：验收报告\n\n**工程团队**检查了以下项目：\n\n'+table+'\n\n- 正常流程\n- 异常返回\n- 断线恢复\n\n```js\nconst valid = rows.every(row => row.ok);\n```\n\n'+(i%12===0?'[资料]('+doc+') [S1]。':'未发现其他异常。')})
}
if(long)for(const m of rows)if(m.role==='assistant')m.text+='\n\n'+'合成历史用于验证输入和滚动性能。'.repeat(126)
if(long)rows.at(-1).runState='running'
const s={id:'a',title:'fixture',projectId:'p',root:'D:\\Synthetic\\perf',model,messages:rows,messageCount:rows.length},other={...s,id:'b',projectId:null,root:null,title:'empty',messages:[],messageCount:0}
const state={rendererScope:'fixture-owner',logged:true,revision:0,account:'fixture',active:'a',sessions:[s,other],projects:[{id:'p',name:'test',root:s.root}],models:[model],permission:{mode:'default'},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},agentProfiles:[],mcp:[],interaction:{browser:{allowed:true,embedded:true,tabs:[]},computer:{windows:[]}},context:{model,knownWindow:false},turnMetrics:{rounds:n}}
let win,network=0,errors=[],calls=[],seq=0
const snap=()=>structuredClone({...state,sessions:state.active==='a'?[s,other]:[{...s,messages:[]},other],revision:++state.revision})
ipcMain.handle('action',async(_,type,value,owner)=>{if(type!=='state'){assert.equal(owner,state.active);calls.push({type,value});if(type!=='interactionBrowser'&&type!=='select')throw Error('Unexpected action '+type);if(type==='select')state.active=value}return {state:snap()}})
const delay=ms=>new Promise(r=>setTimeout(r,ms)),js=s=>win.webContents.executeJavaScript(s).catch(e=>{console.error(s,errors);throw e})
async function until(f,label){for(let i=0;i<180;i++){if(await f())return;await delay(20)}throw Error(label)}
const settled=()=>js('new Promise(ok=>setTimeout(()=>{void document.querySelector(".thread").offsetHeight;ok(true)},0))')
async function key(){
 await js('void(document.querySelector("textarea").focus())')
 const before=await js('window.inputTimes.length')
 await win.webContents.debugger.sendCommand('Input.insertText',{text:'x'})
 await until(()=>js('window.inputTimes.length>'+before),'native input event not observed')
 await settled()
 return js('window.inputTimes.at(-1)')
}
let sentBytes=0
async function stream(waitForLayout=true){
 rows.at(-1).text+=' tick'+(++seq)
 const start=performance.now()
 let packet
 if(long&&!full){
   const {streamUpdate}=await import('./stream-update.mjs')
   packet=streamUpdate(state.revision,state.rendererScope,state.active,rows.length-1,rows.at(-1),state.turnMetrics)
   state.revision++
 }else packet=snap()
 win.webContents.send('state',packet)
 sentBytes=bytes(packet)
 if(!waitForLayout)return
 // Observe committed content and layout; hidden Windows are frame-throttled, so do not time rAF.
 await until(()=>js('document.querySelector(".thread .answer:last-child .message-text").textContent.endsWith("tick'+seq+'")'),'stream not committed')
 await settled()
 return performance.now()-start
}
const med=xs=>+([...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)]).toFixed(1)
async function parseCount(action,name='sourceCitations'){
 const d=win.webContents.debugger
 await d.sendCommand('Profiler.startPreciseCoverage',{callCount:true,detailed:false})
 await action()
 const {result}=await d.sendCommand('Profiler.takePreciseCoverage')
 await d.sendCommand('Profiler.stopPreciseCoverage')
 const f=result.filter(s=>s.url.endsWith('/ui.js')).flatMap(s=>s.functions).filter(f=>f.functionName===name)
 return f.reduce((a,f)=>a+f.ranges[0].count,0)
}
;(async()=>{
 fs.writeFileSync(path.join(out,'fixture-preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:f=>{const h=(_,s)=>f(s);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})")
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1100,height:700,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,preload:path.join(out,'fixture-preload.cjs')}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>js('!!document.querySelector("[data-run=t'+(n-1)+']")'),'mount')
 win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Profiler.enable')
 await js('window.inputTimes=[];document.addEventListener("input",()=>{const t=performance.now();setTimeout(()=>{void document.querySelector(".thread").offsetHeight;window.inputTimes.push(performance.now()-t)},0)},true);true')
 await key();await stream()
 await win.webContents.debugger.sendCommand('Performance.enable')
 const metrics=async()=>Object.fromEntries((await win.webContents.debugger.sendCommand('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
 const inputs=[],streamTimes=[],inputScript=[],streamScript=[]
 for(let i=0;i<7;i++){const pre=await metrics();inputs.push(await key());const mid=await metrics();streamTimes.push(await stream());const end=await metrics();inputScript.push(1000*(mid.ScriptDuration-pre.ScriptDuration));streamScript.push(1000*(end.ScriptDuration-mid.ScriptDuration))}
 if(long){
   const mounted=await js('document.querySelectorAll(".thread [data-message-index]").length')
   const switches=[]
   for(let i=0;i<20;i++){
     state.active='b';win.webContents.send('state',snap())
     await until(()=>js('!!document.querySelector("[data-drop-session=b]")'),'leave')
     state.active='a'
     const t=performance.now()
     win.webContents.send('state',snap())
     await until(()=>js('!!document.querySelector("[data-run=t399]")'),'restore')
     await settled();switches.push(+(performance.now()-t).toFixed(1))
   }
   const fullBytes=bytes(state)
   const burstCount=30
   await js('(()=>{const e=document.querySelector("textarea");e.focus();e.setSelectionRange(e.value.length,e.value.length);window.inputTimes=[];return true})()')
   const start=performance.now(),events=[]
   for(let i=0;i<burstCount;i++){
     await delay(Math.max(0,start+i*70-performance.now()))
     await stream(false)
     events.push(win.webContents.debugger.sendCommand('Input.insertText',{text:'z'}))
   }
   await Promise.all(events)
   await until(()=>js('window.inputTimes.length==='+burstCount+'&&document.querySelector(".thread .answer:last-child .message-text").textContent.endsWith("tick'+seq+'")'),'burst did not settle')
   assert.equal(await js('document.querySelector("textarea").value.split("z").length-1'),burstCount)
   const times=(await js('window.inputTimes')).sort((a,b)=>a-b)
   const burst={count:burstCount,inputMedian:med(times),inputP95:+times[Math.ceil(burstCount*.95)-1].toFixed(1),settledMs:Math.round(performance.now()-start)}
   let history
   const rowName=full?'Message':'MessageRow'
   const rowCalls={input:await parseCount(key,rowName),stream:await parseCount(stream,rowName)}
   if(!full){
     assert.equal(mounted,40)
     await js('document.querySelector(".feed").scrollTop=0')
     await until(()=>js('document.querySelector(".thread [data-message-index]")?.dataset.messageIndex==="720"'),'load earlier history')
     assert.ok(await js('document.querySelector(".feed").scrollTop>200'),'anchor retained')
     const {streamUpdate}=await import('./stream-update.mjs')
     const invalid=streamUpdate(++state.revision,state.rendererScope,state.active,rows.length-1,{...rows.at(-1),text:'INVALID_PATCH'},state.turnMetrics)
     state.revision++
     rows.at(-1).text='RESYNC_OK'
     state.replyTargets={12:{index:12,token:'synthetic'}}
     rows[612].reply={available:true,index:12,role:'user',preview:'near start'}
     rows.at(-2).reply={available:true,index:612,role:'user',preview:'old turn'}
     win.webContents.send('state',invalid)
     await until(()=>js('document.querySelector(".thread .answer:last-child .message-text").textContent.includes("RESYNC_OK")'),'snapshot resynchronization')
     await js('document.querySelector(".reply-history-link").click()')
     await until(()=>js('document.activeElement?.dataset.messageIndex==="612"'),'jump beyond first mounted page')
     const startJump=performance.now()
     await js(`document.querySelector('[data-message-index="612"] .reply-history-link').click()`)
     await until(()=>js('document.activeElement?.dataset.messageIndex==="12"'),'jump to first page')
     await settled()
     history={jumpMs:Math.round(performance.now()-startJump),mounted:await js('document.querySelectorAll(".thread [data-message-index]").length')}
     const top=()=>js(`document.querySelector('[data-message-index="12"]').getBoundingClientRect().top`)
     const before=await top()
     await stream(false);await settled();await delay(100)
     history.drift=Math.abs(await top()-before)
     assert.ok(history.drift<2,'stream moved history')
     history.inputMs=await key()
     await js(`document.querySelector('[data-message-edit="12"]').click()`)
     await until(()=>js('document.activeElement.matches(".message-editor textarea")'),'editor focus')
     await win.webContents.debugger.sendCommand('Input.insertText',{text:'changed'})
     await until(()=>js('document.querySelector(".message-editor textarea").value.endsWith("changed")'),'edit preserved')
     await js('document.querySelector(".composer textarea").focus()')
     const endStart=performance.now()
     await js('(()=>{const el=document.querySelector(".feed");el.scrollTop=el.scrollHeight;return true})()')
     await until(()=>js('document.querySelector(".thread .answer:last-child .message-text")?.textContent.endsWith("tick'+seq+'")'),'return to newest answer')
     await settled()
     const windowInfo=()=>js(`(()=>{
       const f=document.querySelector(".feed"), rows=[...f.querySelectorAll("[data-message-index]")]
       const box=f.getBoundingClientRect()
       return {first:+rows[0].dataset.messageIndex,indices:rows.map(e=>+e.dataset.messageIndex),bottom:f.scrollHeight-f.scrollTop-f.clientHeight,visible:rows.some(e=>e.getBoundingClientRect().bottom>box.top&&e.getBoundingClientRect().top<box.bottom)}
     })()`)
     const tailView=await windowInfo()
     assert.ok(tailView.bottom<3&&tailView.visible,'return to visible tail')
     history.tailLayoutMs=Math.round(performance.now()-endStart)
     assert.ok(history.mounted<=120)
     assert.equal(rowCalls.input,0)
     await until(async()=>{const w=await windowInfo();return w.first===760&&w.bottom<3&&w.visible},'latest page retained at bottom')
     history.trimMs=Math.round(performance.now()-endStart)
     history.tailMounted=(await windowInfo()).indices.length
     for(let start=720;start>=640;start-=40){
       await js('document.querySelector(".feed").scrollTop=0')
       await until(async()=>{const w=await windowInfo();return w.first===start&&w.visible},'page back to '+start)
       assert.ok((await windowInfo()).indices.length<=120)
     }
     // A partial page down must preserve the last visible row across the trim.
     const place=async i=>js(`(()=>{
       const f=document.querySelector(".feed"), row=f.querySelector('[data-message-index="${i}"]')
       f.scrollTop+=row.getBoundingClientRect().bottom-f.getBoundingClientRect().bottom
       return row.getBoundingClientRect().top
     })()`)
     const anchor=await place(719)
     await until(async()=>{const w=await windowInfo();return w.first===680&&w.visible},'page ahead')
     history.anchorDrift=Math.abs(await js(`document.querySelector('[data-message-index="719"]').getBoundingClientRect().top`)-anchor)
     assert.ok(history.anchorDrift<2,'paging lost anchor')
     await js('document.querySelector(".reply-history-link").click()')
     await until(()=>js('document.activeElement?.dataset.messageIndex==="612"'),'second jump')
     await js(`document.querySelector('[data-message-index="612"] .reply-history-link').click()`)
     await until(()=>js('document.activeElement?.dataset.messageIndex==="12"'),'second early jump')
     await delay(70)
     assert.ok(await js('document.querySelector(".message-editor textarea").value.endsWith("changed")&&document.activeElement.dataset.messageIndex==="12"'))
     await js('document.querySelector(".composer textarea").focus()')
     await js(`(()=>{const f=document.querySelector('.feed'),gap=document.querySelector('.thread > [aria-hidden=true]');f.scrollTop+=gap.getBoundingClientRect().top+gap.offsetHeight/2-f.getBoundingClientRect().top;return true})()`)
     await until(async()=>{const w=await windowInfo();return w.first>300&&w.first<500&&w.visible},'scrollbar drag into unmounted history')
     assert.ok(await js('document.activeElement.matches(".composer textarea")'),'scrollbar stole focus')
     const middle=await windowInfo()
     assert.equal(new Set(middle.indices).size,middle.indices.length)
     assert.ok(middle.indices.length<=120)
     history.dragFirst=middle.first
     state.active='b';win.webContents.send('state',snap())
     await until(()=>js('!!document.querySelector("[data-drop-session=b]")'),'leave mid history')
     assert.equal(await js('document.querySelector(".composer textarea").value'),'')
     state.active='a';win.webContents.send('state',snap())
     await until(()=>js('!!document.querySelector("[data-run=t399]")'),'restore after reading')
     await until(async()=>{const w=await windowInfo();return w.first===760&&w.visible&&w.bottom<3},'reset history on session switch')
     assert.equal(await js('document.querySelector(".composer textarea").value.split("z").length-1'),burstCount)
     console.log('HISTORY '+JSON.stringify(history))
   }
   const result={history,switchP95:[...switches].sort((a,b)=>a-b)[18],n,mounted,rowCalls,full,sentBytes,fullBytes,burst,inputMedian:med(inputs),inputMax:Math.max(...inputs),streamMedian:med(streamTimes),streamScriptMedian:med(streamScript),switches,switchMedian:med(switches),network}
   assert.deepEqual(errors,[]);assert.equal(network,0)
   fs.writeFileSync(path.join(out,'perf.json'),JSON.stringify(result,null,2));console.log('LONG THREAD '+JSON.stringify(result));app.quit();return
 }
 const perDraft=await parseCount(key),perStream=await parseCount(stream)
 if(baseline){assert.ok(perDraft>=n&&perStream>=n,JSON.stringify({perDraft,perStream}))}else{assert.equal(perDraft,0);assert.equal(perStream,1)}
 assert.equal(await js('document.querySelector("textarea").value.length'),9)
 const source=(sel='')=>'document.querySelector(".thread .answer '+sel+'")'
 assert.ok(await js(source('.source-citation')+'.title.includes("资料 0")'))
 await js(source('.source-citation')+'.click()')
 assert.ok(await js(source('.research-sources')+'.open'))
 // Identical markdown with updated source metadata and changed permission must not use old handlers or labels.
 rows[1].sources[0].title='renamed';state.interaction.browser.allowed=false;win.webContents.send('state',snap())
 await until(()=>js(source('.source-citation')+'.title.includes("renamed")&&'+source('.message-browser-link')+'.disabled'),'stale metadata or link grant')
 rows[1].sources[0].turnId='wrong';win.webContents.send('state',snap())
 await until(()=>js('!document.querySelector(".answer .source-citation")?.closest("[data-run=t0]")'),'revoked citation')
 assert.equal(await js('document.querySelector("[data-run=t0] .source-citation")===null'),true)
 assert.equal(await js('document.querySelector("[data-run=t0] .message-text").innerText.includes("[S1]")'),true)
 assert.equal(calls.some(c=>c.type==='interactionBrowser'),false);assert.equal(network,0);assert.deepEqual(errors,[])
 const result={scenario:'48 history pairs / real renderer / native text + full IPC snapshots / seven timed samples after warm-up',baseline,rounds:n,parseCalls:{perDraft,perStream},milliseconds:{inputToLayoutTimer:inputs.map(x=>+x.toFixed(1)),inputMedian:med(inputs),streamDeliveryToObservedLayout:streamTimes.map(x=>+x.toFixed(1)),streamMedian:med(streamTimes),inputScriptMedian:med(inputScript),streamScriptMedian:med(streamScript)} ,rendererHeapMiB:+((await metrics()).JSHeapUsedSize/1048576).toFixed(1),network}
 fs.writeFileSync(path.join(out,'perf.json'),JSON.stringify(result,null,2));console.log('THREAD PERF OK '+JSON.stringify(result));app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
