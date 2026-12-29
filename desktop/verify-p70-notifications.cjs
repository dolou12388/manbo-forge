// Actual Electron/preload/main/native SDK on an isolated D: synthetic identity.
// A dev-only sink captures *would-be* Windows notification payloads/callbacks;
// no toast is posted to the owner's real desktop and no real provider is used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog,shell,safeStorage,Notification}=require('electron')
module.exports=async({win,db,store,action,update,state,app,fixtureTaskNative,scheduleFixtureNotices,setForeground})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-notices-p70'
  assert.match(path.resolve(store),/^D:[\\/]/i);assert.match(path.basename(store),/^manbo-p3-test-/)
  const root=path.join(path.dirname(store),path.basename(store)+'-workspace'),evidence=path.join(path.dirname(store),path.basename(store)+'-evidence')
  fs.mkdirSync(root,{recursive:true});fs.mkdirSync(evidence,{recursive:true})
  const report={phase,checks:[],windowsNotificationSupported:Notification.isSupported(),actualOSPresentation:false}
  let accountId=71,external=0,forbidden=0
  const issued=()=>({access_token:'mba_'+String(accountId).repeat(26),refresh_token:String(accountId+1).repeat(26),expires_in:1800,user_id:accountId,username:'synthetic-account-'+accountId})
  shell.openExternal=async url=>{assert.equal(url,'https://manbo.cloud/api/agent/authorize');external++}
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]})
  global.fetch=async(url,opt)=>{
    const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(opt.redirect,'error')
    if(u.pathname==='/v1/models'){
      assert.ok(['Bearer '+key,'Bearer '+other,'Bearer '+issued().access_token].includes(opt.headers.Authorization))
      return Response.json({success:true,data:[{id:model}]})
    }
    if(u.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(u.pathname==='/api/agent/exchange')return Response.json(issued())
    if(u.pathname==='/api/agent/revoke')return Response.json({revoked:true})
    forbidden++;throw Error('Unexpected fixture main HTTP route')
  }
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const sel=s=>'document.querySelector('+JSON.stringify(s)+')',exists=s=>js('!!'+sel(s))
  const current=()=>state(),session=id=>db.sessions.find(s=>s.id===id),job=id=>current().tasks.find(t=>t.id===id)
  const notes=()=>current().taskNotices,native=()=>fixtureTaskNative.at(-1)
  const act=async(type,value)=>{await action(type,value);update()}
  const pass=x=>{report.checks.push(x);console.log('P70 NOTIFICATIONS PASS '+x)}
  async function until(fn,label,ms=30000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await wait(55)}throw Error('P70 notification fixture timeout: '+label+'; states='+JSON.stringify(current().tasks.map(t=>({id:t.id,approval:!!t.approvalId}))))}
  async function click(s){await until(()=>js('!!'+sel(s)+'&&!'+sel(s)+'.disabled'),'click '+s);await js(sel(s)+'.click()')}
  async function shot(name){
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    win.webContents.invalidate();await win.webContents.capturePage();await wait(200)
    const image=await win.webContents.capturePage();assert.ok(!image.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG())
  }
  async function begin(text){await act('send',{text,attachmentIds:[],documentIds:[]});return db.active}
  async function settle(id){await until(()=>!job(id),'settled '+id,60000)}
  async function deny(id){
    await until(()=>db.active===id&&current().awaiting,'current approval '+id)
    const approval=current().approval
    await act('approve',{id:approval.id,allow:false});await settle(id)
    assert.equal(fs.existsSync(path.join(root,'notice-private-path.txt')),false,'notification never grants the pending write')
  }
  async function settings(){
    // Selection triggers Desktop's existing effect closing prior modal pages.
    // Enter settings only after the actual new composer has committed.
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(db.active)),'selected composer before settings')
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    await click('#settings-open');await until(()=>exists('#task-notifications'),'settings toggle')
  }
  async function setPref(value){
    await settings()
    if(await js(sel('#task-notifications')+'.checked')!==value)await click('#task-notifications')
    await until(()=>current().taskNotifications===value,'preference saved')
    await until(()=>js(sel('#task-notifications')+'.checked==='+value+'&&!'+sel('#task-notifications')+'.disabled'),'toggle settled after durable save')
    await click('#settings-back');await until(async()=>!await exists('dialog.preferences'),'settings closed')
  }
  async function schedule(enabled){
    const prior=scheduleFixtureNotices.length,n0=fixtureTaskNative.length
    await act('scheduleSave',{name:'synthetic notification schedule',prompt:'P70_NOTICE_SUCCESS scheduled',sessionId:db.active,model,kind:'once',startAt:Date.now()+120000,maxRuns:1,enabled:false})
    const item=current().schedules.findLast(s=>s.name==='synthetic notification schedule'&&s.runCount===0)
    assert.ok(item)
    await act('scheduleRun',{id:item.id,revision:item.revision})
    await until(()=>current().schedules.find(s=>s.id===item.id)?.history?.at(-1)?.outcome==='succeeded'&&!current().tasks.length,'scheduled success',60000)
    assert.equal(fixtureTaskNative.length,n0,'no second generic toast for a scheduled task')
    assert.equal(scheduleFixtureNotices.length,prior+(enabled?1:0),'P71 original system reminder obeys preference')
  }
  function nativePrivacy(){for(const {payload} of fixtureTaskNative){
    assert.deepEqual(Object.keys(payload).sort(),['body','id','silent','title'])
    assert.equal(payload.title,'Manbo Forge');assert.equal(payload.silent,true)
    assert.doesNotMatch(JSON.stringify(payload),/offline-fixture|P70_NOTICE|notice-private-path|synthetic-account|fixture-notices-p70|[A-Za-z]:\\/)
  }}
  function writeReport(){
    const raw=fs.readFileSync(path.join(store,'sessions.dat'))
    assert.ok(!raw.includes(Buffer.from(key))&&!raw.includes(Buffer.from('P70_NOTICE_PRIVATE')))
    assert.equal(forbidden,0);nativePrivacy()
    report.native=fixtureTaskNative.map(x=>({body:x.payload.body,closed:x.closed}))
    report.schedule=scheduleFixtureNotices
    fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
  }
  win.webContents.setBackgroundThrottling(false)
  if(phase==='p70-notifications-reopen'){
    assert.equal(db.key,key);assert.equal(current().taskNotifications,false)
    assert.deepEqual(notes(),[]);assert.deepEqual(fixtureTaskNative,[])
    assert.equal(db.taskNotificationPreferences['user-71'],false)
    await settings();assert.equal(await js(sel('#task-notifications')+'.checked'),false);await shot('notifications-off-restart')
    await click('#settings-back');await setPref(true)
    setForeground(true);const id=await begin('P70_NOTICE_SUCCESS after explicit enable')
    await settle(id);assert.equal(notes().at(-1)?.kind,'succeeded')
    pass('cold persisted disabled, no old replay; explicit re-enable yields only new task completion')
    writeReport();console.log('P70 NOTIFICATIONS REOPEN ACCEPTANCE OK');app.quit();return
  }
  assert.equal(db.key,'')
  await act('login',key);await act('folder');assert.equal(current().taskNotifications,true)
  await settings();assert.equal(await js(sel('#task-notifications')+'.checked'),true);await shot('notifications-default-on')
  await click('#settings-back')
  // A real model tool admission arrives while the user is on another chat.
  setForeground(true)
  const a=await begin('P70_NOTICE_EDIT PRIVATE_PROMPT')
  assert.equal(notes().at(-1)?.kind,'started');await until(()=>exists('[data-task-notice="started"]'),'actual started popup')
  await act('new');const b=db.active;assert.notEqual(b,a)
  await until(()=>job(a)?.approvalId,'pending approval in A')
  assert.equal(notes().at(-1)?.kind,'approval');assert.equal(fixtureTaskNative.length,0)
  await until(()=>exists('[data-task-notice="approval"]'),'actual in-app approval popup')
  assert.doesNotMatch(await js(sel('.task-progress-notices')+'.textContent'),/PRIVATE|notice-private|fixture-/)
  await shot('notifications-approval-other-session')
  await click('[data-task-notice="approval"] .task-progress-open')
  await until(()=>db.active===a&&current().awaiting,'popup opens A, not B')
  assert.equal(fs.existsSync(path.join(root,'notice-private-path.txt')),false)
  await until(()=>exists('#deny'),'active approval dialog')
  assert.equal(await exists('[data-task-notice="approval"]'),false,'no second prompt for the visible approval')
  await deny(a);assert.equal(notes().at(-1)?.kind,'denied')
  assert.equal(current().recentTasks.find(t=>t.id===a)?.status,'已拒绝')
  assert.equal(session(a).messages.at(-1).tools[0].name,'list_files','preliminary inspection must not override denied creation')
  await until(()=>exists('[data-task-notice="denied"]'),'actual completion popup');await shot('notifications-complete')
  await click('[data-task-notice="denied"] button[aria-label="关闭任务提醒"]')
  await until(()=>notes().length===0,'dismiss popup')
  pass('real start/approval/denied in-app, cross-session click only navigates, explicit deny preserved, dismiss works and no native duplicate')

  await act('new')
  const readId=await begin('P70_NOTICE_READ_ERROR')
  await settle(readId)
  const answer=db.sessions.find(s=>s.id===readId).messages.at(-1)
  assert.equal(answer.runState,'succeeded')
  assert.equal(answer.tools.length,1)
  assert.equal(answer.tools[0].phase,'failed')
  assert.equal(notes().at(-1)?.kind,'toolFailed')
  assert.equal(current().recentTasks.find(t=>t.id===readId)?.status,'操作失败')
  await until(()=>exists('[data-task-notice="toolFailed"]'),'tool failure popup')
  assert.ok(await js('Array.from(document.querySelectorAll(".operation-critical")).some(e=>e.textContent.includes("失败"))'))
  await click('[data-task-notice="toolFailed"] button[aria-label="关闭任务提醒"]')
  await until(()=>notes().length===0,'dismiss failed read')
  pass('tool failure with successful SDK reply remains visible in recent tasks, conversation and popup')

  // The synthetic project performs an exact two-file change followed by a
  // real, dependency-free Node assertion. Approve only these known actions.
  await act('new')
  const source='\uFEFF# Manual  \r\n\r\n## Details\r\nOriginal [1]\r\n\r\n[1]: unchanged\r\n'
  fs.writeFileSync(path.join(root,'report.md'),source,'utf8')
  fs.writeFileSync(path.join(root,'sum.cjs'),'module.exports=(a,b)=>a-b\n','utf8')
  fs.writeFileSync(path.join(root,'check.cjs'),"const assert=require('node:assert/strict');const sum=require('./sum.cjs');assert.equal(sum(2,3),5);assert.equal(sum(-2,7),5);assert.equal(sum(0,9),9);console.log('SUM_OK')",'utf8')
  const work=await begin('P70_NOTICE_WORKSPACE 修改 report.md 和 sum.cjs，运行 node.exe check.cjs。')
  for(const tool of ['apply_patch','apply_patch','run_terminal']){
    await until(()=>!job(work)||current().approval,'known fixture approval')
    const pending=session(work).messages.at(-1).tools.at(-1)
    assert.equal(pending.name,tool)
    if(tool==='run_terminal')assert.equal(pending.args.command,'node.exe check.cjs')
    else assert.deepEqual(pending.args.edits.map(e=>e.path),['report.md','sum.cjs'])
    assert.ok(current().approval)
    await act('approve',{id:current().approval.id,allow:true})
  }
  await settle(work)
  const delivered=session(work).messages.at(-1)
  assert.match(delivered.text,/P70_WORKSPACE_VERIFIED/)
  assert.deepEqual(delivered.tools.map(t=>t.phase),['completed','completed','completed','failed'])
  assert.equal(delivered.tools.at(-1).hostIssue,'gitNoRepository')
  assert.equal(current().recentTasks.find(t=>t.id===work)?.status,'修改已写入 · 验证命令通过')
  assert.ok(await js('Array.from(document.querySelectorAll(".operation-critical")).some(e=>e.textContent.includes("无 Git 仓库"))'))
  assert.equal(fs.readFileSync(path.join(root,'report.md'),'utf8'),source.replace('Original','Shorter'))
  assert.equal(notes().at(-1)?.kind,'verifiedEdit')
  await until(()=>exists('[data-task-notice="verifiedEdit"]'),'verified edit with explicit Git diagnostic')
  await click('[data-task-notice="verifiedEdit"] button[aria-label="关闭任务提醒"]')
  await until(()=>notes().length===0,'dismiss completed workspace task')
  pass('mixed edit preserves unrelated Markdown bytes; Node check passed, optional no-repo Git warning preserved in chat without false partial task status')

  // Exercise the real main/SDK admission, not just the standalone policy.
  // Existing script and project inputs are synthetic and remain read-only.
  fs.writeFileSync(path.join(root,'check-doc.cjs'),"const assert=require('node:assert/strict');const text=require('node:fs').readFileSync(__dirname+'/report.md','utf8');assert.ok(text.includes('Shorter [1]'));console.log('DOC_OK')",'utf8')
  dialog.showMessageBox=async(_win,opts)=>{assert.match(opts.message,/完整访问/);return {response:0}}
  await act('permission','full');assert.equal(current().permission.mode,'full')
  for(const [script,marker] of [['check.cjs','SUM_OK'],['check-doc.cjs','DOC_OK']]){
    const id=await begin('P70_NOTICE_AUTO_CHECK。运行 node.exe '+script+'，告诉我实际结果。')
    await until(()=>!job(id)||current().approval,'approved direct verification',60000)
    assert.equal(current().approval,undefined,'explicit safe check should not show a redundant approval')
    await settle(id)
    const m=session(id).messages.at(-1),t=m.tools.find(t=>t.name==='run_terminal')
    assert.match(m.text,new RegExp('P70_AUTO_CHECK_'+marker))
    assert.equal(t.phase,'completed');assert.equal(t.status,'已完成')
    assert.ok(t.approvals.some(a=>a.method==='full'&&a.decision==='allowed'&&JSON.stringify(a).includes('Node 快照执行')))
    await until(()=>exists('[data-task-notice="succeeded"]'),'verified check completion')
    await click('[data-task-notice="succeeded"] button[aria-label="关闭任务提醒"]')
    await until(()=>notes().length===0,'dismiss verified check')
  }
  await act('permission','default');assert.equal(current().permission.mode,'default')
  pass('complete access: explicitly named existing local Node checks reached real tool and SDK result without redundant prompts')

  // Background uses only native delivery. Old/closed callbacks cannot come
  // back to life or approve a tool. The sink keeps payloads only in fixture.
  setForeground(false);await act('select',b)
  const bg=await begin('P70_NOTICE_EDIT background PRIVATE_PROMPT')
  const bgStart=native();assert.equal(bgStart.payload.body,'任务已开始');assert.deepEqual(notes(),[])
  await act('new');const unrelated=db.active
  await until(()=>job(bg)?.approvalId,'background approval')
  const bgApproval=native();assert.equal(bgApproval.payload.body,'任务等待你的审批');assert.equal(bgStart.closed,true)
  bgStart.events.open();await wait(150);assert.equal(db.active,unrelated)
  bgApproval.events.open();await until(()=>db.active===bg&&current().awaiting,'native click correct session')
  await deny(bg);const done=native();assert.equal(done.payload.body,'操作已拒绝')
  assert.deepEqual(notes(),[]);assert.equal(bgApproval.closed,true)
  await act('archiveSession',{id:bg,archived:true});const afterArchive=db.active
  assert.equal(done.closed,true);done.events.open();await wait(150);assert.equal(db.active,afterArchive)
  pass('background native-only, previous notification closes/replaced, native click validates captured scope, archived callback cannot navigate')

  await act('new');const stop=await begin('P70_NOTICE_EDIT stop')
  await until(()=>job(stop)?.approvalId,'stop pending');await act('stopTask',{id:stop,runId:job(stop).runId});await settle(stop)
  assert.equal(native().payload.body,'任务已停止');assert.equal(fs.existsSync(path.join(root,'notice-private-path.txt')),false)
  await act('new');const failed=await begin('P70_NOTICE_FAILURE')
  await settle(failed);assert.match(native().payload.body,/未能完成|已中断/)
  pass('real SDK cancellation and failure notifications, no accidental workspace write')

  // Existing scheduled-task notification is not duplicated by the generic
  // observer and shares this explicit account notification preference.
  await act('select',a);await schedule(true)
  pass('real P71 scheduled task emits its one existing native system notice; generic observer does not duplicate')
  await act('new');const off=await begin('P70_NOTICE_EDIT disable while running')
  await until(()=>job(off)?.approvalId,'off pending')
  const stale=native(),count=fixtureTaskNative.length
  await act('new') // settings remain reachable without covering an approval dialog
  await setPref(false);assert.equal(stale.closed,true)
  await act('select',off)
  await deny(off);assert.equal(fixtureTaskNative.length,count);assert.deepEqual(notes(),[])
  await act('select',a);await schedule(false)
  pass('default-on P71 existing single notice, explicit setting disabled during actual pending task clears native and suppresses terminal/P71 notices without changing approvals')

  // Separate verified key and account preferences. Logout and archive never
  // let a callback select a session previously owned by another identity.
  await act('logout');await act('login',other);assert.equal(current().taskNotifications,true)
  const otherChat=db.active;stale.events.open();await wait(120);assert.equal(db.active,otherChat)
  await act('logout');await act('browser');assert.equal(db.profile,'user-71');assert.equal(current().taskNotifications,true)
  await setPref(false);await act('logout')
  accountId=72;await act('browser');assert.equal(db.profile,'user-72');assert.equal(current().taskNotifications,true);await act('logout')
  accountId=71;await act('browser');assert.equal(current().taskNotifications,false);await act('logout')
  await act('login',key);assert.equal(current().taskNotifications,false);assert.equal(external,3)
  const snapshot=await require('./read-fixture-session.cjs')(store,safeStorage)
  assert.equal(snapshot.taskNotificationPreferences[db.profile],false);assert.equal(snapshot.taskNotificationPreferences['user-71'],false)
  pass('independent two Keys and two browser-authorized fake accounts, exact preference durable; stale callback rejected after owner switch')
  writeReport();console.log('P70 NOTIFICATIONS ACCEPTANCE OK');app.quit()
}
