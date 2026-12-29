// Production renderer, isolated synthetic context and memory broker. No real
// model, scheduler, project files, credentials, installed profile or network.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_CONTEXT_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-context-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated context fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const now=Date.now(),model='fixture-long-current-model-v1-preview',ref={id:'prior-ref',kind:'decision',title:'合成项目历史约定',source:{type:'manual'},updatedAt:now}
const sessionA={id:'a',title:'合成项目对话',model,projectId:'p',root:'D:\\Synthetic',messages:[{role:'user',turnId:'t1',text:'合成请求，不读取实际项目。'},{role:'assistant',turnId:'t1',model,runState:'succeeded',startedAt:now-3600000,text:'合成答案，包含真正提供的记忆。',memoryRefs:[ref]},{role:'user',turnId:'t2',text:'验证模型伪造标记。'},{role:'assistant',turnId:'t2',model,runState:'succeeded',startedAt:now-1000,text:'我声称引用 [M99]，这只是文字。'}],messageCount:4}
const known={model,limit:128000,input:120000,output:8000,source:'gateway',knownWindow:true,workingSource:'gateway',maximumWorkingInput:248000,manualInput:null,observedInput:null,advertisedContext:256000,recommendedInput:120000,advertisedInput:250000,advertisedOutput:30000,capacityProtocol:'chat',capacityCheckedAt:now,estimatedTotal:55000,effectiveTrigger:102000,used:60000,trigger:102000,usageSource:'sdk-estimate',providerInput:50000,providerOutput:1200,checkedAt:now,autoCompact:true,effectiveAuto:true,hold:false,canCompact:true,revision:'ctx1',compaction:null}
const memory={available:true,enabled:false,revision:0,entries:[]}
const state={logged:true,revision:0,account:'合成账号',active:'a',sessions:[sessionA,{id:'b',title:'独立合成对话',model,messages:[],messageCount:0}],projects:[{id:'p',name:'合成项目',root:'D:\\Synthetic'}],models:[model],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:true},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}},context:{...known},projectMemory:memory}
let win,network=0,rejectMemory=false,rejectWindow=false,contextRev=1;const errors=[],calls=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
const touchContext=()=>state.context.revision='ctx'+(++contextRev)
ipcMain.handle('action',async(_,type,value,owner)=>{
 if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value})
 if(type==='contextAuto'){assert.equal(value.revision,state.context.revision);Object.assign(state.context,{autoCompact:value.enabled,effectiveAuto:value.enabled,hold:false});touchContext()}
 else if(type==='contextWindow'){
   const c=state.context
   assert.equal(value.sessionId,state.active);assert.equal(value.model,c.model);assert.equal(value.revision,c.revision)
   assert.ok(value.input===null||Number.isSafeInteger(value.input)&&value.input>=1024&&value.input<=c.maximumWorkingInput)
   assert.equal(state.tasks.length,0)
   if(rejectWindow){rejectWindow=false;return {error:'合成窗口保存失败，原配置保留。'}}
   c.manualInput=value.input
   c.input=Math.min(value.input??c.recommendedInput??256000,c.maximumWorkingInput)
   c.workingSource=c.observedInput===c.input?'adaptive':value.input!==null?'manual':c.knownWindow?'gateway':'default'
   c.effectiveTrigger=Math.floor(c.input*.85);c.used=null;c.usageSource='unknown'
   touchContext()
 }
 else if(type==='memoryEnable'){assert.equal(owner,'a');assert.equal(value.revision,memory.revision);memory.enabled=value.enabled;memory.storageFault=false;memory.revision++}
 else if(type==='memorySave'){
   assert.equal(owner,'a');assert.equal(value.revision,memory.revision)
   if(rejectMemory){rejectMemory=false;return {error:'合成保存失败，草稿未修改。'}}
   const {kind,title,content,source,id}=value,entry={kind,title,content,source,id:id||'new-note',createdAt:now,updatedAt:now,sourceValid:true}
   if(id){const r=memory.entries.find(r=>r.id===id);assert.ok(r);Object.assign(r,entry)}else memory.entries.push(entry)
   memory.revision++
 }else if(type==='memoryRemove'){assert.equal(owner,'a');assert.equal(value.revision,memory.revision);memory.entries.splice(memory.entries.findIndex(r=>r.id===value.id),1);memory.revision++}
 else if(type==='select'){
   state.active=value;state.projectMemory=value==='a'?memory:{available:false,enabled:false,revision:0,entries:[]}
   Object.assign(state.context,{used:null,usageSource:'unknown',canCompact:false});touchContext()
 }else throw Error('Unexpected synthetic operation '+type)
 update();return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),contains=(s,x)=>js(node(s)+'?.innerText.includes('+JSON.stringify(x)+')')
