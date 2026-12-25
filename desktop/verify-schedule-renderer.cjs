// Isolated production renderer + synthetic scheduler state. No real timers,
// model requests, installed profile, external sites or task execution.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_SCHEDULE_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-schedule-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated schedule fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const state={logged:true,revision:0,account:'合成账号',active:'a',sessions:[{id:'a',title:'合成会话',model:'fixture-gpt',messages:[],messageCount:0},{id:'b',title:'后端研发',model:'fixture-claude',projectId:'p',root:'D:\\Synthetic',messages:[],messageCount:0}],projects:[{id:'p',name:'合成项目'}],models:['fixture-gpt','fixture-claude'],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',scheduleZone:'Asia/Shanghai',schedules:[],interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
const now=Date.now(),later=now+3600000
state.schedules.push({id:'paused',revision:1,name:'合成计划：每日上午检查',prompt:'仅在合成夹具内检查状态。',sessionId:'a',projectId:null,model:'fixture-gpt',kind:'daily',hour:9,minute:0,timeZone:'Asia/Shanghai',maxRuns:5,runCount:1,enabled:false,status:'paused',pausedReason:'missed',nextRunAt:null,targetValid:true,canRun:true,history:[{runId:'earlier',scheduledAt:now-7200000,startedAt:now-7200000,finishedAt:now-7100000,outcome:'succeeded',reason:'succeeded',manual:false}]})
let win,network=0,rejectSave=false;const errors=[],calls=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,value,owner)=>{
  if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value})
  const row=state.schedules.find(s=>s.id===value?.id)
  if(type==='scheduleSave'){
    if(rejectSave){rejectSave=false;return {error:'合成保存失败，请重试。'}}
    const p=value,session=state.sessions.find(s=>s.id===p.sessionId);assert.equal(session.model,p.model)
    const existing=!!row
    if(existing){assert.equal(row.revision,p.revision);assert.equal(row.enabled,p.enabled)}
    const next={...p,id:row?.id||'new',projectId:session.projectId||null,revision:(row?.revision||0)+1,runCount:row?.runCount||0,history:row?.history||[],targetValid:true,canRun:true,status:p.enabled?'scheduled':'disabled',nextRunAt:p.enabled?later:null,pausedReason:p.enabled?null:'disabled'}
    if(existing)Object.assign(row,next);else state.schedules.push(next)
  }else if(type==='scheduleEnable'){assert.ok(row);assert.equal(value.revision,row.revision);Object.assign(row,{enabled:value.enabled,status:value.enabled?'scheduled':'disabled',nextRunAt:value.enabled?later:null,revision:row.revision+1,pausedReason:value.enabled?null:'disabled'})}
  else if(type==='scheduleRun'){assert.equal(value.revision,row.revision);row.history.push({runId:'active-synthetic',manual:true,scheduledAt:now,startedAt:now,finishedAt:null,outcome:'running',reason:'manual'});Object.assign(row,{status:'running',runCount:row.runCount+1,revision:row.revision+1,canRun:false});state.tasks.push({id:row.sessionId,title:row.name,runId:'active-synthetic',model:row.model,startedAt:now,status:'运行中'})}
  else if(type==='scheduleCancel'){assert.equal(value.runId,'active-synthetic');Object.assign(row.history.at(-1),{outcome:'stopped',reason:'stopped',finishedAt:now+1000});Object.assign(row,{status:'paused',enabled:false,nextRunAt:null,pausedReason:'stopped',revision:row.revision+1,canRun:true});state.tasks=[]}
  else if(type==='scheduleRemove'){assert.equal(value.revision,row.revision);state.schedules.splice(state.schedules.indexOf(row),1)}
  else if(type==='select'){state.active=value}
  else throw Error('Unexpected synthetic operation '+type)
  update();return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),contains=(s,x)=>js(node(s)+'?.innerText.includes('+JSON.stringify(x)+')')
