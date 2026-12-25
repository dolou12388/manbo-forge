// Loaded only by the synthetic Electron QA harness. No external endpoints or actual account data.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({phase,win,db,state,action,update,js,click,until,wait,input,send,settled,answer,select,store,app,aid,key,other})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const alpha=aid,beta='p51-beta-session',rootless='p51-rootless-session'
  const front={name:'交互设计师',model:'demo-1',capability:'前端界面设计、组件与接口消费',enabled:true}
  const back={name:'后端开发',model:'provider/demo-2(ultra)',capability:'后端接口、响应契约与数据库',enabled:true}
  const q='前端目前读取 user_id；后端响应字段是 user_id 还是 userId？',a='接口返回 userId，请前端改读 userId。'
  const text=sel=>js('document.querySelector('+JSON.stringify(sel)+')?.textContent||""')
  const property=(sel,prop)=>js('document.querySelector('+JSON.stringify(sel)+')?.['+JSON.stringify(prop)+']')
  const exists=sel=>js('!!document.querySelector('+JSON.stringify(sel)+')')
  const members=()=>state().agentProfiles,session=id=>db.sessions.find(s=>s.id===id),last=id=>session(id).messages.at(-1)
  const peerLog=a=>({team:a.team,peerMessages:a.peerMessages,peerStatus:a.peerStatus,peerCollaboration:a.peerCollaboration,runState:a.runState,text:a.text})
  const current='.answer:last-child ',pane=current+'.tw-pane',launch=current+'.tw-launch',tab=i=>current+'[data-member="'+i+'"]'
  const shown=async()=>{await until(()=>exists('#team-mode'),'ready for composer');assert.equal(state().tasks.length,0)}
  async function startMode(usePeer){
    await click('#team-mode');await click('#team-quick-settings')
    if(!await property('#auto-enable','checked'))await click('#auto-enable')
    assert.equal(await property('#auto-route','value'),'roster')
    const limit=await property('#auto-limit','value')
    if(limit!=='2')await js('(()=>{const el=document.querySelector("#auto-limit");el.value="2";el.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await until(async()=>await property('#peer-collaboration','disabled')===false,'two profiles eligible')
    assert.equal(await property('#peer-collaboration','checked'),false,'opt-in resets after turn')
    if(usePeer)await click('#peer-collaboration')
    await click('#settings-back');assert.equal((await text('.team-chip')).includes('成员联调'),usePeer)
  }
  function assertCompleted(out){
    const roles=members(),f=roles.find(p=>p.name===front.name),b=roles.find(p=>p.name===back.name)
    assert.ok(f&&b);assert.equal(out.runState,'succeeded');assert.equal(out.peerStatus,'completed')
    assert.equal(out.peerCollaboration,true);assert.equal(out.text,'P58_PEER_MERGED:userId')
    assert.deepEqual(out.team.map(r=>[r.agentId,r.name,r.model,r.capability,r.result,r.rounds.map(x=>[x.phase,x.result])]),[
      [b.id,back.name,back.model,back.capability,'P58_PEER_BACK_REPLIED:userId',[['initial','P58_PEER_BACK_INITIAL:userId'],['reply','P58_PEER_BACK_REPLIED:userId']]],
      [f.id,front.name,front.model,front.capability,'P58_PEER_FRONT_ALIGNED:userId',[['initial','P58_PEER_FRONT_INITIAL:user_id'],['review','P58_PEER_FRONT_ALIGNED:userId']]]])
    const [ask,reply]=out.peerMessages
    assert.equal(out.peerMessages.length,2);assert.ok(ask.id&&reply.id&&ask.id!==reply.id)
    assert.deepEqual([ask.fromId,ask.fromName,ask.toId,ask.toName,ask.text,ask.kind,ask.phase,ask.status],[f.id,front.name,b.id,back.name,q,'question','initial','answered'])
    assert.deepEqual([reply.fromId,reply.fromName,reply.toId,reply.toName,reply.text,reply.kind,reply.phase,reply.status,reply.replyTo],[b.id,back.name,f.id,front.name,a,'reply','reply','delivered',ask.id])
    return {ask,reply}
  }
  async function inspectTranscript(out,takeScreen){
    const {ask,reply}=assertCompleted(out),shell=current+'.tw-shell'
    if(!await property(shell,'open'))await click(launch)
    await click(tab(-2))
    await until(()=>exists('[data-peer-reply-to="'+ask.id+'"]'),'correlated reply card')
    assert.equal(await js('document.querySelectorAll(".answer:last-child [data-peer-id]").length'),2)
    const thread=await text('[data-peer-id="'+ask.id+'"]'),rText=await text('[data-peer-id="'+reply.id+'"]')
    for(const v of [q,a,front.name,back.name])assert.ok(thread.includes(v),v)
    assert.ok(rText.indexOf(back.name)<rText.indexOf(front.name));assert.ok(rText.includes(a))
    assert.ok((await text(pane)).includes('联调结束不代表已达成一致'))
    if(takeScreen){
      for(const [name,width,height] of [['wide',1180,840],['compact',784,700]]){
        win.setSize(width,height);await wait(280)
        await js('document.querySelector(".answer:last-child .tw-peer-head").scrollIntoView({block:"center"});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        win.webContents.invalidate();await wait(175)
        const dims=await js('(()=>{const e=document.querySelector(".answer:last-child .tw-peer-list"),b=e.getBoundingClientRect();return [b.left,b.right,innerWidth,document.documentElement.scrollWidth-innerWidth,e.scrollWidth-e.clientWidth]})()')
        assert.ok(dims[0]>=-1&&dims[1]<=dims[2]+2&&dims[3]<=2&&dims[4]<=2,JSON.stringify(dims))
        const img=await win.webContents.capturePage();assert.ok(img.getSize().width>=600);fs.writeFileSync(path.join(store,'p58-peer-'+name+'.png'),img.toPNG())
      }
      win.setSize(1180,840);await wait(180)
    }
    await click(tab(1));assert.ok((await text(pane)).includes('P58_PEER_FRONT_ALIGNED:userId'))
    await click(pane+' .tw-peer-rounds summary')
    assert.equal(await property(pane+' .tw-peer-rounds','open'),true);assert.ok((await text(pane+' .tw-peer-rounds')).includes('P58_PEER_FRONT_INITIAL:user_id'))
  }
  function assertStopped(out){
    assert.equal(out.runState,'interrupted');assert.equal(out.peerStatus,'stopped');assert.equal(out.peerCollaboration,true)
    assert.equal(out.peerMessages.length,1);assert.equal(out.peerMessages[0].kind,'question');assert.equal(out.peerMessages[0].text,q)
    assert.notEqual(out.peerMessages[0].status,'answered');assert.ok(out.team.every(r=>!r.rounds.some(x=>x.phase==='review')))
    assert.notEqual(out.text,'P58_PEER_MERGED:userId')
  }
  await shown()
  if(phase==='p51-peer-reopen'){
    const counts=Object.fromEntries([alpha,beta,rootless].map(id=>[id,session(id).messages.length]))
    assert.equal(session(alpha).messages[0].text,'P51_OLD_A')
    assertCompleted(last(alpha));assertStopped(last(beta));assert.equal(last(rootless).peerCollaboration,undefined)
    await select(beta)
    if(!await property(current+'.tw-shell','open'))await click(launch)
    await click(tab(-2));assert.match(await text(pane),/未获回复/);assert.equal(await js('document.querySelectorAll(".answer:last-child [data-peer-reply-to]").length'),0)
    await select(alpha);await inspectTranscript(last(alpha),false)
    const saved=JSON.stringify(peerLog(last(alpha))),canceled=JSON.stringify(peerLog(last(beta)))
    await action('logout');update();await action('login',other);update();await shown()
    assert.deepEqual(members(),[]);assert.ok(!state().sessions.some(s=>[alpha,beta,rootless].includes(s.id)))
    assert.ok(!JSON.stringify(state()).includes('P58_PEER_FRONT_ALIGNED'));assert.ok(!JSON.stringify(state()).includes(q))
    await action('logout');update();await action('login',key);update();await shown()
    assert.equal(JSON.stringify(peerLog(last(alpha))),saved);assert.equal(JSON.stringify(peerLog(last(beta))),canceled)
    assert.deepEqual([alpha,beta,rootless].map(id=>session(id).messages.length),[alpha,beta,rootless].map(id=>counts[id]))
    assert.equal(state().tasks.length,0);assert.equal(await exists('.team-chip'),false)
    console.log('P58 PEER REOPEN OK');app.quit();return
  }
  assert.equal(phase,'p51-peer');assert.deepEqual(members(),[])
  for(const role of [front,back]){await action('saveAgentProfile',role);update()}
  await select(alpha);await startMode(true);await send('P58_PEER_CONTRACT_CHECK');await settled('P58_PEER_MERGED:userId')
  await inspectTranscript(answer(),true);assert.ok(!await exists('.team-chip'))
  console.log('P58 PEER DIRECTED QUESTION, CORRELATED ANSWER, REVISED REPORT, TWO MODEL IDS, OWNER-ONLY SYNTHETIC THREAD, WIDE+COMPACT OK')
  await select(rootless);await startMode(false);await send('P58_ROUTE_FRONT_BACK');await settled('P58_ROUTE_MERGED')
  assert.deepEqual(answer().team.map(r=>r.model),[back.model,front.model]);assert.equal(answer().peerCollaboration,undefined)
  assert.equal(answer().peerMessages,undefined);assert.ok(answer().team.every(r=>!r.rounds));await click(launch);assert.ok(!await exists(tab(-2)))
  await select(beta);await startMode(true);await send('P58_PEER_CANCEL_CHECK')
  await until(()=>state().busy&&answer()?.peerStatus==='reply'&&answer().peerMessages?.some(m=>m.kind==='question'&&m.status==='delivered'),'backend has received original question',90000)
  await click('#send[aria-label="停止任务"]');await until(()=>!state().busy,'stop all workers');assertStopped(answer())
  assert.equal(state().tasks.length,0);assert.equal(state().approval,undefined)
  console.log('P58 PEER UI OK');app.quit()
}
