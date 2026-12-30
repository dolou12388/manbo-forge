// Unpackaged Electron only. Real native SDK; provider traffic stays in the fixture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app,jobs,save})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.equal(path.parse(store).root.toLowerCase(),'d:'+path.sep)
  const root=store+'-project',model='fixture-worker-p763'
  const scope=()=>state().rendererScope
  const act=async(t,v)=>{try{await action(t,v);update()}catch(e){throw Error(t+' '+e.message)}}
  const active=()=>db.sessions.find(s=>s.id===db.active)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  let network=0
  global.fetch=async url=>{
    if(new URL(url).pathname==='/v1/models')return Response.json({success:true,data:[model,model+'-alt','fixture-discussion-p762'].map(id=>({id,context_length:32768,max_output_tokens:4096}))})
    network++;throw Error('Unexpected network')
  }
  dialog.showOpenDialog=async()=>({filePaths:[root]})
  win.webContents.setBackgroundThrottling(false)
  const js=code=>win.webContents.executeJavaScript(code)
  const until=async(test,label)=>{
    const end=Date.now()+45000
    while(Date.now()<end){
      if(await test())return
      await wait(60)
    }
    throw Error(label+' '+JSON.stringify(state().workers.map(r=>[r.name,r.processStatus,r.pending])))
  }
  const mixed=process.env.MANBO_P764_MIXED==='1'
  if(process.env.MANBO_V6_TEST_PHASE==='p763-reopen'){
    if(mixed){
      await wait(850)
      const rows=db.sessions.filter(s=>s.worker)
      assert.deepEqual(rows.map(s=>s.worker.processStatus).sort(),['completed','unknown'])
      assert.ok(active().messages.at(-1).text.endsWith('FINAL_MIXED_MARKER'))
      assert.equal(active().messages.length,800)
      assert.equal(jobs.size,0)
      assert.equal(network,0)
      assert.equal(state().workers.filter(r=>r.pending).length,0)
      console.log('MIXED REOPEN 800 MESSAGES, UNKNOWN AND COMPLETED, NO REPLAY')
      app.quit();return
    }
    await wait(500)
    assert.ok(state().projects.some(p=>p.root===root&&p.collaboration))
    if(db.discussions?.length)assert.ok(db.sessions.some(s=>s.worker?.mode==='qa'&&s.worker.discussionId===db.discussions[0].id))
    assert.ok(db.sessions.some(s=>s.worker?.mode==='qa'&&db.sessions.some(t=>t.id===s.worker.review)))
    assert.ok(db.sessions.some(s=>s.worker?.processStatus==='unknown'))
    assert.ok(db.sessions.some(s=>s.worker?.reportStatus==='reported'))
    assert.ok(db.sessions.some(s=>s.worker?.integrationStatus==='unknown'))
    assert.equal(jobs.size,0)
    assert.equal(network,0)
    console.log('P763 REOPEN NO REPLAY')
    app.quit();return
  }
  const plain=process.env.MANBO_SNAPSHOT_TEST==='1'
  fs.mkdirSync(root)
  const git=(...args)=>require('node:child_process').execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@localhost','-c','core.hooksPath=NUL',...args],{cwd:root,windowsHide:true})
  if(!plain)git('init','-q')
  const file=path.join(root,'contract.txt')
  fs.writeFileSync(file,'base','utf8')
  for(const file of ['client.json','server.json'])fs.writeFileSync(path.join(root,file),'{}','utf8')
  if(!plain){
    git('add','contract.txt','client.json','server.json')
    git('commit','-qm','base')
  }
  fs.writeFileSync(file,'dirty','utf8')
  dialog.showMessageBox=async()=>({response:1})
  await act('login','offline-fixture-key')
  await act('addProject')
  const projectConsent={scope:scope(),projectId:active().projectId}
  await until(()=>js('!!document.querySelector("#enable-collaboration")'),'enable project button')
  let declined=false
  dialog.showMessageBox=async()=>{declined=true;return {response:0}}
  await js('document.querySelector("#enable-collaboration").click()')
  await until(()=>declined,'decline prompt')
  await wait(250)
  assert.equal(state().gitSetup,null)
  assert.equal(state().projects.find(p=>p.id===projectConsent.projectId).collaboration,false)
  await assert.rejects(act('memberCreate',projectConsent),/开启协同/)
  if(mixed){
    for(const via of ['sidebar','composer']){
      declined=false
      if(via==='composer'){
        await js('document.querySelector("#team-mode").click()')
        await until(()=>js('!!document.querySelector("#team-enable-project")'),'composer entry')
        assert.deepEqual(await js('Array.from(document.querySelectorAll(".team-menu [role=menuitemradio]"),x=>x.textContent.trim())'),['单 Agent','自动子代理','手动子代理'])
      }
      await js(via==='sidebar'?'document.querySelector("[aria-label=开启项目协同]").click()':'document.querySelector("#team-enable-project").click()')
      await until(()=>declined,'same consent: '+via)
      await wait(200)
      assert.ok(!state().projects.find(p=>p.id===projectConsent.projectId).collaboration)
      assert.equal(state().gitSetup,null)
      assert.ok(await js('!document.querySelector("#workers,#discussion")&&document.querySelector("#team-mode").textContent.trim()==="单 Agent"'))
    }
  }
  dialog.showMessageBox=async()=>({response:1})
  await act('collaborationEnable',projectConsent)
  if(plain){
    assert.equal(fs.existsSync(path.join(root,'.git')),false)
    assert.deepEqual(state().gitSetup.files.sort(),['client.json','contract.txt','server.json'])
    await act('collaborationCancel',{...projectConsent,id:state().gitSetup.id})
    assert.equal(fs.existsSync(path.join(root,'.git')),false)
    await act('collaborationEnable',projectConsent)
    await until(()=>js('!!document.querySelector("#confirm-baseline")'),'baseline dialog')
    await js('document.querySelector("#confirm-baseline").click()')
    await until(()=>state().projects.find(p=>p.id===projectConsent.projectId).collaboration,'enabled')
    await wait(350)
  }else assert.equal(state().gitSetup,null)
  assert.ok(state().projects.find(p=>p.id===projectConsent.projectId).collaboration)
  console.log('CONSENT, DEFAULT MODE AND LOCAL GIT OK')
  if(plain)dialog.showOpenDialog=async()=>({filePaths:['client.json','server.json'].map(f=>path.join(root,f))})
  await act('autoSessionTitles',false)
  const base={scope:scope(),projectId:active().projectId,model,permission:'default',effort:'default',skills:[],facts:[],capability:'QA'}
  const projectChat=active().id
  for(const name of ['Alpha','Beta'])await act('memberCreate',{...base,name,model:name==='Alpha'?model:model+'-alt',soul:'SECRET_SOUL',note:''})
  const [a,b]=state().agentHomes
  if(mixed)await act('select',projectChat)
  const origin=active().id
  await until(()=>js('!!document.querySelector("#workers")'),'worker button')
  if(mixed){
    await until(()=>js('!!document.querySelector("#team-mode")'),'ordinary project chat')
    await js('document.querySelector("#team-mode").click()')
    await until(()=>js('!!document.querySelector("#team-quick-off")'),'subagents retained')
    assert.ok(await js('!document.querySelector("#enable-collaboration,#team-enable-project,[aria-label=开启项目协同]")'))
    await js('document.querySelector("#team-mode").click()')
    console.log('HEADER, SIDEBAR, COMPOSER CONSENT AND SINGLE AGENT FALLBACK OK')
  }
  await js('document.querySelector("#workers").click()')
  await until(()=>js('!!document.querySelector("#work-title")'),'panel')
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  await wait(800)
  assert.ok(await js('(()=>{const d=document.querySelector("#work-title").closest("dialog");return d.open&&d.scrollWidth<=d.clientWidth+1})()'))
  fs.writeFileSync(path.join(store,'panel.png'),(await win.webContents.capturePage()).resize({width:900}).toPNG())
  win.setContentSize(760,660)
  await until(()=>js('innerWidth===760'),'narrow')
  await wait(450)
  assert.ok(await js('(()=>{const d=document.querySelector("#work-title").closest("dialog");return d.open&&d.scrollWidth<=d.clientWidth+1})()'))
  fs.writeFileSync(path.join(store,'narrow.png'),(await win.webContents.capturePage()).toPNG())
  await js('document.querySelector("#work-title").closest("dialog").querySelector("button").click()')
  const select=id=>act('select',id)
  const dispatch=async(m,text,mode=plain?'snapshot':'independent',review)=>{
    await select(origin)
    await act('workerDispatch',{session:origin,scope:scope(),request:require('node:crypto').randomUUID(),text,mode,review,home:m.homeId})
    return active()
  }
  const pending=async s=>{
    await until(()=>jobs.get(s.id)?.approval||!jobs.has(s.id),'approval')
    if(!jobs.get(s.id)?.approval)throw Error('missing approval '+JSON.stringify(s.messages.at(-1)).slice(0,500))
    return jobs.get(s.id).approval.info.id
  }
  const approve=(id,allow=true)=>act('approve',{id,allow})
  const done=s=>until(()=>!jobs.has(s.id),'completion')
  let one,discussionId
  if(plain||mixed)one=await dispatch(a,'TASK_A')
  else{
    for(const name of ['Planner','Reviewer'])await act('memberCreate',{...base,name,model:'fixture-discussion-p762',soul:'SECRET_SOUL',note:''})
    const home=name=>state().agentHomes.find(m=>m.name===name).homeId
    await select(home('Planner'))
    await act('discussion',{action:'create',scope:scope(),session:active().id,kind:'ask',request:require('node:crypto').randomUUID(),targets:[home('Reviewer')],text:'TASK_A'})
    await until(()=>db.discussions[0].state==='completed'&&!jobs.size,'ask and reply')
    discussionId=db.discussions[0].id
    await select(origin)
    await until(()=>js('!!document.querySelector("#discussion")'),'discussion launcher')
    await js('document.querySelector("#discussion").click()')
    await until(()=>js('!!document.querySelector("[data-detail]")'),'discussion summary')
    await js('document.querySelector("[data-detail]").click()')
    await until(()=>js('!!document.querySelector("[data-prepare]")&&!document.querySelector("#discussion .collab-unread")'),'prepare')
    await js('document.querySelector("[data-prepare]").click()')
    await until(()=>js('!!document.querySelector("#work-title")'),'dispatch draft')
    await js('(()=>{const form=document.querySelector(".discussion form"),select=form.querySelector("select");select.value='+JSON.stringify(a.homeId)+';select.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await js('document.querySelector(".discussion form").requestSubmit()')
    await until(()=>active().worker?.discussionId===discussionId&&jobs.get(active().id)?.approval,'dispatch from discussion')
    one=active()
    assert.equal(one.worker.home,a.homeId)
  }
  const id1=await pending(one)
  const two=await dispatch(b,'TASK_B'),id2=await pending(two)
  const hosts=[one,two].map(s=>jobs.get(s.id).runtime)
  const memory=label=>{
    const pids=hosts.filter(r=>!r.closed).map(r=>r.child.pid)
    const processes=pids.length?JSON.parse(require('node:child_process').execFileSync(
      path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command','ConvertTo-Json -Compress -InputObject @(Get-Process -Id '+pids.join(',')+' -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64,PeakWorkingSet64)'],
      {windowsHide:true,encoding:'utf8',timeout:15000})):[]
    const sample={label,hosts:processes,appKB:app.getAppMetrics().reduce((n,x)=>n+x.memory.workingSetSize,0)}
    fs.appendFileSync(path.join(store,'workers-memory.jsonl'),JSON.stringify(sample)+'\n','utf8')
    console.log(label+' Worker count '+processes.length+' RSS MiB '+Math.round(processes.reduce((n,x)=>n+x.WorkingSet64,0)/1048576))
  }
  memory('review')
  if(mixed){
    await require('./verify-mixed.cjs')({app,win,db,store,jobs,one,two,origin,select,approve,id1,id2,done,update,js,until,wait,hosts,memory,state})
    assert.equal(network,0)
    assert.ok(await save(true))
    app.quit();return
  }
  assert.equal(one.worker.base,two.worker.base)
  if(plain){
    assert.equal(one.worker.mode,'snapshot')
    assert.notEqual(one.root,two.root)
    for(const s of [one,two]){
      assert.equal(fs.existsSync(path.join(s.root,'contract.txt')),false)
      assert.equal(fs.existsSync(path.join(s.root,'.git')),false)
    }
  }else{
    assert.notEqual(one.worker.branch,two.worker.branch)
    await select(origin)
    await until(()=>js('document.querySelector("#workers .collab-unread")?.textContent==="2"'),'two approval alerts')
    await js('document.querySelector("#workers").click()')
    const target=JSON.stringify('[data-visit="'+two.id+'"]')
    await until(()=>js('!!document.querySelector('+target+')'),'pending worker shortcut')
    await js('document.querySelector('+target+').click()')
    await until(()=>active().id===two.id&&state().approval?.id===id2,'approval switch')
    await until(()=>js('!!document.querySelector("#allow")'),'visible approval')
    assert.equal(jobs.get(one.id).approval.info.id,id1)
  }
  await assert.rejects(approve(id1),/过期/)
  await approve(id2)
  await assert.rejects(approve(id2),/过期/)
  await select(one.id)
  await approve(id1)
  await done(one);await done(two)
  await wait(4000)
  memory('idle')
  assert.ok(hosts.every(r=>r.closed),'a one-shot SDK process survived the idle grace period')
  assert.notEqual(one.model,two.model)
  const read=(s,file)=>JSON.parse(fs.readFileSync(path.join(s.root,file),'utf8'))
  const client=read(one,'client.json'),server=read(two,'server.json')
  assert.deepEqual(read(one,'server.json'),{})
  assert.deepEqual(read(two,'client.json'),{})
  assert.equal(client.method,server.method)
  assert.equal(client.url,server.url)
  assert.deepEqual(client.fields,Object.keys(server.response))
  for(const s of [one,two]){
    assert.equal(s.changes[0].state,'applied')
    assert.equal(s.worker.reportStatus,'reported')
  }
  console.log(plain?'TWO FILE SNAPSHOTS AND RECEIPTS':'TWO BRANCHES AND RECEIPTS')
  await until(()=>js('!!document.querySelector("#worker-origin")&&!document.querySelector("#send")'),'one-shot worker UI')
  await js('document.querySelector("#worker-origin").click()')
  await until(()=>db.active===origin,'return to project')
  await wait(300)
  for(const [s,task] of [[one,'QA_CHECK_CLIENT'],[two,'QA_CHECK_SERVER']]){
    let qa
    if(!plain&&s===one){
      await js('document.querySelector("#workers").click()')
      const selector=JSON.stringify('[data-check="'+s.id+'"]')
      await until(()=>js('!!document.querySelector('+selector+')'),'QA shortcut')
      const item=state().workers.find(row=>row.id===s.id)
      assert.ok(item.unread&&item.changes>0&&!item.files&&!item.branch)
      const detail=JSON.stringify('[data-detail="'+s.id+'"]')
      await js('document.querySelector('+detail+').click()')
      await until(()=>js('document.querySelector('+detail+').closest("section").innerText.includes("client.json")&&!document.querySelector('+detail+').querySelector(".collab-unread")'),'worker on demand')
      await js('document.querySelector('+detail+').closest("section").querySelector("[data-diff]").click()')
      await until(()=>js('document.querySelector(".collab-diff")?.textContent.includes("orderId")'),'inline worktree diff')
      assert.equal(active().id,origin)
      await js('document.querySelector('+selector+').click()')
      await until(()=>js('document.querySelector("[aria-label=核验对象]")?.value==='+JSON.stringify(s.id)),'QA selection')
      await js('document.querySelector(".discussion textarea").focus()')
      await win.webContents.insertText(task)
      await js('document.querySelector(".discussion form").requestSubmit()')
      await until(()=>active().worker?.review===s.id&&(jobs.get(active().id)?.runtime||active().worker.processStatus!=='running'),'QA dispatch')
      qa=active()
      assert.equal(qa.worker.discussionId,discussionId)
      assert.equal(qa.worker.home,b.homeId)
    }else qa=await dispatch(b,task,'qa',s.id)
    const qaHost=jobs.get(qa.id)?.runtime
    await done(qa)
    if(qaHost)assert.ok(qaHost.retiring||qaHost.closed,'QA runtime was kept in the foreground cache')
    assert.equal(state().workers.find(row=>row.id===qa.id).review,s.id)
    assert.match(qa.messages.at(-1).text,/QA_CONFIRMED/)
  }
  console.log('TWO MODEL FIXTURES: CLIENT AND SERVER CONTRACT MATCH, QA READ BOTH')
  const first=await dispatch(a,'SERIAL','shared'),firstId=await pending(first)
  const second=await dispatch(b,'SERIAL','shared'),secondId=await pending(second)
  await select(first.id)
  await approve(firstId)
  await select(second.id)
  await assert.rejects(approve(secondId),/工作区/)
  await done(first)
  await approve(secondId)
  await done(second)
  assert.equal(first.changes[0].state,'applied')
  assert.ok(!second.changes.some(c=>c.state==='applied'))
  const terminal=await dispatch(a,'COMMAND','shared'),terminalId=await pending(terminal)
  const contender=await dispatch(b,'TASK_A','shared'),waiting=await pending(contender)
  await select(terminal.id)
  await approve(terminalId)
  await select(contender.id)
  await assert.rejects(approve(waiting),/工作区/)
  await act('stop')
  await done(contender)
  await done(terminal)
  assert.equal(terminal.worker.verificationStatus,'evidence')
  assert.match(JSON.stringify(terminal.messages.at(-1).tools),/CHECKED/)
  console.log('SERIAL, PREIMAGE CONFLICT, GLOBAL COMMAND EXCLUSION AND STOP OK')
  const denied=await dispatch(a,'DENY','shared'),deny=await pending(denied)
  await approve(deny,false)
  await assert.rejects(approve(deny),/过期/)
  await done(denied)
  const expired=await dispatch(a,'EXPIRED','shared'),old=await pending(expired)
  jobs.get(expired.id).approval.info.expires=0
  await assert.rejects(approve(old),/过期/)
  await done(expired)
  const escaped=await dispatch(b,'ESCAPE','shared')
  await done(escaped)
  assert.equal(fs.existsSync(path.join(root,'../outside.txt')),false)
  const revoked=await dispatch(a,'REVOKE','shared'),stale=await pending(revoked)
  await act('permission','default')
  await assert.rejects(approve(stale),/过期/)
  await done(revoked)
  const logout=await dispatch(a,'LOGOUT','shared'),logoutId=await pending(logout)
  await assert.rejects(act('logout'),/任务/)
  await assert.rejects(approve(logoutId),/过期/)
  await done(logout)
  assert.equal(fs.readFileSync(file,'utf8'),'dirty')
  assert.equal(network,0)
  console.log('QA READ, DENIAL, EXPIRY, ESCAPE AND REVOCATION OK')
  await select(origin)
  if(!plain){
    let dialogInfo
    dialog.showMessageBox=async(_win,info)=>{dialogInfo=info;return {response:0}}
    await act('workerSpace',{scope:scope(),session:origin,id:one.id})
    assert.equal(dialogInfo.buttons.length,1)
    assert.match(dialogInfo.detail,/保留原因/)
    assert.ok(fs.existsSync(one.root))
    dialog.showMessageBox=async()=>({response:1})
  }
  const target=active()
  const integrate=s=>act('workerIntegrate',{scope:scope(),session:origin,id:s.id})
  async function preview(s,allow,change){
    const task=integrate(s).then(()=>null,e=>e)
    await until(()=>jobs.get(origin)?.approval||!jobs.has(origin),'integration preview')
    const info=jobs.get(origin)?.approval?.info
    if(!info)throw await task||Error('no preview')
    assert.equal(info.dispatchId,s.worker.dispatch)
    assert.match(info.detail,/orderId/)
    change?.()
    await approve(info.id,allow)
    await assert.rejects(approve(info.id),/过期/)
    return await task
  }
  await assert.rejects(integrate(db.sessions.find(s=>s.worker?.mode==='qa')),/原派发/)
  async function panelAction(attr,decision){
    await until(()=>js('!!document.querySelector("#workers")&&!document.querySelector("#allow")'),'worker launcher')
    await js('document.querySelector("#workers").click()')
    const selector=JSON.stringify('button[data-'+attr+'="'+one.id+'"]:enabled')
    await until(()=>js('!!document.querySelector('+selector+')'),'enabled '+attr)
    await js('document.querySelector('+selector+').click()')
    await until(()=>js('!!document.querySelector("#'+decision+'")'),'visible approval '+attr)
    assert.ok(await js('document.querySelector("#'+decision+'").closest("article").innerText.includes("client.json")'))
    await js('document.querySelector("#'+decision+'").click()')
    await done(target)
  }
  await panelAction('integrate','deny')
  assert.deepEqual(read(target,'client.json'),{})
  assert.equal(await preview(one,true),null)
  assert.deepEqual(read(target,'client.json'),client)
  assert.equal(one.worker.integrationStatus,'merged')
  assert.ok(state().workers.find(r=>r.id===one.id).unread)
  await assert.rejects(integrate(one),/原派发/)
  const receipt=target.changes.find(c=>c.id===one.worker.integrationId)
  assert.equal(receipt.state,'applied')
  await panelAction('undo-merge','allow')
  assert.deepEqual(read(target,'client.json'),{})
  assert.equal(state().workers.find(r=>r.id===one.id).integrationStatus,'undone')
  const serverFile=path.join(root,'server.json')
  assert.ok(await preview(two,true,()=>fs.writeFileSync(serverFile,'{"user":true}','utf8')))
  assert.deepEqual(read(target,'server.json'),{user:true})
  assert.equal(two.worker.integrationStatus,'conflict')
  if(plain){
    assert.equal(fs.existsSync(path.join(root,'.git')),true)
    await assert.rejects(integrate(two),/目标文件/)
  }else{
    fs.writeFileSync(serverFile,'{}','utf8')
    const originalBranch=git('branch','--show-current').toString().trim()
    assert.ok(await preview(two,true,()=>git('switch','-q','-c','test-ref-change')))
    assert.deepEqual(read(target,'server.json'),{})
    git('switch','-q',originalBranch)
    assert.ok(await preview(two,true,()=>fs.appendFileSync(path.join(two.root,'server.json'),' ','utf8')))
    assert.deepEqual(read(target,'server.json'),{})
  }
  assert.equal(fs.readFileSync(file,'utf8'),'dirty')
  console.log('INTEGRATION PREVIEW, REJECT, APPLY, UNDO AND CONFLICT OK')
  two.worker.integrationStatus='pending'
  revoked.worker.processStatus='running'
  assert.ok(await save(true))
  app.quit()
}