const until=async(fn,name)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const e='+node(s)+';if(e.disabled)throw Error("disabled");e.click()})()');await wait(30)}
const option=(s,v)=>js('(()=>{const e='+node(s)+';e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()')
const fill=(s,v)=>js('(()=>{const e='+node(s)+';Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const field=s=>js(node(s)+'.value')
const attr=(a,id='new')=>'[data-schedule-'+a+'="'+id+'"]'
const row=()=>state.schedules.find(s=>s.id==='new')
async function shot(name,w,h,selector){
  win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize '+w+'x'+h)
  await js('window.dispatchEvent(new Event("resize"))')
  if(selector)await js(node(selector)+'.scrollIntoView({block:"nearest"})')
  const layout=await js('(()=>{const p=document.querySelector(".tasks-dialog"),n=document.querySelector(".schedule-scroll"),r=p.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight,scroll:n.scrollWidth,client:n.clientWidth}})()')
  assert.ok(layout.left>=-1&&layout.right<=layout.w+1&&layout.top>=-1&&layout.bottom<=layout.h+1&&layout.scroll<=layout.client+2,'layout overflow '+name+' '+JSON.stringify(layout))
  assert.ok(await js('devicePixelRatio>=1.45'))
  let img
  for(let attempt=0;attempt<4;attempt++){
    try{win.webContents.invalidate();await wait(200);await win.webContents.capturePage();await wait(250);img=await win.webContents.capturePage();if(!img.isEmpty())break}catch(e){if(attempt===3)throw e}
  }
  assert.ok(img&&!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
  fs.writeFileSync(path.join(out,'ui-preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron')
  contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'ui-preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>has('#scheduled-tasks'),'sidebar schedule link')
  await click('#scheduled-tasks');await until(()=>has('#schedule-add'),'schedule panel')
  assert.ok(await contains(attr('id','paused'),'错过执行时间'))
  assert.ok(await contains('.task-foot','错过不补跑'))
  assert.ok(await js('(()=>{const e=document.querySelector(".side-top-destinations"),r=e.getBoundingClientRect();return [...e.querySelectorAll(".task-links button")].every(b=>b.getBoundingClientRect().right<=r.right+1)})()'),'all sidebar task shortcuts fit')
  state.scheduleStorageFault=true;update();await until(()=>contains('.schedule-panel','保存失败'),'storage pause warning');assert.ok(await js(node(attr('run','paused'))+'.disabled'))
  state.scheduleStorageFault=false;Object.assign(state.schedules[0],{enabled:true,nextRunAt:now-100,status:'scheduled',pausedReason:null});update()
  await until(()=>contains(attr('id','paused'),'等待运行'),'due waiting state')
  Object.assign(state.schedules[0],{enabled:false,nextRunAt:null,status:'paused',pausedReason:'missed'});update()
  await click(attr('id','paused')+' .schedule-history summary');await until(()=>contains('.schedule-history','已完成'),'history')
  await shot('schedule-list-1240',1240,790,'.schedule-list')
  await click('#schedule-add');await fill('#schedule-name','每日进度检查');await fill('#schedule-prompt','合成项目状态检查，不执行真实操作。');await option('#schedule-session','b')
  await until(()=>js('document.querySelector("#schedule-model").readOnly&&document.querySelector("#schedule-model").value==="fixture-claude"'),'pinned model')
  assert.equal(await js('document.querySelector("#schedule-enabled").checked'),false)
  await option('#schedule-kind','daily');await option('#schedule-hour','9');await option('#schedule-minute','30');await fill('#schedule-max-runs','3')
  await shot('schedule-editor-760x560',760,560,'#schedule-name')
  await js(node('#schedule-save')+'.scrollIntoView({block:"nearest"})')
  assert.ok(await js('(()=>{const r=document.querySelector("#schedule-save").getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.top>=0&&r.bottom<=innerHeight+1&&document.querySelector("#schedule-save").contains(e)})()'),'save reachable in compact dialog')
  await click('#task-tab-active');await click('#task-tab-scheduled');assert.equal(await field('#schedule-name'),'每日进度检查')
  await click('#schedule-enabled');assert.ok(await contains('#schedule-save','创建并启用'))
  rejectSave=true;await click('#schedule-save');await until(()=>contains('#schedule-editor','合成保存失败'),'failed save preserved')
  assert.equal(await field('#schedule-prompt'),'合成项目状态检查，不执行真实操作。');assert.equal(state.schedules.length,1)
  await click('#schedule-save');await until(()=>!!row(),'created schedule')
  assert.deepEqual({kind:row().kind,hour:row().hour,minute:row().minute,zone:row().timeZone,model:row().model,enabled:row().enabled,maxRuns:row().maxRuns},{kind:'daily',hour:9,minute:30,zone:'Asia/Shanghai',model:'fixture-claude',enabled:true,maxRuns:3})
  await click(attr('toggle'));await until(()=>!row().enabled,'disable')
  let count=calls.length;await click(attr('toggle'));await until(()=>has('#schedule-enable-confirm'),'enable confirmation');assert.equal(calls.length,count)
  await click('#schedule-enable-confirm');await until(()=>row().enabled,'enable')
  await click(attr('edit'));await fill('#schedule-name','编辑中的新名称');row().revision++;update()
  await until(()=>contains('#schedule-editor','计划已更新'),'stale editor guard');assert.equal(await field('#schedule-name'),'编辑中的新名称');assert.equal(await js('document.querySelector("#schedule-save").disabled'),true)
  await click('.schedule-editor-head button');await click(attr('edit'));await fill('#schedule-name','更新后的计划');await click('#schedule-save');await until(()=>row().name==='更新后的计划','edited')
  assert.equal(row().enabled,true)
  count=calls.length;await click(attr('run'));await until(()=>has('#schedule-run-confirm'),'run confirmation');assert.equal(calls.length,count)
  assert.ok(await contains('.schedule-confirm','计入运行次数'));await shot('schedule-run-confirm-760x560',760,560,'.schedule-confirm')
  await click('#schedule-run-confirm');await until(()=>row().status==='running','synthetic running')
  await click(attr('cancel'));await until(()=>has('#schedule-cancel-confirm'),'cancel confirmation')
  await click('#schedule-cancel-confirm');await until(()=>row().status==='paused','explicit stop')
  await click(attr('id')+' .schedule-history summary');await until(()=>contains(attr('id'),'已停止'),'run outcome visible')
  await shot('schedule-stopped-1240',1240,790,attr('id'))
  count=calls.length;await click(attr('remove'));await until(()=>has('#schedule-remove-confirm'),'delete confirmation');assert.equal(calls.length,count)
  await click('.schedule-confirm button:first-child');assert.ok(row())
  await click(attr('remove'));await click('#schedule-remove-confirm');await until(()=>!row(),'delete')
  assert.equal(state.sessions.length,2)
  await click(attr('view','paused'));await until(async()=>!(await has('dialog.tasks-dialog')),'visit target session')
  assert.equal(state.active,'a');assert.equal(network,0);assert.deepEqual(errors,[])
  assert.ok(!calls.some(c=>c.type==='send'))
  console.log('SCHEDULE RENDERER OK: real UI, 760x560/1240 at 150% DPI, pinned target/model and daily zone, enable explicit, failed-save and stale draft, tabs retain editor, create/edit/disable/enable/run/stop/delete/history, session visit, no model/network.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
