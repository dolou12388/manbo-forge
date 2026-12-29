// Runs inside the isolated real Electron test window; never reads user data.
const {nativeTheme}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async function({answer,state,snap,win,until,has,js,click,key,wait,out}){
 const pane='[data-run="active"]',group=pane+' .operation-group',mode='.operation-mode select',sel=q=>JSON.stringify(q)
 let stamp=800
 async function paint(){answer.elapsed=++stamp;win.webContents.send('state',snap());await until(()=>js('document.querySelector('+sel(pane+' .author')+').textContent.includes("用时 '+stamp+' 秒")'),'transcript update')}
 const text=q=>js('document.querySelector('+sel(q)+')?.textContent || ""')
 async function setMode(value){await js('(()=>{const x=document.querySelector('+sel(mode)+');x.value='+JSON.stringify(value)+';x.dispatchEvent(new Event("change",{bubbles:true}))})()');await until(()=>js('document.querySelector('+sel(mode)+').value==='+JSON.stringify(value)),'mode '+value)}
 state.busy='a';state.tasks=[{id:'a',runId:'active',title:'synthetic',startedAt:Date.now()}];Object.assign(answer,{runState:'running',text:'',tools:[],transportPhase:'waiting'});delete answer.error;delete answer.thinking;delete answer.summarySpans
 await paint();assert.match(await text(pane+' .working'),/等待模型响应/);assert.equal(await has(group),false)
 answer.transportPhase='retry';answer.retryAttempt=2;answer.timeoutRetries=2;await paint();assert.match(await text(group+' .operation-count'),/超时重试 2\/5/)
 Object.assign(answer,{thinking:'检查输入。结果已交叉核对。',summarySpans:[{at:0,start:0,end:5}],transportPhase:'summary'})
 await paint();assert.equal(await text(group+' .operation-count'),'思考中')
 await setMode('thinking');await until(()=>has(group+' .public-step[open] p'),'visible public summary');assert.equal(await text(group+' .public-step p'),'检查输入。')
 answer.tools=[{name:'read_file',phase:'completed',status:'已完成',callId:1,label:'src/one.ts',output:'first file',durationMs:41},{name:'read_file',phase:'completed',status:'已完成',callId:2,label:'src/two.ts',output:'second file',durationMs:33},{name:'edit_file',phase:'awaiting_approval',status:'待审批',callId:3,label:'src/three.ts'}]
 answer.summarySpans.push({at:2,start:5,end:answer.thinking.length})
 await paint();assert.equal(await text(group+' .operation-count'),'待审批')
 const flow=await js('Array.from(document.querySelector('+sel(group+' .operation-list')+').children).map(e=>e.className)')
 assert.deepEqual(flow,['public-step','tool-bundle','public-step','tool-event'])
 await click(group+' .public-step summary');await paint();assert.equal(await has(group+' .public-step:first-child[open]'),false)
 Object.assign(answer.tools[2],{phase:'not_executed',status:'未执行 · 已拒绝',output:'用户拒绝文件修改。'});answer.tools.push({name:'run_terminal',callId:4,phase:'unknown',status:'结果未知',label:'fixture stale',output:'执行结果未写回，请检查工作区。'})
 answer.text='两个文件已读取。修改没有执行。';answer.runState='failed';answer.error='ManboAPI HTTP 429；未自动重试。';state.busy=null;state.tasks=[]
 await paint();await setMode('normal')
 if(await js('document.querySelector('+sel(group+' .operation-toggle')+').getAttribute("aria-expanded")==="true"'))await click(group+' .operation-toggle')
 assert.equal(await js('document.querySelectorAll('+sel(group+' .operation-alerts button')+').length'),2)
 assert.equal(await text(pane+' .message-text'),answer.text);assert.match(await text(pane+' .turn-fault'),/HTTP 429/);assert.doesNotMatch(await text(pane+' .turn-fault'),/已自动重试/)
 await click(group+' .operation-alerts button:last-child')
 await until(()=>has(group+' .operation-list details[open] pre'),'critical drilldown');assert.match(await text(group+' .operation-list details[open] pre'),/工作区/)
 await setMode('verbose');assert.equal(await has(group+' .tool-bundle'),false)
 assert.equal(await js('document.querySelectorAll('+sel(group+' .operation-list .tool-event')+').length'),4)
 assert.match(await text(group+' .event-time'),/41 ms/);assert.match(await text(group+' .retry-history'),/2 次重试/)
 // Focus the real OS-native display menu and change with the keyboard.
 await js('document.querySelector('+sel(mode)+').focus()');await until(()=>js('document.activeElement===document.querySelector('+sel(mode)+')'),'focused native menu');await key('Home',36);await key('ArrowUp',38);await key('ArrowUp',38);await until(()=>js('document.querySelector('+sel(mode)+').value==="normal"'),'keyboard select')
 // A restored screen without provenance has no copyable/displayed hidden text.
 answer.thinking='SYNTHETIC_LEGACY_PRIVATE';delete answer.summarySpans;answer.legacyNote=true;answer.runState='interrupted';answer.error='用户已停止';await paint();await setMode('thinking')
 assert.doesNotMatch(await text(pane),/SYNTHETIC_LEGACY_PRIVATE/);assert.match(await text(pane+' .turn-fault'),/已中断/);assert.ok(await has(group+' .legacy-note'))
 answer.runState='succeeded';delete answer.error;delete answer.legacyNote;delete answer.thinking
 answer.tools=answer.tools.slice(0,2);answer.text='两个文件已读取，报告已更新。';await paint()
 await setMode('verbose');const isolated={...state.sessions[0],id:'b',title:'另一个会话',messages:[{role:'user',turnId:'other',text:'另一个测试'},{role:'assistant',turnId:'other',runState:'succeeded',text:'ISOLATED_B_FINAL',tools:[]}]}
 state.sessions.push(isolated);state.active='b';win.webContents.send('state',snap());await until(()=>has('[data-run="other"]'),'different conversation')
 assert.equal(await js('document.querySelector('+sel(mode)+').value'),'normal');assert.equal(await has(pane),false)
 state.active='a';state.sessions.pop();win.webContents.send('state',snap());await until(()=>has(pane),'original conversation');assert.equal(await js('document.querySelector('+sel(mode)+').value'),'verbose')
 Object.assign(answer,{thinking:'先核对项目入口。两个入口文件已经核对。',summarySpans:[{at:0,start:0,end:8},{at:2,start:8,end:19}],runState:'failed',error:'ManboAPI HTTP 429；未自动重试。',text:'两个入口文件已经核对。文档变更未执行。'})
 answer.summarySpans[1].end=answer.thinking.length
 answer.tools.push({name:'edit_file',phase:'not_executed',status:'未执行 · 已拒绝',callId:3,label:'docs/guide.md',output:'此项变更未获批准。'})
 await paint()
 const proofs=[]
 for(const width of [760,1240])for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;win.setContentSize(width,800);await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1.5,mobile:false});await wait(100)
   await setMode(theme==='dark'?'verbose':'thinking')
   await js('document.querySelector(".rail-scrim")?.click()');await wait(80)
   await js('(()=>{document.activeElement?.blur();const el=document.querySelector(".feed");el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event("scroll"))})()');await wait(100)
   assert.ok(await js('(()=>{const e=document.querySelector('+sel(group+' .operation-toggle')+'),r=e.getBoundingClientRect(),el=document.elementFromPoint(r.x+12,r.y+r.height/2);return e.contains(el)})()'),'actual transcript visible at capture')
   const geom=await js('(()=>{const g=document.querySelector('+sel(group)+'),h=document.querySelector(".header-tools"),m=document.querySelector('+sel(mode)+'),f=document.querySelector(".feed");const v=e=>{const r=e.getBoundingClientRect();return [r.left,r.right,r.width]};return {viewport:innerWidth,dpr:devicePixelRatio,dark:matchMedia("(prefers-color-scheme:dark)").matches,bodyWidth:document.body.scrollWidth,feedWidth:f.clientWidth,feedScrollWidth:f.scrollWidth,mode:v(m),header:v(h),group:v(g)}})()')
   assert.equal(geom.dpr,1.5);assert.equal(geom.dark,theme==='dark');assert.ok(geom.mode[2]>20&&geom.mode[0]>=0&&geom.mode[1]<=geom.viewport+1,JSON.stringify(geom))
   assert.ok(geom.bodyWidth<=geom.viewport+1,JSON.stringify(geom));assert.ok(geom.feedScrollWidth<=geom.feedWidth+1)
   const painted=await new Promise((resolve,reject)=>{
     const wc=win.webContents,t=setTimeout(()=>{wc.removeListener('paint',done);reject(Error('Offscreen frame not painted'))},5000)
     function done(_event,_rect,img){clearTimeout(t);resolve(img.toPNG())}
     wc.once('paint',done);wc.invalidate()
   })
   fs.writeFileSync(path.join(out,'transcript-'+width+'-'+theme+'.png'),painted)
   proofs.push({width,theme,...geom})
 }
 return {realRoute:'Desktop conversation → 对话视图',approval:true,unknown:true,publicSummaryOrder:true,denied:true,partial:true,retry:true,historical:true,sessionIsolation:true,keyboard:true,modes:['normal','thinking','verbose'],captures:proofs}
}
