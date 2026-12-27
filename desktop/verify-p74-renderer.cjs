// Real production renderer + preload; only the IPC state is synthetic, no provider or workspace.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.MANBO_P74_UI_DIR
if(!out||!/^manbo-background-ui-[a-f0-9]{32}$/i.test(path.basename(out))||
  fs.realpathSync.native(path.dirname(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase())throw Error('Expected fresh isolated fixture')
app.setPath('userData',path.join(out,'profile'))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const started=Date.now()-12000,turn='synthetic-turn',model='fixture-chat'
const sessions=['a','b'].map(id=>({id,title:id==='a'?'绘制产品草图':'界面反馈',model,projectId:'p',messages:id==='a'?[{role:'user',turnId:turn,text:'生成产品草图。'},{role:'assistant',turnId:turn,text:'已收到。',model}]:[],messageCount:id==='a'?2:0}))
const state={logged:true,revision:0,account:'fixture',active:'a',sessions,projects:[{id:'p',name:'示例项目'}],models:[model],agentProfiles:[],permission:{mode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}},backgroundTasks:[],backgroundSuggestions:[]}
const spec={sessionId:'a',originTurnId:turn,toolCallId:41,label:'生成产品草图',startedAt:started}
const task={...spec,id:'bg-one',phase:'running',source:'model',unread:false}
const actions=[],errors=[];let win,network=0
const snap=()=>structuredClone({...state,revision:++state.revision}),push=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,value,owner)=>{
  if(type==='state')return {state:snap()}
  assert.equal(owner,state.active);actions.push({type,value,owner})
  if(type==='backgroundSuggestion'){
    const index=state.backgroundSuggestions.findIndex(x=>x.id===value.id&&x.sessionId===owner);assert.notEqual(index,-1)
    const [picked]=state.backgroundSuggestions.splice(index,1)
    if(value.accept)state.backgroundTasks.push(picked.kind==='terminal'?{...picked,id:'bg-shell',phase:'running',source:'system_suggestion'}:{...task,source:'system_suggestion'})
  }else if(type==='stopBackgroundTask'){
    const row=state.backgroundTasks.find(x=>x.id===value.id&&x.sessionId===owner);assert.ok(row)
    row.phase='cancelled';row.finishedAt=Date.now()
    for(const r of state.terminalTaskReceipts||[])if(r.sessionId===owner&&(r.taskId??r.id)===row.id)Object.assign(r,{phase:row.phase,finishedAt:row.finishedAt})
  }else if(type==='retryBackgroundSummary'){
    const row=state.backgroundTasks.find(x=>x.id===value.id&&x.sessionId===owner);assert.ok(row&&row.phase==='completed'&&row.eventState==='failed');row.eventState='pending'
    // Simulate delay to assert rapid repeated click cannot reschedule.
    await new Promise(resolve=>setTimeout(resolve,150))
  }else if(type==='send'){
    assert.equal(typeof value,'string');assert.ok(state.backgroundQueueEligible&&!state.backgroundUserWaiting);state.backgroundUserWaiting=true;push()
    // Let the renderer receive state updates whilst this explicit send waits.
    await new Promise(resolve=>setTimeout(resolve,250))
  }else if(type==='approve'){
    assert.equal(value.allow,false);assert.equal(value.id,'approval');state.approval=null;state.awaiting=false;state.busy=null;state.tasks=[]
  }else if(type==='dismissStudioNotice'){
    assert.ok(state.studioNotices.some(n=>n.id===value.id));state.studioNotices=state.studioNotices.filter(n=>n.id!==value.id)
  }else if(type==='select'){
    state.active=value;for(const t of state.backgroundTasks)if(t.sessionId===value)t.unread=false
  }else throw Error('Unexpected action: '+type)
  push();return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
const el=s=>'document.querySelector('+JSON.stringify(s)+')',has=s=>js('!!'+el(s)),click=s=>js(el(s)+'.click()')
const fill=value=>js('(()=>{const e=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const enter=()=>js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
async function until(fn,label){for(let i=0;i<90;i++){if(await fn())return;await wait(40)}throw Error('Timed out: '+label)}
async function shot(name,width,target='[data-bg-stop]'){
  win.setContentSize(width,720);await until(()=>js('innerWidth==='+width),'viewport')
  await wait(120)
  if(width<820&&await has('.rail-scrim')){await click('#close-sidebar');await until(async()=>!await has('.rail-scrim'),'unobscured narrow composition')}
  await wait(120)
  assert.equal(await js('(()=>{const b='+el(target)+',r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()'),true,'target is visible and reachable: '+target)
  assert.equal(await js('document.documentElement.scrollWidth<=innerWidth+1'),true,'horizontal overflow')
  assert.ok(await js('devicePixelRatio>=1.45'))
  win.webContents.invalidate();await win.webContents.capturePage();await wait(250)
  const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_,cb)=>{network++;cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:720,useContentSize:true,webPreferences:{preload:path.join(out,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'))
  await until(()=>has('#send'),'composer')
  assert.equal(await has('[data-bg-shelf],[data-bg-accept],[data-bg-stop]'),false)
  let i=0;const suggest=()=>{state.backgroundSuggestions=[{...spec,id:'choice'+(++i)}];push()}
  suggest();await until(()=>has('[data-bg-keep="choice1"]'),'system suggestion')
  assert.equal(actions.length,0,'ignoring should make no call')
  await click('[data-bg-keep]');await until(async()=>!await has('[data-bg-keep]'),'keep foreground')
  assert.equal(state.backgroundTasks.length,0)
  suggest();await until(()=>has('[data-bg-accept="choice2"]'),'next host suggestion')
  await click('[data-bg-accept]');await until(()=>has('[data-run="synthetic-turn"] [data-bg-stop]'),'original reply receipt')
  assert.deepEqual(actions.map(x=>x.type),['backgroundSuggestion','backgroundSuggestion'])
  assert.equal(actions[1].value.accept,true)
  assert.equal(await has('[data-bg-accept]'),false)
  await click('[data-bg-shelf]');await until(()=>has('[data-bg-jump]'),'expand shelf')
  await click('[data-bg-jump]');await until(()=>js('document.activeElement.matches(".bg-reveal")'),'keyboard origin focus')
  await click('.bg-reveal');await until(()=>has('.bg-detail'),'origin details')
  assert.equal(await js(el('.bg-detail')+'.innerText.includes("已接受系统后台建议")'),true)
  assert.equal(await js(el('#send')+'.getAttribute("aria-label")'),'发送消息','background alone must not lock chat')
  await shot('background-1240',1240);await shot('background-760',760)
  await click('#task-manager');await until(()=>has('dialog[open] [data-bg-manager]'),'same task manager')
  assert.ok(await has('dialog[open] [data-bg-manager-stop="bg-one"]'))
  await click('[data-bg-visit]');await until(async()=>!await has('dialog.tasks-dialog'),'visit origin')
  state.busy='a';state.tasks=[{id:'a',runId:'other-reply',title:'另一条回复',startedAt:started}];push()
  await until(()=>js(el('#send')+'.getAttribute("aria-label")==="停止当前回复"'),'foreground stop')
  await fill('明确发送的后续消息');await wait(50)
  assert.equal(await has('[data-bg-queue-send]'),false,'host must permit queue')
  state.backgroundQueueEligible=true;push()
  await until(()=>has('[data-bg-queue-send]'),'eligible plain text')
  await fill('/github example');await wait(60)
  assert.equal(await has('[data-bg-queue-send]'),false,'no commands in queue')
  await fill('这是明确发送的后续消息');await until(()=>has('[data-bg-queue-send]'),'explicit send')
  await shot('queue-760',760)
  assert.ok(await js('(()=>{for(const s of ["[data-bg-queue-send]","#send"]){const b=document.querySelector(s),r=b.getBoundingClientRect();if(!b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return false}return true})()'),'both explicit send and stop reachable')
  await enter();await until(()=>has('.bg-user-waiting'),'host waiting record')
  await fill('新草稿保留');await enter();await wait(300)
  assert.equal(await js(el('textarea')+'.value'),'新草稿保留','editing during wait never loses new draft')
  assert.equal(actions.filter(a=>a.type==='send').length,1,'no second queued send')
  assert.equal(actions.find(a=>a.type==='send').value,'这是明确发送的后续消息')
  assert.equal(await has('[data-bg-queue-send]'),false)
  state.backgroundQueueEligible=false;state.backgroundUserWaiting=false;push()
  await click('[data-bg-stop]');await until(()=>has('[data-bg-phase="cancelled"]'),'background cancelled')
  assert.equal(actions.at(-1).type,'stopBackgroundTask');assert.equal(state.busy,'a')
  assert.equal(await has('[data-bg-shelf]'),false);state.busy=null;state.tasks=[]
  state.backgroundTasks=[{...task,phase:'completed',eventState:'delivered',finishedAt:Date.now(),unread:true}]
  state.active='b';push();win.setContentSize(1240,720)
  await until(()=>js(el('.breadcrumb')+'.innerText.includes("界面反馈")'),'inactive session')
  if(!await has('.side'))await click('.sidebar-toggle')
  await until(()=>has('[data-session-select="a"] .bg-unread'),'unread origin')
  assert.equal(await has('[data-bg-task],[data-bg-shelf]'),false)
  await click('[data-session-select="a"]');await until(()=>has('[data-bg-phase="completed"]'),'origin result')
  assert.equal(await has('.bg-unread'),false)
  state.backgroundTasks[0].eventState='unknown';push()
  await click('.bg-reveal');await until(()=>has('.bg-detail'),'completed card details')
  await until(()=>js(el('.bg-detail')+'.innerText.includes("总结待确认")'),'unknown summary')
  assert.equal(await has('[data-bg-summary-retry]'),false,'never retry unknown summary')
  state.backgroundTasks[0].eventState='failed';push()
  await until(()=>has('[data-bg-summary-retry="bg-one"]'),'failed summary may retry')
  await js(el('[data-bg-summary-retry]')+'.click();'+el('[data-bg-summary-retry]')+'?.click()')
  await until(async()=>!await has('[data-bg-summary-retry]'),'retry queued')
  assert.equal(actions.filter(x=>x.type==='retryBackgroundSummary').length,1)
  assert.deepEqual(actions.at(-1).value,{id:'bg-one'})
  assert.equal(state.backgroundTasks[0].phase,'completed','retry only summary does not restart image')
  const origin=state.sessions[0].messages[1];origin.text='还在生成图片。';origin.tools=[{name:'manbo_image',callId:41,status:'执行中',phase:'executing'}]
  state.backgroundTasks=[{...task,phase:'unknown',finishedAt:started+97000,eventState:undefined}]
  state.studioTaskReceipts=[{...state.backgroundTasks[0],detail:'模拟上游等待超时，无法确认最终结果。',submitted:true},{...task,sessionId:'b',id:'foreign',phase:'unknown',detail:'other session',submitted:true}];push()
  await until(()=>has('[data-bg-phase="unknown"] .bg-detail'),'persisted unknown details automatically visible')
  assert.equal(await js('document.querySelectorAll("[data-bg-task]").length'),1,'deduplicated detached receipt, foreign receipt hidden')
  assert.equal(await js(el('.bg-detail')+'.innerText.includes("模拟上游等待超时")'),true)
  assert.equal(await js(el('.bg-detail')+'.innerText.includes("可能已计费")'),true)
  assert.equal(await js(el('[data-bg-task] time')+'.innerText'),'1:37')
  assert.equal(await js('!!(document.querySelector(".message-text").compareDocumentPosition(document.querySelector("[data-bg-task]"))&Node.DOCUMENT_POSITION_FOLLOWING)'),true,'authoritative terminal status follows stale model text')
  assert.equal(await has('[data-bg-stop],[data-bg-summary-retry],.operation-preview'),false)
  await shot('unknown-760',760,'.bg-detail')
  state.backgroundTasks=[];state.studioTaskReceipts=[{...task,source:null,phase:'running',submitted:true}];push()
  await until(()=>has('[data-bg-path="foreground"][data-bg-phase="running"]'),'foreground receipt')
  assert.equal(await has('[data-bg-stop],[data-bg-summary-retry],[data-bg-shelf]'),false)
  for(const phase of ['failed','cancelled']){
    state.studioTaskReceipts[0]={...state.studioTaskReceipts[0],phase,submitted:false,finishedAt:Date.now(),detail:'模拟明确的未提交结果'};push()
    await until(()=>has('[data-bg-phase="'+phase+'"] .bg-detail'),'front '+phase+' automatically visible')
    assert.equal(await js(el('.bg-detail')+'.innerText.includes("未提交请求")'),true)
    assert.equal(await has('[data-bg-stop],[data-bg-summary-retry]'),false)
  }
  state.studioTaskReceipts[0].phase='completed';state.studioTaskReceipts[0].eventState='failed';push()
  await until(()=>has('[data-bg-phase="completed"] button.bg-reveal'),'completed foreground')
  if(!await has('.bg-detail'))await click('.bg-reveal')
  assert.equal(await has('[data-bg-summary-retry]'),false,'no foreground summary retry')
  state.studioTaskReceipts=[]
  state.approval={id:'approval',kind:'image_studio',sessionId:'a',runId:'origin',title:'生成图片',detail:'执行方式：后台\n模型：synthetic-image · 1 张\n示例草图',risk:'按模型计费；停止不能退费。',permissionMode:'default',cwd:'api.manbo.cloud'}
  state.awaiting=true;state.busy='a';state.tasks=[{id:'a',runId:'origin',title:'图片',approvalId:'approval',startedAt:started}];push()
  await until(()=>has('#deny'),'image approval')
  const modal=await js(el('article[role="dialog"]')+'.innerText')
  for(const label of ['批准生成图片？','示例项目','绘制产品草图','后台','synthetic-image','按模型计费'])assert.ok(modal.includes(label),label)
  for(const label of ['批准执行命令','60 秒','接受建议'])assert.ok(!modal.includes(label),label)
  await click('#deny');await until(async()=>!await has('#deny'),'deny')
  const notice=(id,phase,text)=>({id,phase,text,sessionId:'b',originTurnId:'foreign-turn'})
  state.taskNotifications=false;state.studioNotices=[notice('done','completed','图像已保存。'),notice('unknown','unknown','图像结果待确认。'),notice('running','running','不应显示')];push()
  await wait(80);assert.equal(await has('[data-studio-notice]'),false,'notification opt out')
  await js(el('textarea')+'.focus()');state.taskNotifications=true;push()
  await until(()=>has('[data-studio-notice="done"]'),'terminal image notice')
  assert.equal(await js('document.activeElement.tagName'), 'TEXTAREA','notice must not steal focus')
  assert.equal(state.active,'a','notice does not auto select other session')
  assert.equal(await has('[data-studio-notice="running"]'),false,'not progress')
  assert.ok(await js(el('[data-studio-notice="unknown"]').concat('.innerText.includes("图像结果待确认。")')))
  await click('[data-studio-notice="unknown"] button');await until(async()=>!await has('[data-studio-notice="unknown"]'),'dismiss only chosen terminal notice')
  assert.deepEqual(actions.at(-1).value,{id:'unknown'});assert.ok(await has('[data-studio-notice="done"]'))
  state.studioNotices=[];push();await until(async()=>!await has('[data-studio-notice]'),'host expiry')
  await require('./verify-p743-renderer-suite.cjs')({state,actions,push,has,click,js,el,until,wait,turn,shot,started})
  assert.equal(network,0);assert.deepEqual(errors,[])
  console.log('P74 UI OK: real renderer/preload, ignore/keep/accept, independent stop, shelf/manager, unread isolation, original reply, scoped approval, explicit failed-only summary retry, host-gated single queued plain message, draft preservation, deduplicated authoritative foreground/background receipts and forced terminal details, opt-in terminal notices without focus stealing, 760/1240 at 150%')
  app.exit(0)
})().catch(e=>{console.error(e.stack);if(errors.length)console.error(errors);app.exit(1)})
