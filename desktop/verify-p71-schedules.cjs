// P71: real Electron/renderer/preload + native OpenCode SDK, only fake keys,
// synthetic workspaces, deterministic tick injection and intercepted HTTP.
// Phase 1 intentionally exits the isolated process with an unapproved live claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {shell,dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app,schedulerTick,scheduleFixtureNotices,startScheduleTimer,stopScheduleTimer})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.match(path.resolve(store),/^D:[\\/]/i,'test profile and data must stay on D:')
  assert.equal(typeof schedulerTick,'function')
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p71-schedules','p71-schedules-reopen','p71-schedules-clock'].includes(phase))
  const key='offline-fixture-key',otherKey='offline-fixture-key-B',account='mba_'+('71'.repeat(26))
  const mainModel='fixture-schedule-p71',altModel='fixture-schedule-p71-alt'
  const issued={access_token:account,refresh_token:'72'.repeat(26),expires_in:1800,user_id:71,username:'fixture-71'}
  const root=path.join(path.dirname(store),path.basename(store)+'-workspace'),rootB=root+'-B'
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
  const report={phase,checks:[],network:'all HTTP intercepted; SDK native worker fixture'}
  const external=[],titleRequests=[]
  let chosenRoot=root,virtualNow=Date.now()+120000
  shell.openExternal=async url=>{external.push(url);assert.equal(url,'https://manbo.cloud/api/agent/authorize')}
  dialog.showOpenDialog=async(_win,opts)=>{assert.ok(opts.properties.includes('openDirectory'));return {filePaths:[chosenRoot]}}
  dialog.showMessageBox=async(_win,opts)=>{assert.ok(typeof opts.message==='string');return {response:0}}
  // The dev-only main hook captures fixed notification title/body instead of
  // presenting toasts to the owner's real desktop.
  assert.ok(Array.isArray(scheduleFixtureNotices),'dev-only notification capture')
  global.fetch=async(url,opt)=>{
    const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(opt.redirect,'error')
    const auth=opt.headers.Authorization
    if(u.pathname==='/v1/models'){
      assert.ok(['Bearer '+key,'Bearer '+otherKey,'Bearer '+account].includes(auth));return Response.json({success:true,data:[mainModel,altModel].map(id=>({id,input_modalities:['text','image']}))})
    }
    if(u.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(u.pathname==='/api/agent/exchange')return Response.json(issued)
    if(u.pathname==='/api/agent/revoke')return Response.json({revoked:true})
    if(u.pathname==='/v1/chat/completions'){
      const body=JSON.parse(opt.body)
      assert.equal(body.stream,false,'only titles can use main fetch')
      const text=JSON.stringify(body)
      assert.ok(!/P71_SCHEDULE_|P71_UNSENT_ATTACHMENT_PRIVATE|P71_[AB]_DRAFT_NEVER_SENT/.test(text),'scheduled content never sent as title')
      titleRequests.push('ordinary foreground title')
      return Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"Synthetic foreground check"}'}}]})
    }
    throw Error('Unexpected fixture main endpoint')
  }
  win.webContents.setBackgroundThrottling(false)
  const js=async code=>{try{return await win.webContents.executeJavaScript(code)}catch(e){throw Error('P71 renderer action failed: '+(code.length>220?'(fixture payload omitted)':code.slice(0,160)),{cause:e})}}
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),session=id=>db.sessions.find(s=>s.id===id),answer=id=>session(id)?.messages?.at(-1),active=()=>session(db.active)
  const schedule=id=>state().schedules.find(s=>s.id===id),task=id=>state().tasks.find(t=>t.id===id)
  const pass=name=>{report.checks.push(name);console.log('P71 PASS '+name)}
  const writeReport=()=>fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
  const apply=async(type,payload)=>{await action(type,payload);update()}
  const clickSelector=s=>'document.querySelector('+JSON.stringify(s)+')'
  const exists=s=>js('!!'+clickSelector(s))
  async function until(check,label,limit=75000){
    const end=Date.now()+limit
    while(Date.now()<end){if(await check())return;await wait(80)}
    throw Error('P71 timeout: '+label+'; task states='+JSON.stringify(state().tasks.map(t=>({id:t.id,approval:!!t.approvalId})))+'; schedules='+JSON.stringify(state().schedules.map(s=>({name:s.name,status:s.status,pausedReason:s.pausedReason,count:s.runCount}))))
  }
  async function click(sel){await until(()=>js('!!'+clickSelector(sel)+'&&!'+clickSelector(sel)+'.disabled'),'click '+sel);await js(clickSelector(sel)+'.click()');await wait(80)}
  async function fill(sel,value){
    await until(()=>exists(sel),'field '+sel)
    await js('(()=>{const e='+clickSelector(sel)+',proto=e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:e.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(e,'+JSON.stringify(String(value))+');e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true}));if(e.tagName==="INPUT")e.dispatchEvent(new Event("change",{bubbles:true}))})()')
  }
  const selected=()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession')
  const desk=()=>js('document.querySelector(".composer textarea")?.value')
  async function select(id){if(db.active!==id)await apply('select',id);await until(async()=>await selected()===id,'active composer '+id)}
  async function closeTasks(){
    if(await exists('dialog.tasks-dialog[open]')){await click('[aria-label="关闭任务管理器"]');await until(async()=>!(await exists('dialog.tasks-dialog[open]')),'task center closed')}
  }
  async function openTasks(tab='scheduled'){
    if(!(await exists('dialog.tasks-dialog[open]'))){
      if(tab==='scheduled'&&await exists('#scheduled-tasks'))await click('#scheduled-tasks')
      else if(tab==='pending'&&await exists('#approval-center'))await click('#approval-center')
      else if(await exists('#task-manager'))await click('#task-manager')
      else throw Error('Task Center entry unavailable')
    }
    await until(()=>exists('dialog.tasks-dialog[open]'),'task center open')
    if(await exists('#task-tab-'+tab))await click('#task-tab-'+tab)
    else if(tab==='scheduled')await until(()=>exists('#schedule-add'),'scheduled tab active')
  }
  async function snap(name){
    await js('new Promise(r=>{setTimeout(r,500);requestAnimationFrame(()=>requestAnimationFrame(r))})')
    win.webContents.invalidate();await wait(250);await win.webContents.capturePage();await wait(180)
    const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),img.toPNG())
  }
  const at=(offset=120000)=>{virtualNow=Math.max(virtualNow+offset,Date.now()+offset);return virtualNow}
  const localDate=ms=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16)
  const payload=(name,prompt,sessionId,kind='once',more={})=>({name,prompt,sessionId,model:session(sessionId).model,kind,...(kind==='once'?{startAt:at()}:kind==='interval'?{intervalMinutes:15}:{hour:17,minute:45,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}),maxRuns:kind==='once'?1:3,enabled:true,...more})
  async function create(name,prompt,sessionId,kind='once',more={}){
    await apply('scheduleSave',payload(name,prompt,sessionId,kind,more))
    const rec=state().schedules.find(s=>s.name===name);assert.ok(rec?.id,'saved schedule '+name);return rec.id
  }
  async function createUI(name,prompt,id){
    await openTasks('scheduled');await click('#schedule-add');await until(()=>exists('#schedule-editor'),'create editor')
    await fill('#schedule-name',name);await fill('#schedule-prompt',prompt);await fill('#schedule-session',id)
    await fill('#schedule-kind','once');await fill('#schedule-start',localDate(at(180000)))
    await until(()=>exists('#schedule-enabled'),'explicit enable control')
    if(!(await js('document.querySelector("#schedule-enabled").checked')))await click('#schedule-enabled')
    await click('#schedule-save')
    await until(()=>state().schedules.some(s=>s.name===name),'UI saved schedule')
    const rec=state().schedules.find(s=>s.name===name)
    assert.equal(rec.sessionId,id);assert.equal(rec.model,session(id).model);assert.equal(rec.kind,'once');assert.equal(rec.enabled,true)
    await snap('scheduled-created');await closeTasks();return rec.id
  }
  const attr=(kind,id)=>'[data-schedule-'+kind+'="'+id+'"]'
  async function scheduleView(id){await openTasks('scheduled');await until(()=>exists('[data-schedule-id="'+id+'"]'),'schedule card')}
  async function confirmRun(id){
    await scheduleView(id);const before=schedule(id).runCount
    await click(attr('run',id));await until(()=>exists('#schedule-run-confirm'),'explicit Run now confirmation')
    assert.equal(schedule(id).runCount,before,'no dispatch before explicit confirmation')
    await snap('run-now-confirm');await click('#schedule-run-confirm')
  }
  async function tick(ms,opts={gap:false}){await schedulerTick(ms,opts);update()}
  async function result(id,outcome){
    await until(()=>schedule(id)?.history?.at(-1)?.outcome===outcome,'history '+outcome)
    const rec=schedule(id),last=rec.history.at(-1)
    assert.ok(last.runId&&Number.isFinite(last.startedAt)&&Number.isFinite(last.finishedAt),'durable terminal receipt')
    return last
  }
  async function pending(id,sessionId){
    await until(()=>!!task(sessionId)?.approvalId&&schedule(id)?.history?.at(-1)?.outcome==='running','schedule claim and approval pending')
    assert.equal(schedule(id).history.at(-1).runId,task(sessionId).runId,'same job and claim identifier');assert.equal(task(sessionId).scheduleId,id)
  }
  async function review(target,button){
    // Use the existing global approval center rather than injecting permission
    // directly into the runtime; it restores the correct target session.
    await closeTasks()
    if(db.active!==target){await openTasks('pending');await click('[data-task-view="'+target+'"]')}
    await until(()=>db.active===target&&!!state().approval,'approval scoped to target');assert.equal(state().approval.scheduled,true,'scheduled approval explicitly flagged')
    await click(button)
  }
  async function sendText(text){await fill('.composer textarea',text);await click('#send')}
  async function importImage(id){
    const {syntheticPair}=await import(require('node:url').pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
    const bytes=syntheticPair()[0].toString('base64')
    const res=await js('window.manbo.images.import('+JSON.stringify(id)+',{mime:"image/png",bytes:Uint8Array.from(atob('+JSON.stringify(bytes)+'),c=>c.charCodeAt(0))})');assert.ok(!res?.error,res?.error)
  }
  async function importDocument(id){
    const bytes=Buffer.from('P71_UNSENT_ATTACHMENT_PRIVATE\n').toString('base64')
    const res=await js('window.manbo.documents.import('+JSON.stringify(id)+',{name:"private-unsent-fixture.txt",bytes:Uint8Array.from(atob('+JSON.stringify(bytes)+'),c=>c.charCodeAt(0))})')
    assert.ok(!res?.error,res?.error)
  }
  function draft(id){return {images:(session(id).imageDraft||[]).map(x=>x.id),documents:(session(id).documentDraft||[]).map(x=>x.id)}}
  const noOutput=()=>assert.ok(!fs.existsSync(path.join(root,'cancelled-no-write.txt'))&&!fs.existsSync(path.join(root,'crashed-no-write.txt')),'no cancelled/crashed write')
  function privateReceipts(){
    const rows=scheduleFixtureNotices
    const safe=JSON.stringify(rows)
    assert.ok(!/P71_PROMPT_PRIVATE|P71_UNSENT_ATTACHMENT_PRIVATE|P71_[AB]_DRAFT_NEVER_SENT|offline-fixture-key/.test(safe),'notification and event summaries omit raw prompt/attachments/keys')
    if(phase!=="p71-schedules-reopen")assert.ok(rows.length>0,"scheduled outcomes generated a sanitized local notification");report.notifications={captured:rows.length,intercepted:true}
    const cipher=fs.readFileSync(path.join(store,'sessions.dat'))
    assert.ok(!cipher.includes(Buffer.from('P71_PROMPT_PRIVATE'))&&!cipher.includes(Buffer.from(key)),'encrypted schedule store')
  }

  if(phase==='p71-schedules-clock'){
    assert.equal(typeof startScheduleTimer,'function');assert.equal(typeof stopScheduleTimer,'function')
    assert.equal(db.key,'')
    fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,'view.txt'),'P71_A_INITIAL\n')
    await apply('login',key);await apply('folder');await apply('model',mainModel)
    const id=db.active,clockStart=Date.now()
    const clockId=await create('真实时钟定时','P71_SCHEDULE_OK P71_PROMPT_PRIVATE',id,'once',{startAt:Date.now()+3000})
    const due=schedule(clockId).nextRunAt;assert.ok(due>=clockStart+2000)
    assert.equal(schedule(clockId).runCount,0)
    // No synthetic schedulerTick in this phase. The production 2s timer
    // observes actual wall-clock due time and dispatches a real SDK worker.
    startScheduleTimer()
    try{
      const receipt=await result(clockId,'succeeded')
      assert.equal(receipt.manual,false);assert.equal(receipt.scheduledAt,due)
      assert.ok(receipt.startedAt>=due&&receipt.startedAt<=Date.now()+1000,'real wall-clock admission timestamps')
      assert.equal(answer(id).text,'P71_SCHEDULE_READ_OK')
      await wait(2400)
      assert.equal(schedule(clockId).runCount,1);assert.equal(schedule(clockId).history.length,1)
      assert.equal(schedule(clockId).status,'completed');assert.equal(state().tasks.length,0)
      report.realClock={due,startedAt:receipt.startedAt,completedAt:receipt.finishedAt}
    }finally{stopScheduleTimer()}
    pass('actual production interval and real wall clock dispatch native SDK exactly once, no synthetic tick injection')

    // Exercise a resume event during the *second* durable admission write.
    // The occurrence claim has already been flushed; start() has appended
    // the pending user/assistant turn, but no model request is authorized yet.
    // Use a separate synthetic target so its interrupted recovery record
    // cannot invalidate the healthy target used by the disk-fault checks.
    await apply('projectNew',session(id).projectId);const resumeTarget=db.active
    assert.notEqual(resumeTarget,id);await apply('model',mainModel);await select(id)
    const nativeBefore=structuredClone(session(resumeTarget).native??null)
    const messageCountBefore=session(resumeTarget).messages.length
    const rootEntries=fs.readdirSync(root).sort(),viewBefore=fs.readFileSync(path.join(root,'view.txt'))
    const titleCountBefore=titleRequests.length
    const resumeId=await create('Synthetic resume during admission','P71_SCHEDULE_MUST_NOT_RUN P71_PROMPT_PRIVATE',resumeTarget,'once',{startAt:Date.now()+3000})
    const resumeTmp=path.resolve(store,'sessions.dat.tmp')
    assert.equal(path.dirname(resumeTmp),path.resolve(store));assert.equal(fs.realpathSync.native(store),path.resolve(store))
    assert.ok(!fs.existsSync(resumeTmp))
    const originalWrite=fs.writeFileSync
    let injected=0,secondWriteRun
    fs.writeFileSync=function(file,...args){
      const output=Reflect.apply(originalWrite,this,[file,...args])
      if(!injected&&typeof file==='string'&&path.resolve(file)===resumeTmp){
        const receipt=schedule(resumeId)?.history?.at(-1),latest=answer(resumeTarget)
        if(receipt?.outcome==='running'&&latest?.role==='assistant'&&latest.scheduledTaskId===resumeId&&latest.runState==='running'){
          assert.equal(latest.turnId,receipt.runId);assert.equal(args[1]?.flush,true,'second admission write must request durable flush')
          injected++;secondWriteRun=receipt.runId
          // Electron emitter only: no actual OS suspend/resume or clock change.
          assert.equal(require('electron').powerMonitor.emit('resume'),true,'production resume listener installed')
        }
      }
      return output
    }
    try{
      startScheduleTimer()
      const interrupted=await result(resumeId,'interrupted')
      await until(()=>state().tasks.length===0,'resumed admitted task fully retired')
      assert.equal(injected,1,'resume injected exactly once during second durability barrier')
      assert.equal(interrupted.runId,secondWriteRun)
      assert.match(interrupted.reason,/^(missed|clock-gap)$/,'late admission interruption retained')
      assert.equal(schedule(resumeId).runCount,1);assert.equal(schedule(resumeId).history.length,1)
      assert.equal(schedule(resumeId).enabled,false)
      assert.equal(session(resumeTarget).messages.length,messageCountBefore+2)
      assert.equal(answer(resumeTarget).runState,'interrupted')
      assert.deepEqual(session(resumeTarget).native??null,nativeBefore,'resume before provider send cannot export a new SDK checkpoint')
      assert.deepEqual(fs.readdirSync(root).sort(),rootEntries)
      assert.ok(fs.readFileSync(path.join(root,'view.txt')).equals(viewBefore),'no workspace effect on resumed admission')
      assert.equal(titleRequests.length,titleCountBefore);assert.equal(db.active,id)
      // Keep the real timer alive for another tick: neither a replay nor a
      // late native response may change the terminal receipt.
      await wait(2400)
      assert.equal(schedule(resumeId).runCount,1);assert.deepEqual(schedule(resumeId).history,[interrupted])
      assert.equal(state().tasks.length,0);assert.equal(state().scheduleStorageFault,false)
      report.secondAdmissionResume={injected,runId:secondWriteRun,reason:interrupted.reason,outcome:interrupted.outcome,nativeCheckpointUnchanged:true}
    }finally{fs.writeFileSync=originalWrite;stopScheduleTimer()}
    pass('real scheduler interrupted after resume injected during second durable admission write; no native snapshot, provider request, workspace side effect or replay')

    const blocked=await create('磁盘故障阻断任务','P71_SCHEDULE_MUST_NOT_RUN P71_PROMPT_PRIVATE',id,'once',{enabled:false,startAt:Date.now()+180000})
    const futureId=await create('磁盘恢复后新任务','P71_SCHEDULE_MANUAL_OK P71_PROMPT_PRIVATE',id,'once',{enabled:true,startAt:Date.now()+180000})
    const frozen=fs.readFileSync(path.join(store,'sessions.dat')),before=session(id).messages.length
    const tmp=path.resolve(store,'sessions.dat.tmp')
    assert.equal(path.dirname(tmp),path.resolve(store));assert.equal(fs.realpathSync.native(store),path.resolve(store));assert.ok(!fs.existsSync(tmp))
    fs.mkdirSync(tmp) // intentionally prevent only this synthetic atomic save
    try{
      assert.ok(fs.lstatSync(tmp).isDirectory()&&!fs.lstatSync(tmp).isSymbolicLink()&&fs.realpathSync.native(tmp)===tmp)
      await assert.rejects(action('scheduleRun',{id:blocked,revision:schedule(blocked).revision}),/保存|暂停/)
      assert.equal(state().scheduleStorageFault,true)
      const failed=schedule(blocked)
      assert.equal(failed.runCount,1);assert.equal(failed.history.length,1)
      assert.equal(failed.history[0].outcome,'interrupted');assert.equal(failed.history[0].reason,'save-failed')
      assert.equal(failed.enabled,false);assert.equal(schedule(futureId).enabled,false)
      assert.equal(session(id).messages.length,before);assert.equal(state().tasks.length,0)
      assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P71_A_INITIAL\n')
      assert.ok(fs.readFileSync(path.join(store,'sessions.dat')).equals(frozen),'failed atomic write left old encrypted store untouched')
    }finally{
      // Only the verified empty directory created above, inside the isolated profile.
      const st=fs.lstatSync(tmp);assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&fs.realpathSync.native(tmp)===tmp)
      assert.deepEqual(fs.readdirSync(tmp),[]);fs.rmdirSync(tmp)
    }
    assert.equal(state().scheduleStorageFault,true,'removing disk obstacle does not implicitly authorize another dispatch')
    await assert.rejects(action('scheduleRun',{id:futureId,revision:schedule(futureId).revision}),/保存|暂停/)
    assert.equal(schedule(futureId).runCount,0);assert.equal(session(id).messages.length,before)
    const ready=schedule(futureId)
    await apply('scheduleSave',{id:futureId,revision:ready.revision,name:ready.name,prompt:ready.prompt,sessionId:id,model:mainModel,kind:'once',startAt:Date.now()+180000,maxRuns:1,enabled:false})
    assert.equal(state().scheduleStorageFault,false);assert.equal(schedule(futureId).enabled,false)
    await apply('scheduleEnable',{id:futureId,revision:schedule(futureId).revision,enabled:true})
    assert.equal(schedule(futureId).enabled,true)
    await confirmRun(futureId);const completed=await result(futureId,'succeeded');assert.equal(completed.manual,true)
    assert.equal(answer(id).text,'P71_SCHEDULE_MANUAL_OK')
    assert.equal(schedule(blocked).history[0].reason,'save-failed');assert.equal(schedule(blocked).runCount,1)
    await assert.rejects(action('scheduleRun',{id:blocked,revision:schedule(blocked).revision}),'failed consumed occurrence never replays')
    await closeTasks();privateReceipts()
    pass('actual encrypted claim-write failure blocks model/job/files, freezes scheduling; removing obstacle alone insufficient, explicit save and enable restore only new authorized run')
    writeReport();console.log('P71 SCHEDULE CLOCK AND DISK ACCEPTANCE OK');app.quit();return
  }
  if(phase==='p71-schedules-reopen'){
    const rec=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.equal(db.active,rec.b);assert.equal(db.profile,rec.profile)
    assert.equal(session(rec.a).model,mainModel);assert.equal(session(rec.b).model,altModel)
    assert.deepEqual(draft(rec.a),rec.aDraft);assert.deepEqual(draft(rec.b),rec.bDraft)
    const claimed=schedule(rec.crash)
    assert.equal(claimed.runCount,1);assert.equal(claimed.history.length,1)
    assert.equal(claimed.history[0].runId,rec.runId);assert.equal(claimed.history[0].outcome,'interrupted')
    assert.equal(claimed.enabled,false);assert.equal(claimed.pausedReason,'interrupted');assert.equal(claimed.history[0].reason,'restart')
    assert.equal(state().tasks.length,0);noOutput()
    const before=JSON.stringify(claimed.history)
    await tick(rec.virtualNow+300000);await wait(300)
    assert.equal(state().tasks.length,0);assert.equal(JSON.stringify(schedule(rec.crash).history),before)
    await assert.rejects(action('scheduleRun',{id:rec.crash,revision:schedule(rec.crash).revision}),'consumed once budget cannot be rerun without new schedule')
    await scheduleView(rec.crash)
    const card='[data-schedule-id="'+rec.crash+'"]'
    await until(()=>exists(card+' details.schedule-history'),'history remains visible')
    await click(card+' details.schedule-history summary');await snap('restart-history');await closeTasks()
    noOutput();privateReceipts();pass('crash claim recovered as interrupted and paused; no automatic replay/write, session/model/profile and explicit draft references survived cold restart')
    writeReport();console.log('P71 SCHEDULE REOPEN ACCEPTANCE OK');app.quit();return
  }

  assert.equal(db.key,'','fresh synthetic profile')
  fs.mkdirSync(root,{recursive:true});fs.mkdirSync(rootB,{recursive:true});fs.writeFileSync(path.join(root,'view.txt'),'P71_A_INITIAL\n');fs.writeFileSync(path.join(rootB,'view.txt'),'P71_B_INITIAL\n')
  await apply('login',key);await apply('folder');await apply('model',mainModel);const a=db.active,profile=db.profile,projectA=active().projectId
  await apply('renameProject',{id:projectA,name:'合成定时任务项目 A'})
  await apply('autoSessionTitles',true);await apply('globalPermission','full');await apply('permission','full')
  assert.equal(state().permission.mode,'full','test explicitly grants ordinary A full permission')
  await fill('.composer textarea','P71_A_DRAFT_NEVER_SENT');await importDocument(a);await importImage(a)
  const aDraft=draft(a);assert.equal(aDraft.documents.length,1);assert.equal(aDraft.images.length,1)
  const readId=await createUI('合成定时读取','P71_SCHEDULE_OK P71_PROMPT_PRIVATE read only synthetic A',a)
  const read=schedule(readId);assert.equal(read.projectId,projectA)
  assert.equal(read.model,mainModel);assert.equal(read.runCount,0);assert.equal(read.history.length,0)
  // Create a different project and model: A scheduling never changes foreground B.
  await apply('newChat');chosenRoot=rootB;await apply('folder');await apply('model',altModel);await apply('permission','default')
  const b=db.active;assert.notEqual(b,a);assert.notEqual(active().projectId,projectA);assert.equal(state().permission.mode,'default')
  await sendText('P71_FOREGROUND_HOLD')
  await until(()=>task(b)?.approvalId&&!!state().approval,'B foreground approval held')
  await fill('.composer textarea','P71_B_DRAFT_NEVER_SENT');await importDocument(b)
  const bDraft=draft(b);assert.equal(bDraft.documents.length,1)
  const readAt=read.nextRunAt??read.startAt
  await tick(readAt)
  await until(()=>schedule(readId).history.length===1,'A claim admitted while B busy')
  const claim=schedule(readId).history[0]
  assert.ok(claim.runId);assert.equal(claim.manual,false)
  assert.equal(db.active,b);assert.equal(state().permission.mode,'default');assert.equal(active().model,altModel)
  assert.ok(task(b)?.approvalId,'foreground B approval remains pending')
  await tick(readAt+1) // repeated tick cannot create another claim
  const doneRead=await result(readId,'succeeded')
  assert.equal(doneRead.runId,claim.runId);assert.equal(schedule(readId).runCount,1);assert.equal(schedule(readId).history.length,1)
  assert.equal(answer(a).text,'P71_SCHEDULE_READ_OK');assert.equal(answer(a).runState,'succeeded');assert.ok(session(a).native?.data?.info?.id)
  assert.deepEqual(draft(a),aDraft);assert.deepEqual(draft(b),bDraft)
  assert.equal(await desk(),'P71_B_DRAFT_NEVER_SENT')
  await click('#deny');await until(()=>!task(b),'ordinary B denied and ends')
  assert.equal(answer(b).text,'P71_FOREGROUND_DENIED_OK');assert.equal(fs.readFileSync(path.join(rootB,'view.txt'),'utf8'),'P71_B_INITIAL\n')
  assert.ok(session(b).native?.data?.info?.id);assert.notEqual(session(a).native.data.info.id,session(b).native.data.info.id)
  const titleCount=titleRequests.length
  // Clear B's intentionally unsent reference before a normal text-only turn.
  assert.ok(!(await js('window.manbo.documents.draft('+JSON.stringify(b)+',[])'))?.error)
  await sendText('P71_FOREGROUND_POST');await until(()=>!task(b)&&answer(b)?.text==='P71_FOREGROUND_POST_OK','B own native history after A background run')
  await fill('.composer textarea','P71_B_DRAFT_NEVER_SENT');await importDocument(b)
  assert.ok(titleRequests.length>=titleCount);privateReceipts()
  pass('actual native SDK A scheduled read while B foreground approval pending; distinct native ids/model/project; duplicate tick no replay; both drafts preserved, no background selection change')

  // Explicit A full remains configured, but every scheduled write and terminal
  // operation follows existing approval center, never the ordinary Full bypass.
  const titlesBefore=titleRequests.length
  const writeId=await create('定时写入审批','P71_SCHEDULE_WRITE P71_PROMPT_PRIVATE',a)
  const write=schedule(writeId);await tick(write.nextRunAt??write.startAt)
  await pending(writeId,a)
  assert.equal(db.active,b);assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P71_A_INITIAL\n')
  await openTasks('pending');await snap('scheduled-approval-center');await closeTasks()
  await review(a,'#allow');await result(writeId,'succeeded')
  assert.equal(answer(a).text,'P71_SCHEDULE_WRITE_OK');assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P71_A_CHANGED\n')
  await select(b)
  const denyId=await create('定时拒绝写入','P71_SCHEDULE_DENY P71_PROMPT_PRIVATE',a)
  const deny=schedule(denyId);await tick(deny.nextRunAt??deny.startAt);await pending(denyId,a)
  await review(a,'#deny');const deniedReceipt=await result(denyId,'failed');assert.equal(deniedReceipt.reason,'approval-denied')
  assert.equal(answer(a).text,'P71_SCHEDULE_DENY_OK');assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P71_A_CHANGED\n')
  await select(b)
  const terminalId=await create('定时终端查询','P71_SCHEDULE_TERMINAL P71_PROMPT_PRIVATE',a)
  const terminal=schedule(terminalId);await tick(terminal.nextRunAt??terminal.startAt);await pending(terminalId,a)
  await review(a,'#allow');await result(terminalId,'succeeded');assert.equal(answer(a).text,'P71_SCHEDULE_TERMINAL_OK')
  assert.equal(titleRequests.length,titlesBefore,'scheduled turns never invoke title helper even when enabled')
  assert.deepEqual(draft(a),aDraft);privateReceipts()
  pass('global and explicit Full cannot bypass scheduled edit or safe terminal approval; denial leaves file unchanged; scheduled turn skips title/attachments/collaboration/MCP/interaction tools')

  // Run now uses the explicit UI confirmation; HTTP rejection is a failed
  // receipt, not an implicit retry or a consumed hidden fallback.
  await select(b)
  // A failed/cancelled session may require explicit recovery. Keep those
  // separate from A's healthy ongoing schedule target rather than bypassing
  // the production recovery gate in the test.
  async function freshAProjectSession(){
    await apply('projectNew',projectA);const id=db.active;assert.notEqual(id,a)
    await apply('model',mainModel);await select(b);return id
  }
  const failedSession=await freshAProjectSession()
  const failId=await create('手动运行失败','P71_SCHEDULE_FAIL P71_PROMPT_PRIVATE',failedSession,'once',{enabled:false})
  await confirmRun(failId);const failed=await result(failId,'failed')
  assert.equal(failed.manual,true);assert.equal(schedule(failId).history.length,1);assert.match(String(answer(failedSession)?.error||answer(failedSession)?.text||''),/429|不自动|未自动|已阻止.*重试/,'HTTP 429 or no-retry outcome retained')
  assert.equal(schedule(failId).runCount,1);await closeTasks()
  assert.ok(session(failedSession).recovery?.length,'failed schedule has recovery safety gate')
  await assert.rejects(action('scheduleSave',payload('拒绝未恢复会话','P71_SCHEDULE_MUST_NOT_RUN',failedSession)),'cannot silently schedule unresolved failure')
  const heldSession=await freshAProjectSession()
  const holdId=await create('手动运行后取消','P71_SCHEDULE_HOLD P71_PROMPT_PRIVATE',heldSession,'once',{enabled:false})
  await confirmRun(holdId);await pending(holdId,heldSession);await scheduleView(holdId)
  await click(attr('cancel',holdId));await until(()=>exists('#schedule-cancel-confirm'),'explicit cancel confirmation')
  await click('#schedule-cancel-confirm');await result(holdId,'stopped');noOutput();await closeTasks()
  assert.equal(schedule(holdId).runCount,1);assert.equal(schedule(holdId).history.length,1)
  pass('Run now confirmed only on explicit user action; gateway refusal failed once, cancel existing claimed run stopped and never wrote')

  // Editing and enabling are distinct actions. Direct malformed/stale
  // admission attempts must fail without launching anything.
  const editId=await create('可编辑间隔任务','P71_SCHEDULE_MUST_NOT_RUN',a,'interval',{enabled:false,maxRuns:3})
  const editRec=schedule(editId);assert.equal(editRec.enabled,false)
  await scheduleView(editId);await click(attr('edit',editId));await until(()=>exists('#schedule-editor'),'edit editor')
  await fill('#schedule-name','修改后仍未启用');await click('#schedule-save')
  await until(()=>schedule(editId)?.name==='修改后仍未启用','edited name saved')
  assert.equal(schedule(editId).enabled,false);assert.equal(schedule(editId).runCount,0)
  const stale=editRec.revision
  await assert.rejects(action('scheduleEnable',{id:editId,revision:stale,enabled:true}),'stale enable revision rejected')
  await click(attr('toggle',editId))
  if(await exists('#schedule-enable-confirm'))await click('#schedule-enable-confirm')
  await until(()=>schedule(editId).enabled,'explicit enable')
  await click(attr('toggle',editId));await until(()=>!schedule(editId).enabled,'explicit disable')
  await click(attr('remove',editId));await until(()=>exists('#schedule-remove-confirm'),'explicit remove confirmation')
  assert.ok(schedule(editId));await click('#schedule-remove-confirm');await until(()=>!schedule(editId),'removed')
  await closeTasks()
  await assert.rejects(action('scheduleSave',{...payload('拒绝错模型','P71_SCHEDULE_MUST_NOT_RUN',a),model:altModel}),'creation cannot substitute unauthorized target model')
  pass('UI create/edit preserves disabled status; stale revision rejected; explicit enable/disable/remove; invalid target model rejected')

  // Recurrences use real dispatcher admissions and the selected model, not
  // just calendar unit tests. Inject ticks at exact occurrences without waiting
  // hours/days; budget is finite and the same occurrence never fires twice.
  const repeatId=await create('有限周期运行','P71_SCHEDULE_MANUAL_OK P71_PROMPT_PRIVATE',a,'interval',{intervalMinutes:60,maxRuns:2})
  let repeat=schedule(repeatId);const firstAt=repeat.nextRunAt
  virtualNow=Math.max(virtualNow,firstAt);await tick(firstAt);const firstReceipt=await result(repeatId,'succeeded')
  repeat=schedule(repeatId);assert.equal(repeat.runCount,1);assert.equal(repeat.enabled,true);assert.equal(repeat.nextRunAt,firstAt+3600000)
  await tick(firstAt+1);assert.equal(schedule(repeatId).runCount,1,'same interval cannot be reclaimed')
  virtualNow=Math.max(virtualNow,repeat.nextRunAt);await tick(repeat.nextRunAt)
  await until(()=>schedule(repeatId).runCount===2&&schedule(repeatId).history.at(-1).outcome==='succeeded','second exact occurrence succeeds')
  const repeatDone=schedule(repeatId);assert.notEqual(repeatDone.history.at(-1).runId,firstReceipt.runId)
  assert.equal(repeatDone.status,'completed');assert.equal(repeatDone.nextRunAt,null)
  const dailyId=await create('每日历法运行','P71_SCHEDULE_MANUAL_OK P71_PROMPT_PRIVATE',a,'daily',{hour:23,minute:59,timeZone:'UTC',maxRuns:1})
  const daily=schedule(dailyId),calendar=new Date(daily.nextRunAt)
  assert.equal(calendar.getUTCHours(),23);assert.equal(calendar.getUTCMinutes(),59)
  virtualNow=Math.max(virtualNow,daily.nextRunAt);await tick(daily.nextRunAt);await result(dailyId,'succeeded')
  assert.equal(schedule(dailyId).status,'completed');assert.equal(schedule(dailyId).runCount,1)
  assert.equal(db.active,b);pass('actual SDK scheduled two exact interval occurrences and UTC daily occurrence; distinct run ids, budget completion and no duplicate claim')
  // A normal sleep/resume discards due-but-unclaimed work, but preserves
  // plans strictly in the future. A wall-clock adjustment is more stringent.
  const resumeDue=await create('睡眠期间已到期','P71_SCHEDULE_MUST_NOT_RUN',a)
  const resumeFuture=await create('睡眠后未来任务','P71_SCHEDULE_MANUAL_OK P71_PROMPT_PRIVATE',a)
  const wakeAt=schedule(resumeDue).nextRunAt
  assert.ok(schedule(resumeFuture).nextRunAt>wakeAt)
  await tick(wakeAt,{resume:true})
  await until(()=>!schedule(resumeDue).enabled,'sleep due schedule paused')
  assert.equal(schedule(resumeDue).pausedReason,'missed');assert.equal(schedule(resumeDue).runCount,0)
  assert.equal(schedule(resumeFuture).enabled,true);assert.equal(schedule(resumeFuture).runCount,0)
  await tick(schedule(resumeFuture).nextRunAt);await result(resumeFuture,'succeeded')
  pass('normal sleep-resume pauses already-due plans without cancelling future valid occurrence; future scheduled SDK runs once')
  // Grace and gap simulated deterministically; no backlog or multi-dispatch.
  const missedId=await create('错过间隔','P71_SCHEDULE_MUST_NOT_RUN',a,'interval')
  const missed=schedule(missedId);virtualNow=Math.max(virtualNow,missed.nextRunAt+61000);await tick(virtualNow)
  await until(()=>!schedule(missedId).enabled&&schedule(missedId).runCount===0,'overdue interval paused without catch-up')
  assert.match(String(schedule(missedId).pausedReason),/missed|错过|逾期/i)
  const gapId=await create('睡眠时钟间隙','P71_SCHEDULE_MUST_NOT_RUN',a)
  const gap=schedule(gapId);await tick(gap.nextRunAt??gap.startAt,{gap:true})
  await until(()=>!schedule(gapId).enabled&&schedule(gapId).runCount===0,'gap paused without replay')
  assert.match(String(schedule(gapId).pausedReason),/gap|睡眠|时钟/i)
  assert.equal(state().tasks.length,0)
  // Once target/model changes, the exact saved schedule cannot run as the new model.
  const pinnedId=await create('模型范围固定','P71_SCHEDULE_MUST_NOT_RUN',a)
  await select(a);await apply('model',altModel)
  const pinned=schedule(pinnedId);await tick(pinned.nextRunAt??pinned.startAt)
  await until(()=>!schedule(pinnedId).enabled&&schedule(pinnedId).runCount===0,'model change pauses schedule')
  assert.equal(schedule(pinnedId).pausedReason,'scope-invalid');assert.equal(state().tasks.length,0)
  await assert.rejects(action('scheduleRun',{id:pinnedId,revision:schedule(pinnedId).revision}),'manual action cannot bypass model scope')
  await apply('model',mainModel);await select(b)
  pass('missed occurrence and clock gap paused, zero backfill; exact target model changed pauses and cannot be manually bypassed')

  // Per-profile schedules are not exposed or dispatched while another real
  // login profile is selected. Fixture intercepts every account endpoint.
  const foreignId=await create('原账户范围固定','P71_SCHEDULE_MUST_NOT_RUN',a)
  const due=schedule(foreignId).nextRunAt??schedule(foreignId).startAt
  await apply('logout');await apply('login',otherKey);assert.notEqual(db.profile,profile)
  assert.equal(state().schedules.length,0);await tick(due);assert.equal(state().tasks.length,0)
  await assert.rejects(action('scheduleRun',{id:foreignId,revision:1}),'other API key cannot claim schedule')
  await apply('logout');await apply('browser');assert.equal(db.profile,'user-71');assert.equal(external.length,1)
  assert.equal(state().schedules.length,0);await tick(due+1);assert.equal(state().tasks.length,0)
  await assert.rejects(action('scheduleRun',{id:foreignId,revision:1}),'device account cannot claim original schedule')
  await apply('logout');await apply('login',key);assert.equal(db.profile,profile);await select(b)
  assert.equal(schedule(foreignId).runCount,0);await tick(due+61000)
  await until(()=>!schedule(foreignId).enabled&&schedule(foreignId).runCount===0,'original account does not catch up after return')
  noOutput();assert.deepEqual(draft(a),aDraft);privateReceipts()
  pass('API-key and fake device account profile isolation; old due schedule not run in other accounts or replayed on return')

  // Show actual history (including success/failure/stopped receipts) in the UI.
  await scheduleView(readId)
  const details='[data-schedule-id="'+readId+'"] details.schedule-history'
  await until(()=>exists(details),'actual history details');await click(details+' summary');await snap('schedule-history')
  win.setSize(800,720);await wait(250);await snap('schedule-history-narrow')
  assert.ok(await js('document.documentElement.scrollWidth<=innerWidth+1'),'schedule dashboard no horizontal overflow at narrow width')
  win.setSize(1240,820);await closeTasks()

  // Real claim and worker admitted, process deliberately killed BEFORE its
  // pending write is approved. Reopen phase must mark it interrupted, never replay.
  const crash=await create('模拟重启中断','P71_SCHEDULE_CRASH P71_PROMPT_PRIVATE',a)
  const final=schedule(crash);const crashAt=final.nextRunAt??final.startAt
  virtualNow=Math.max(virtualNow,crashAt);await tick(virtualNow);await pending(crash,a);noOutput()
  privateReceipts();const rec=schedule(crash),runId=rec.history.at(-1).runId
  assert.equal(rec.runCount,1);assert.equal(rec.history.at(-1).outcome,'running')
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({a,b,profile,crash,runId,virtualNow,aDraft:draft(a),bDraft:draft(b)}))
  pass('durable claim before dispatch verified; synthetic unapproved crash write remains absent before forced isolated exit')
  writeReport();fs.writeSync(1,'P71 SCHEDULE CRASH FIXTURE READY\n')
  process.exit(73)
}