const until=async(fn,name)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const e='+node(s)+';if(e.disabled)throw Error("disabled");e.click()})()');await wait(30)}
const option=(s,v)=>js('(()=>{const e='+node(s)+';e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()')
const fill=(s,v)=>js('(()=>{const e='+node(s)+';Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const field=s=>js(node(s)+'.value')
async function shot(name,w,h,selector,settings=true){
 win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize '+w+'x'+h)
 await js('window.dispatchEvent(new Event("resize"))');await wait(120)
 if(!settings&&await has('.rail-scrim'))await click('.rail-scrim')
 if(selector)await js(node(selector)+'.scrollIntoView({block:"nearest"})')
 if(settings)assert.ok(await js('(()=>{const p=document.querySelector(".preferences"),n=document.querySelector(".pref-scroll"),r=p.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&n.scrollWidth<=n.clientWidth+2})()'),'settings bounds '+name)
 else assert.ok(await js('(()=>{const p=document.querySelector(".composer").getBoundingClientRect(),m=document.querySelector(".conversation-metrics #context-meter").getBoundingClientRect();return m.width>0&&m.height>0&&m.left>=p.left-1&&m.right<=p.right+1&&m.top>=p.bottom-1&&m.bottom<=innerHeight+1&&["#send","#permission","#model"].every(s=>{const r=document.querySelector(s).getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=p.left-1&&r.right<=p.right+1&&r.top>=p.top-1&&r.bottom<=p.bottom+1})})()'),'composer and below-composer context meter bounds '+name)
 assert.ok(await js('devicePixelRatio>=1.45'))
 let img
 for(let i=0;i<4;i++)try{win.webContents.invalidate();await wait(200);await win.webContents.capturePage();await wait(250);img=await win.webContents.capturePage();if(!img.isEmpty())break}catch(e){if(i===3)throw e}
 assert.ok(img&&!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
 fs.writeFileSync(path.join(out,'ui-preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron')
 contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'ui-preload.cjs')}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('#context-meter'),'context meter')
 assert.match(await js(node('#context-meter')+'.getAttribute("aria-label")'),/SDK 估算.*50%/)
 assert.equal(await js('document.querySelectorAll(".memory-refs").length'),1,'model-authored fake reference is not trusted')
 await click('.memory-refs summary');assert.ok(await contains('.memory-refs','合成项目历史约定'))
 await shot('context-meter-wide',1240,790,null,false)
 await shot('context-meter-narrow',760,560,null,false)
 await click('#context-meter');await until(()=>has('.context-memory-settings'),'context settings')
 assert.equal(await js(node('.cm-window-details')+'.open'),false)
 assert.ok(await contains('.cm-usage-primary','≈50%'));assert.ok(await contains('.cm-usage-primary','60K'))
 assert.ok(await contains('.cm-usage-card','模型总窗口 256K'));assert.ok(!(await js(node('.cm-usage-card')+'.innerText')).includes('250,000'))
 await click('.cm-window-details summary');assert.equal(await js(node('.cm-window-details')+'.open'),true)
 assert.ok(await contains('.cm-provider-usage','50,000'));assert.ok(await contains('.cm-window-details','250,000'))
 assert.ok(await contains('#context-threshold','42,000'))
 // The real settings control sends scoped, revision-bound actions, without
 // attempting a model call or silently persisting a typed value.
 assert.equal(await field('#context-working-input'),'auto')
 assert.equal(await js(node('#context-working-input option[value="256000"]')+'.disabled'),true,'hard upper bound')
 let windowCalls=calls.length
 await option('#context-working-input','128000');assert.equal(calls.length,windowCalls)
 await click('#context-working-apply');await until(()=>state.context.manualInput===128000,'manual model working window')
 assert.ok(await contains('.cm-usage-card','128K'));assert.ok(await contains('.cm-usage-card','手动设置'))
 await option('#context-working-input','custom');await fill('#context-working-custom','249999')
 await until(()=>js(node('#context-working-apply')+'.disabled'),'reject invalid custom limit')
 await fill('#context-working-custom','144321');await until(()=>js('!'+node('#context-working-apply')+'.disabled'),'valid custom limit')
 rejectWindow=true;await click('#context-working-apply');await until(()=>contains('.context-panel [role="alert"]','合成窗口保存失败'),'save failure')
 assert.equal(state.context.manualInput,128000);assert.equal(await field('#context-working-custom'),'144321')
 touchContext();update();await until(()=>js(node('#context-working-apply')+'.disabled'),'stale window draft')
 assert.ok(await contains('.cm-window-editor','上下文已更新'))
 await click('.cm-window-cancel');assert.equal(await field('#context-working-input'),'128000')
 state.tasks=[{id:'b',runId:'fixture-other-run',title:'其他合成任务',status:'running'}];update()
 await until(()=>js(node('#context-working-input')+'.disabled'),'other job blocks setting')
 state.tasks=[];update();await until(()=>js('!'+node('#context-working-input')+'.disabled'),'idle allows setting')
 await option('#context-working-input','auto');await click('#context-working-apply');await until(()=>state.context.manualInput===null,'restore auto')
 assert.equal(state.context.input,120000)
 await click('.cm-window-details summary')
 await shot('context-known-1240',1240,790,'.context-panel')
 assert.equal(await js(node('#context-auto-compact')+'.checked'),true);await click('#context-auto-compact');await until(()=>!state.context.autoCompact,'explicit opt-out')
 let count=calls.length;await click('#context-auto-compact');await until(()=>has('#context-auto-confirm'),'explicit re-enable after opt-out')
 assert.equal(calls.length,count);await click('#context-auto-confirm');await until(()=>state.context.autoCompact,'enable auto')
 Object.assign(state.context,{effectiveAuto:false,hold:true,compaction:{outcome:'failed',reason:'auto',model,startedAt:now,finishedAt:now,error:'合成失败'}});touchContext();update()
 await until(()=>has('#context-auto-resume'),'hold and resume')
 count=calls.length;await click('#context-auto-resume');assert.equal(calls.length,count);await click('#context-auto-confirm');await until(()=>state.context.effectiveAuto&&!state.context.hold,'explicit resume')
 assert.equal(calls.at(-1).value.resume,true)
 assert.equal(await has('#context-compact'),false)
 assert.equal(await has('#context-focus'),false)
 await click('#context-auto-compact');await until(()=>!state.context.autoCompact,'opt out for stale check')
 await click('#context-auto-compact');await until(()=>has('#context-auto-confirm'),'open auto confirmation')
 count=calls.length;touchContext();update();await until(()=>js(node('#context-auto-confirm')+'.disabled'),'stale confirmation')
 assert.equal(calls.length,count);await click('.cm-confirm button:first-child')
 // The new default is a working-window estimate, never a vendor claim.
 Object.assign(state.context,{knownWindow:false,source:'local',workingSource:'default',limit:260096,input:256000,output:4096,used:9000,usageSource:'provider',providerInput:9000,providerOutput:600,advertisedContext:null,advertisedInput:null,advertisedOutput:null,recommendedInput:null,capacityCheckedAt:null,maximumWorkingInput:2097152,observedInput:null,observedAt:null,manualInput:null});touchContext();update()
 await until(()=>contains('.cm-usage-card','估计工作窗口'),'default estimated window')
 assert.ok(await has('.cm-usage-bar'));assert.ok(await contains('.cm-usage-primary','上次模型输入'));assert.ok(await contains('.cm-usage-primary','9K'));assert.ok(await contains('.cm-usage-primary','256K（估）'));assert.ok(await contains('.cm-usage-primary','≈4%'));assert.ok(await contains('.cm-usage-card','模型真实容量未知'))
 assert.match(await js(node('#context-meter')+'.getAttribute("aria-label")'),/估计工作窗口.*模型真实容量未知/)
 assert.ok(!(await contains('#context-meter','（估）')));assert.ok(await contains('#context-meter','≈4%'));assert.ok(await contains('#context-meter','9K/256K'))
 await click('.cm-window-details summary')
 await option('#context-working-input','512000');await click('#context-working-apply');await until(()=>state.context.manualInput===512000,'unknown manual 512K')
 await until(()=>contains('.cm-usage-card','512K（估）'),'effective 512K display')
 await option('#context-working-input','auto');await click('#context-working-apply');await until(()=>state.context.manualInput===null,'unknown restore 256K')
 assert.equal(state.context.input,256000)
 Object.assign(state.context,{workingSource:'adaptive',input:131072,maximumWorkingInput:131072,observedInput:131072,observedExact:true,observedAt:now,used:100000,usageSource:'sdk-estimate'});touchContext();update()
 await until(()=>contains('.cm-usage-card','网关明确拒绝后下调'),'adaptive window')
 assert.ok(await contains('.cm-usage-primary','≈131.07K（估）'));assert.equal(await js(node('#context-working-input option[value="256000"]')+'.disabled'),true)
 await option('#context-working-input','custom');await fill('#context-working-custom','131073')
 await until(()=>js(node('#context-working-apply')+'.disabled'),'learned limit cannot be bypassed')
 await click('.cm-window-cancel')
 await shot('context-adaptive-editor-760',760,560,'.cm-window-editor')
 await click('.cm-window-details summary')
 await shot('context-unknown-760',760,560,'.context-panel')
 assert.equal(await js(node('#project-memory-enabled')+'.checked'),false)
 await click('#memory-add');await fill('#memory-title','本项目测试约定');await fill('#memory-content','由用户手动编写的脱敏项目记忆。');await option('#memory-kind','decision');await option('#memory-source','turn-1')
 await shot('memory-editor-760',760,560,'#memory-editor')
 rejectMemory=true;await click('#memory-save');await until(()=>contains('#memory-editor','合成保存失败'),'error preserves editor')
 assert.equal(await field('#memory-content'),'由用户手动编写的脱敏项目记忆。');assert.equal(memory.entries.length,0)
 await click('#memory-save');await until(()=>memory.entries.length===1,'memory saved')
 assert.equal(memory.enabled,false);assert.deepEqual(memory.entries[0].source,{type:'session',sessionId:'a',turnId:'t1'})
 memory.storageFault=true;memory.enabled=false;update();await until(()=>contains('#project-memory-panel','保存失败，项目记忆已暂停'),'memory storage fault')
 await click('#project-memory-enabled');await until(()=>memory.enabled&&!memory.storageFault,'explicit memory opt-in and storage recovery');assert.ok(await contains('#memory-enable-note','发送'))
 memory.suggestions=[{kind:'todo',title:'更新测试记录',content:'更新测试记录',source:{type:'session',sessionId:'a',turnId:'t1'}}];update()
 await click('.memory-suggestions button');await until(()=>has('#memory-editor'),'candidate editor')
 assert.equal(await field('#memory-content'),'更新测试记录');assert.equal(await field('#memory-source'),'turn-1')
 await click('#memory-editor header button');assert.equal(memory.entries.length,1)
 await click('[data-memory-id="new-note"] summary');await until(()=>contains('.memory-entry-content','由用户手动编写'),'review memory')
 await shot('memory-list-1240',1240,790,'#project-memory-panel')
 await click('[data-memory-edit="new-note"]');await fill('#memory-title','未保存的更新');memory.revision++;update()
 await until(()=>contains('#memory-editor','记忆已更新'),'stale memory guard');assert.equal(await field('#memory-title'),'未保存的更新');assert.equal(await js(node('#memory-save')+'.disabled'),true)
 await click('#memory-editor header button')
 // Invalid opaque historical source is displayed as unavailable, not re-labelled manual.
 Object.assign(memory.entries[0],{source:{type:'session'},sourceValid:false});memory.revision++;update()
 await click('[data-memory-edit="new-note"]');await until(()=>contains('#memory-editor','原来源已不可用'),'invalid historical source')
 assert.equal(await js(node('#memory-save')+'.disabled'),true)
 await option('#memory-source','manual');await fill('#memory-title','明确改为手动来源');await click('#memory-save');await until(()=>memory.entries[0].source.type==='manual','explicit correction')
 count=calls.length;await click('[data-memory-remove="new-note"]');await until(()=>has('#memory-remove-confirm'),'delete confirmation');assert.equal(calls.length,count)
 await click('#memory-remove-confirm');await until(()=>memory.entries.length===0,'delete memory')
 await click('#settings-back');await until(async()=>!(await has('dialog.preferences')),'close settings')
 if(!await has('[data-session-select="b"]'))await click('.sidebar-toggle')
 await click('[data-session-select="b"]');await until(()=>state.active==='b','rootless session')
 await click('#context-meter');await until(()=>contains('#project-memory-panel','没有可用'),'rootless unavailable');assert.equal(await has('#memory-add'),false);assert.equal(await has('#project-memory-enabled'),false)
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.ok(!calls.some(c=>c.type==='send'))
 console.log('CONTEXT MEMORY RENDERER OK: production UI at 1240/760x560 150% DPI, actual/estimated/unknown budgets, explicit auto/hold resume/auto-only controls and stale guards, source-bound memory create/edit/enable/remove, failed-save draft, invalid source correction, trusted refs only, rootless isolation, no network/models.')
 app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
