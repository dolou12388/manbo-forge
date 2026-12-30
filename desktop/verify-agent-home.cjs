// Unpackaged Electron only. Real native SDK; provider traffic stays in the fixture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app,jobs})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.equal(path.parse(store).root.toLowerCase(),'d:'+path.sep)
  const root=store+'-project',model='fixture-home-p761'
  const scope=()=>state().rendererScope
  const act=async(t,v)=>{await action(t,v);update()}
  const active=()=>db.sessions.find(s=>s.id===db.active)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  let network=0
  global.fetch=async url=>{
    if(new URL(url).pathname==='/v1/models')return Response.json({success:true,data:[{id:model,context_length:32768,max_output_tokens:4096}]})
    network++;throw Error('Unexpected network')
  }
  dialog.showOpenDialog=async()=>({filePaths:[root]})
  win.webContents.setBackgroundThrottling(false)
  async function finish(s){
    const end=Date.now()+50000
    while(jobs.has(s.id)&&Date.now()<end)await wait(50)
    const answer=s.messages.at(-1)
    assert.equal(answer?.runState,'succeeded',answer?.error||'task did not finish')
    assert.ok(answer.text.includes('MEMBER_OK'))
    assert.ok(s.native?.data.info.id)
    assert.doesNotMatch(JSON.stringify(s.native),/SOUL_[AB]_ONLY|FACT_A_ONLY/)
  }
  async function send(text){
    const s=active()
    await act('send',text)
    await finish(s)
  }
  if(process.env.MANBO_V6_TEST_PHASE==='p761'){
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
    for(const name of ['A','B']){
      await act('memberCreate',{...base,name,soul:'SOUL_'+name+'_ONLY',note:name==='A'?'FACT_A_ONLY':''})
      const agent=state().member
      await act('memberChat',{...base,id:agent.id,revision:agent.revision})
      const thread=active()
      await act('send','MEMBER_'+name+' THREAD HOLD')
      assert.equal(state().agentHomes.at(-1).firstRun,'pending')
      await act('select',state().agentHomes.at(-1).homeId)
      await send('MEMBER_'+name+' HOME_SEED')
      await finish(thread)
      assert.equal(state().agentHomes.at(-1).firstRun,'active')
    }
    const chats=db.sessions.filter(s=>s.agentId)
    assert.equal(new Set(chats.map(s=>s.native.data.info.id)).size,4)
    fs.writeFileSync(store+'-ids.json',JSON.stringify(chats.map(s=>[s.id,s.native.data.info.id])))
    console.log('P761 TWO MEMBERS FOUR NATIVE CHATS, TRANSIENT MEMORY AND FIRST HOME RECEIPTS OK')
  }else{
    const ids=JSON.parse(fs.readFileSync(store+'-ids.json','utf8'))
    assert.equal(state().agentHomes.length,2)
    assert.ok(state().agentHomes.every(m=>m.firstRun==='active'))
    const [a,b]=state().agentHomes
    await act('select',a.homeId)
    const profile=state().member
    await act('memberEdit',{...profile,scope:scope(),projectId:a.projectId,note:'',facts:profile.facts.map(f=>({...f,text:''}))})
    await send('MEMBER_A RESUME FORGOTTEN')
    await act('projectNew',a.projectId)
    const control=active()
    const runs=[]
    for(const member of [a,b]){
      await act('select',member.homeId)
      runs.push(active())
      await act('send','MEMBER_'+member.name+' RESUME HOLD FORGOTTEN')
    }
    assert.equal(jobs.size,2)
    await assert.rejects(act('memberEdit',{...profile,scope:scope(),projectId:a.projectId,note:''}),/等待任务|任务进行中/)
    await wait(1200)
    await act('select',db.sessions.find(s=>s.agentId===a.id&&s.id!==a.homeId).id)
    await assert.rejects(act('send','NEVER_RUN'),/已有两条成员会话/)
    await act('select',control.id)
    await act('send','ORDINARY_CONTROL')
    runs.push(control)
    assert.equal(jobs.size,3)
    console.log('P761 TWO MEMBER SLOTS AND THIRD ORDINARY SLOT OK')
    await Promise.all(runs.map(finish))
    for(const [id,native] of ids)assert.equal(db.sessions.find(s=>s.id===id).native.data.info.id,native)
    console.log('P761 COLD REOPEN, MEMORY FORGET, CONCURRENCY AND NATIVE IDS OK')
  }
  assert.equal(network,0)
  app.quit()
}
