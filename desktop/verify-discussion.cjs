// Unpackaged Electron only. Real native SDK; provider traffic stays in the fixture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app,jobs,save})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.equal(path.parse(store).root.toLowerCase(),'d:'+path.sep)
  const root=store+'-project',model='fixture-discussion-p762'
  const scope=()=>state().rendererScope
  const act=async(t,v)=>{try{await action(t,v);update()}catch(e){throw Error(t+' '+e.message)}}
  const active=()=>db.sessions.find(s=>s.id===db.active)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  let network=0
  global.fetch=async url=>{
    if(new URL(url).pathname==='/v1/models')return Response.json({success:true,data:[{id:model,context_length:32768,max_output_tokens:4096}]})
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
    throw Error(label+' '+JSON.stringify(db.discussions?.map(r=>[r.state,r.mail.map(d=>d.state)])))
  }
  if(process.env.MANBO_V6_TEST_PHASE==='p762-reopen'){
    await wait(850)
    assert.deepEqual(db.discussions.map(r=>r.state),['completed','completed','paused','unknown'])
    assert.equal(db.discussions[0].seen,state().discussions.find(x=>x.id===db.discussions[0].id)?.version)
    assert.equal(db.discussions[2].reserved,0)
    assert.equal(db.discussions[3].reserved,32000)
    assert.equal(db.discussions[3].mail[0].state,'unknown')
    assert.equal(jobs.size,0)
    assert.equal(network,0)
    const disk=await require('./read-fixture-session.cjs')(store,require('electron').safeStorage)
    assert.equal(disk.discussions[3].state,'unknown')
    console.log('P762 COLD REOPEN: UNDISPATCHED PAUSED, AMBIGUOUS NOT REPLAYED')
    app.quit();return
  }
  fs.mkdirSync(root)
  await act('login','offline-fixture-key')
  await act('addProject')
  dialog.showMessageBox=async()=>({response:1})
  const projectConsent={scope:scope(),projectId:active().projectId}
  await act('collaborationEnable',projectConsent)
  if(state().gitSetup)await act('collaborationConfirm',{...projectConsent,id:state().gitSetup.id})
  assert.ok(state().projects.find(p=>p.id===projectConsent.projectId).collaboration)
  await act('autoSessionTitles',false)
  const base={scope:scope(),projectId:active().projectId,model,permission:'default',effort:'default',skills:[],facts:[],capability:'QA'}
  for(const name of ['Alpha','Beta'])await act('memberCreate',{...base,name,soul:'SECRET_SOUL',note:''})
  const [a,b]=state().agentHomes
  await act('send','P762_BUSY')
  await act('select',a.homeId)
  await until(()=>js('!!document.querySelector("#discussion")'),'discussion button')
  await js('document.querySelector("#discussion").click()')
  await until(()=>js('!!document.querySelector(".discussion textarea")'),'open discussion')
  await js('document.querySelector(".discussion input").click();document.querySelector(".discussion textarea").focus()')
  await win.webContents.insertText('请确认收藏接口的边界条件')
  await js('document.querySelector(".discussion form").requestSubmit()')
  await until(()=>js('!!document.querySelector(".discussion-run")&&!document.querySelector(".discussion fieldset").disabled'),'request')
  const r=db.discussions[0]
  await js('document.querySelector(".discussion header button").click()')
  await act('select',b.homeId)
  assert.ok(state().backgroundQueueEligible)
  await act('send','P762_USER')
  const user=active().messages.at(-1)
  assert.equal(user.role,'assistant')
  assert.ok(!r.mail[1]?.attempt)
  await until(()=>r.state!=='running'&&!jobs.size,'reply')
  assert.equal(user.runState,'succeeded')
  assert.equal(r.state,'completed')
  assert.deepEqual(r.mail.map(d=>d.result),['ASK_B','ANSWER_B','SUMMARY_A'])
  assert.deepEqual(r.mail.map(d=>d.to),[a.homeId,b.homeId,a.homeId])
  assert.ok(r.mail.every(d=>d.usage.requests===1))
  assert.ok(!JSON.stringify(state().discussions).includes('PRIVATE_ONLY'))
  assert.equal(db.sessions.find(s=>s.id===a.homeId).messages.length,0)
  await act('select',a.homeId)
  await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(a.homeId)),'origin selected')
  await js('document.querySelector("#discussion").click()')
  assert.equal(state().collaborationUnread.origins[a.homeId],1)
  assert.ok(!JSON.stringify(state().discussions).includes('SUMMARY_A'))
  await until(()=>js('!!document.querySelector("[data-detail] .collab-unread")'),'unread detail')
  assert.ok(!await js('document.querySelector(".discussion").innerText.includes("SUMMARY_A")'))
  await js('document.querySelector("[data-detail]").click()')
  await until(()=>js('document.querySelector(".discussion")?.innerText.includes("SUMMARY_A")&&!document.querySelector("#discussion .collab-unread")'),'receipt in origin')
  assert.ok(!state().collaborationUnread.origins[a.homeId])
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  await wait(700)
  assert.ok(await js('(()=>{const d=document.querySelector(".discussion");return d.scrollWidth<=d.clientWidth+1&&d.querySelector(".discussion-person span").getBoundingClientRect().height<26})()'),'discussion layout')
  fs.writeFileSync(path.join(store,'discussion.png'),(await win.webContents.capturePage()).resize({width:950}).toPNG())
  win.setContentSize(760,660)
  await until(()=>js('innerWidth===760'),'narrow window')
  await wait(350)
  assert.ok(await js('(()=>{const d=document.querySelector(".discussion");return d.scrollWidth<=d.clientWidth+1})()'),'narrow discussion layout')
  fs.writeFileSync(path.join(store,'discussion-narrow.png'),(await win.webContents.capturePage()).resize({width:760}).toPNG())
  await js('document.querySelector("[data-prepare]").click()')
  await until(()=>js('!!document.querySelector("#work-title")'),'discussion to worker')
  assert.equal(await js('document.querySelector(".discussion textarea").value'),r.text)
  assert.ok(await js('document.querySelector(".discussion details").textContent.includes("SUMMARY_A")'))
  assert.equal(state().workers.length,0)
  await js('document.querySelector(".discussion header button").click()')
  await assert.rejects(act('workerDispatch',{session:a.homeId,scope:scope(),request:require('node:crypto').randomUUID(),home:b.homeId,text:r.text,mode:'shared',discussionId:'invalid'}),/讨论/)
  const ctrl=(action,id)=>act('discussion',{scope:scope(),session:a.homeId,action,id})
  await act('discussion',{action:'create',scope:scope(),session:a.homeId,kind:'handoff',request:require('node:crypto').randomUUID(),targets:[b.homeId],text:'请负责接口评审'})
  const second=db.discussions[1]
  await ctrl('pause',second.id);await wait(400)
  assert.equal(second.reserved,0)
  await ctrl('resume',second.id)
  await until(()=>second.state!=='running'&&!jobs.size,'handoff')
  assert.equal(second.coordinator,b.homeId)
  assert.deepEqual(second.mail.map(d=>d.result),['HANDOFF_B','SUMMARY_A'])
  const disk=await require('./read-fixture-session.cjs')(store,require('electron').safeStorage)
  assert.equal(disk.discussions[1].state,'completed')
  assert.equal(network,0)
  // Persist two synthetic cut points without dispatching either to a provider.
  const {createRun,claim,submit}=await import('./collaboration.mjs')
  for(const submitted of [false,true]){
    const row=createRun(db,active(),{kind:'ask',request:require('node:crypto').randomUUID(),targets:[b.homeId],text:'fixture checkpoint'})
    const attempt=claim(row,row.mail[0])
    if(submitted)submit(row,row.mail[0],attempt)
  }
  assert.ok(await save(true))
  console.log('P762 DISCUSSION UI, USER PRIORITY, HANDOFF, ACK, ISOLATION AND ENCRYPTED RECEIPTS OK')
  app.quit()
}
