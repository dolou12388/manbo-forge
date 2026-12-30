// Imported only by the synthetic P51 test harness; never run against a real profile.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({phase,win,db,state,action,update,js,click,until,wait,input,send,settled,answer,select,store,app,aid,key,other})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const front='界面设计师',back='服务端工程师',renamed='交互设计研究员',fc='前端界面设计、组件与交互',bc='后端接口、数据库与业务逻辑'
  const modelA='demo-1',modelB='provider/demo-2(ultra)'
  const val=sel=>js('document.querySelector('+JSON.stringify(sel)+')?.value')
  const has=sel=>js('!!document.querySelector('+JSON.stringify(sel)+')')
  const text=sel=>js('document.querySelector('+JSON.stringify(sel)+')?.textContent||""')
  const prof=name=>state().agentProfiles.find(p=>p.name===name),attr=(a,id)=>'[data-agent-'+a+'="'+id+'"]'
  const setOption=(sel,value)=>js('(()=>{const el=document.querySelector('+JSON.stringify(sel)+');if(![...el.options].some(o=>o.value==='+JSON.stringify(value)+'&&!o.disabled))throw Error("missing available option");el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("change",{bubbles:true}));})()')
  const noteCount=()=>db.sessions.find(s=>s.id===aid).messages.length
  async function create(name,model,capability){await click('#agent-add');await input('#agent-name',name);await setOption('#agent-model',model);await input('#agent-capability',capability);await click('#agent-save');await until(()=>prof(name)?.capability===capability,'save profile '+name)}
  async function snap(name,selector,width=1190,height=820){
    win.setSize(width,height);await wait(210)
    await js('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"center"})')
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(180)
    const layout=await js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');const b=e.getBoundingClientRect(), c=e.closest(".pref-scroll");return {width:innerWidth,left:b.left,right:b.right,scroll:c?c.scrollWidth-c.clientWidth:document.documentElement.scrollWidth-innerWidth}})()')
    assert.ok(layout.left>=0&&layout.right<=layout.width+2&&layout.scroll<=2,JSON.stringify(layout))
    const img=await win.webContents.capturePage();assert.ok(img.getSize().width>500);fs.writeFileSync(path.join(store,'p58-'+name+'.png'),img.toPNG())
  }
  async function ready(){await until(()=>has('#team-mode'),'signed-in conversation');if(db.active!==aid)await select(aid)}
  await ready()
  if(phase==='p51-roster-reopen'){
    assert.equal(state().agentProfiles.length,1);assert.equal(prof(renamed).model,modelA)
    assert.equal(await has('.team-chip'),false)
    await action('logout');update();await action('login',other);update()
    assert.equal(state().agentProfiles.length,0,'account isolation')
    await action('logout');update();await action('login',key);update();await ready()
    assert.equal(state().agentProfiles.length,1);assert.equal(prof(renamed).capability,'交互研究与设计')
    await click('.answer:last-child .tw-launch');await click('.answer:last-child [data-member="0"]')
    assert.ok((await text('.answer:last-child .tw-pane')).includes(bc));await click('.answer:last-child [data-member="1"]')
    assert.ok((await text('.answer:last-child .tw-pane')).includes(fc));assert.ok((await text('.answer:last-child .tw-tabs')).includes(front))
    await snap('dispatch-history','.answer:last-child .tw-shell')
    console.log('P58 ROSTER REOPEN OK');app.quit();return
  }
  assert.equal(phase,'p51-roster');assert.deepEqual(state().agentProfiles,[])
  const original=noteCount()
  await click('#team-mode');await click('#team-quick-settings');await create(front,modelA,fc);await create(back,modelB,bc)
  const fi=prof(front).id,bi=prof(back).id
  await click(attr('enabled',bi));await until(()=>!prof(back).enabled,'disable member')
  await click('#auto-enable');assert.equal(await val('#auto-route'),'roster')
  assert.ok(!(await text('#auto-pool')).includes(back))
  await click(attr('enabled',bi));await until(()=>prof(back).enabled,'enable member');assert.ok((await text('#auto-pool')).includes(back))
  // Available-model changes cannot silently substitute another provider.
  const all=db.models;db.models=all.filter(m=>m!==modelB);update()
  await until(async()=>!(await text('#auto-pool')).includes(back),'user-visible retired model')
  assert.ok((await text(attr('id',bi))).includes('模型不可用'));db.models=all;update();await until(async()=>(await text('#auto-pool')).includes(back),'model restored')
  await click('#team-enable');await setOption('select[aria-label="助手 1 成员"]',fi);await setOption('select[aria-label="助手 2 成员"]',bi)
  assert.equal(await has('.pref-assistant select[aria-label="助手 1 模型"]'),false)
  await click('#auto-enable');await setOption('#auto-limit','2')
  await snap('roster-settings','.ar-settings')
  await click(attr('edit',fi));await snap('roster-editor','#agent-editor',780,650)
  await input('#agent-name',back);assert.equal(await js('document.querySelector("#agent-save").disabled'),true)
  await input('#agent-name',front);await click('#agent-save');await until(async()=>!await has('#agent-editor'),'saved duplicate correction')
  assert.equal(await val('#auto-route'),'roster','capability-based dispatch remains selected')
  await click('#settings-back');assert.equal(await text('#team-mode'),'自动子代理');assert.match(await text('.team-chip'),/最多 2 名助手.*额外计费/)
  assert.equal(noteCount(),original);assert.equal(state().tasks.length,0,'editing does not create a model turn')
  await send('P58_ROUTE_FRONT_BACK');await settled('P58_ROUTE_MERGED')
  assert.deepEqual(answer().team.map(p=>[p.agentId,p.name,p.model,p.capability,p.task,p.result]),[
    [bi,back,modelB,bc,'检查后端接口','P58_BACK_OK'],[fi,front,modelA,fc,'检查前端界面','P58_FRONT_OK']])
  assert.equal(await has('.team-chip'),false,'next-turn opt-in consumed')
  await click('#team-mode');await click('#team-quick-settings');await click(attr('edit',fi));await input('#agent-name',renamed);await input('#agent-capability','交互研究与设计');await click('#agent-save')
  await until(()=>prof(renamed)?.id===fi,'rename preserved id')
  await click(attr('remove',bi));await click('#agent-delete-confirm');await until(()=>!prof(back),'delete')
  await click('#settings-back');assert.equal(answer().team[0].name,back);assert.equal(answer().team[1].capability,fc)
  console.log('P58 ROSTER UI OK');app.quit()
}
