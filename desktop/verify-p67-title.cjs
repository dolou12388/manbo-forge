// Actual Electron main/renderer/SDK fixture, synthetic profile and simulated
// Manbo title HTTP only. No real account, SDK or title model expenditures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({phase,win,db,state,action,update,js,click,until,wait,input,send,settled,answer,select,store,app,aid,bid,key,other,runtimeInfo})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const done='P67_TITLE_ANSWER_ONLY_SYNTHETIC'
  const original=global.fetch
  const requests=[],delayed=new Map()
  const complete=title=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title})}}]})
  const byTag=tag=>db.sessions.find(s=>s.messages[0]?.text?.startsWith(tag+' '))
  const owner=()=>db.sessions.find(s=>s.id===db.active)
  const titleFor=tag=>requests.find(r=>r.tag===tag)
  const release=(tag,title)=>delayed.get(tag)?.resolve(complete(title))
  const newChat=async(model)=>{
    await action('newChat')
    if(model)await action('model',model)
    update()
    const id=db.active
    await until(()=>js('document.querySelector(".breadcrumb strong")?.title==="新会话"'),'new title composer')
    return id
  }
  async function first(tag,text){
    await send(tag+' '+text)
    await settled(done)
    return owner().id
  }
  global.fetch=async(url,opt)=>{
    const u=new URL(url)
    if(u.origin==='https://api.github.com'){
      assert.ok(opt.credentials==='omit'&&!opt.headers.Authorization)
      return u.pathname.endsWith('/readme')?new Response('public fixture README'):Response.json({full_name:'sample/title',private:false,stargazers_count:0})
    }
    if(u.origin==='https://cn.bing.com')return new Response('<li class="b_algo"><h2><a href="https://example.org/">fixture</a></h2><p>public sample</p></li>')
    if(u.pathname==='/v1/models')return original(url,opt)
    assert.equal(phase,'p51-title','reopening MUST NOT request a title')
    assert.equal(u.href,'https://api.manbo.cloud/v1/chat/completions')
    assert.equal(opt.method,'POST');assert.equal(opt.redirect,'error')
    assert.equal(opt.headers.Authorization,'Bearer '+key)
    const body=JSON.parse(opt.body),firstRequest=JSON.parse(body.messages[1].content).firstRequest
    const tag=firstRequest.split(' ')[0]
    assert.equal(body.stream,false);assert.equal(body.max_tokens,80)
    assert.deepEqual(Object.keys(body),['model','stream','max_tokens','messages'])
    assert.deepEqual(body.messages.map(m=>m.role),['system','user'])
    assert.ok(firstRequest.length<=1200&&!JSON.stringify(body).includes(done)&&!JSON.stringify(body).includes('P51_ROOT_A_SENTINEL')&&!JSON.stringify(body).includes(key))
    assert.ok(!requests.some(r=>r.tag===tag),'one request per first completed turn')
    requests.push({tag,model:body.model,signal:opt.signal})
    if(tag==='P67_TITLE_SUCCESS')return complete('Orca 项目调研')
    if(tag==='P67_TITLE_BAD')return Response.json({choices:[{finish_reason:'stop',message:{content:'not strict json'}}]})
    if(['P67_TITLE_RENAME','P67_TITLE_SWITCH','P67_TITLE_OFF_PENDING','P67_TITLE_ACCOUNT','P67_TITLE_PAR_A','P67_TITLE_PAR_B','P67_TITLE_QUIT'].includes(tag)){
      return new Promise(resolve=>delayed.set(tag,{resolve,signal:opt.signal}))
    }
    throw Error('Unexpected title request '+tag)
  }
  if(phase==='p51-title-reopen'){
    assert.equal(state().autoSessionTitles,true)
    assert.equal(byTag('P67_TITLE_SUCCESS').title,'Orca 项目调研')
    assert.equal(byTag('P67_TITLE_RENAME').title,'用户手动改名')
    assert.ok(byTag('P67_TITLE_RENAME').titleCustomized)
    assert.equal(byTag('P67_TITLE_PRESET').title,'手动预设标题')
    assert.equal(byTag('P67_TITLE_PAR_A').title,'会话 A 的核心任务')
    assert.equal(byTag('P67_TITLE_PAR_B').title,'会话 B 的核心任务')
    assert.notEqual(byTag('P67_TITLE_QUIT').title,'退出后迟到标题')
    assert.equal(requests.length,0);assert.equal(runtimeInfo(),null);assert.ok(!state().tasks.length)
    assert.equal(db.sessions.find(s=>s.id===aid).title,'Alpha 既有会话')
    console.log('P67 TITLE REOPEN OK')
    app.quit();return
  }
  assert.equal(state().autoSessionTitles,false,'fixture opt-in required')
  await action('autoSessionTitles',true)
  await select(aid)
  await send('P67_TITLE_OLD existing conversation title unchanged')
  await settled(done)
  assert.equal(owner().title,'Alpha 既有会话');assert.equal(requests.length,0)

  await newChat('provider/demo-2(ultra)')
  const success=await first('P67_TITLE_SUCCESS','帮我评估 Orca 的架构、生态与适用场景')
  await until(()=>titleFor('P67_TITLE_SUCCESS')&&db.sessions.find(s=>s.id===success)?.title==='Orca 项目调研','automatic model title')
  assert.equal(titleFor('P67_TITLE_SUCCESS').model,'provider/demo-2(ultra)')
  await until(()=>js('document.querySelector(".breadcrumb strong")?.title==="Orca 项目调研"'),'renderer summary')
  await send('P67_TITLE_SECOND 后续追加任务')
  await settled(done);assert.equal(owner().title,'Orca 项目调研');assert.equal(requests.length,1)

  await newChat('demo-1')
  const renamed=await first('P67_TITLE_RENAME','整理桌面客户端界面的交互结构')
  await until(()=>delayed.has('P67_TITLE_RENAME'),'delayed title in flight')
  assert.ok(!state().tasks.length,'conversation usable while title is pending')
  await action('renameSession',{id:renamed,title:'用户手动改名'});update()
  assert.equal(delayed.get('P67_TITLE_RENAME').signal.aborted,true)
  release('P67_TITLE_RENAME','迟到模型标题');await wait(200)
  assert.equal(owner().title,'用户手动改名');assert.ok(owner().titleCustomized)
  await until(()=>js('document.querySelector(".breadcrumb strong")?.title==="用户手动改名"'),'manual title renderer')

  await newChat('demo-1');const preset=db.active
  await action('renameSession',{id:preset,title:'手动预设标题'});update()
  await first('P67_TITLE_PRESET','实现允许手动命名的会话');assert.equal(owner().title,'手动预设标题');assert.equal(requests.length,2)

  await newChat('demo-1');const bad=await first('P67_TITLE_BAD','模型格式错误时保留简洁标签')
  await until(()=>!!titleFor('P67_TITLE_BAD'),'invalid title call')
  await wait(100);assert.match(byTag('P67_TITLE_BAD').title,/P67_TITLE_BAD/)

  await newChat('demo-1');await first('P67_TITLE_SWITCH','切换模型时取消标题请求')
  await until(()=>delayed.has('P67_TITLE_SWITCH'),'title before model switch')
  const originalTitle=owner().title
  await action('model','provider/demo-2(ultra)');update();assert.ok(delayed.get('P67_TITLE_SWITCH').signal.aborted)
  release('P67_TITLE_SWITCH','模型切换后不应覆盖');await wait(100);assert.equal(owner().title,originalTitle)

  await newChat('demo-1');const firstParallel=await first('P67_TITLE_PAR_A','检查前端交互')
  await until(()=>delayed.has('P67_TITLE_PAR_A'),'pending A')
  await newChat('provider/demo-2(ultra)');const secondParallel=await first('P67_TITLE_PAR_B','验证 API 契约')
  await until(()=>delayed.has('P67_TITLE_PAR_B'),'pending B')
  assert.equal(titleFor('P67_TITLE_PAR_A').model,'demo-1')
  assert.equal(titleFor('P67_TITLE_PAR_B').model,'provider/demo-2(ultra)')
  release('P67_TITLE_PAR_B','会话 B 的核心任务')
  release('P67_TITLE_PAR_A','会话 A 的核心任务')
  await until(()=>db.sessions.find(s=>s.id===firstParallel)?.title==='会话 A 的核心任务'&&db.sessions.find(s=>s.id===secondParallel)?.title==='会话 B 的核心任务','out of order titles exact owner')
  assert.equal(owner().id,secondParallel)

  await newChat('demo-1')
  await first('P67_TITLE_OFF_PENDING','关闭自动命名取消在途标题')
  await until(()=>delayed.has('P67_TITLE_OFF_PENDING'),'title before opt out')
  const offFallback=owner().title
  await action('autoSessionTitles',false)
  assert.ok(delayed.get('P67_TITLE_OFF_PENDING').signal.aborted)
  release('P67_TITLE_OFF_PENDING','关闭后不应覆盖');await wait(100);assert.equal(owner().title,offFallback)
  const beforeOff=requests.length
  await newChat('demo-1');await first('P67_TITLE_OFF','已关闭自动命名');assert.equal(requests.length,beforeOff)
  await action('autoSessionTitles',true)

  await newChat('demo-1');await send('P67_TITLE_FAIL 模型失败不生成标题')
  await until(()=>!state().busy,'failed first turn');assert.equal(answer().runState,'failed')
  assert.equal(requests.length,beforeOff)
  await newChat('demo-1')
  await send('P67_TITLE_STOP 停止首轮不生成标题')
  await until(()=>!!state().busy,'stop task admitted')
  await action('stopTask',{id:db.active,runId:answer().turnId})
  await until(()=>!state().busy,'stop settled')
  assert.equal(answer().runState,'interrupted');assert.equal(requests.length,beforeOff)

  await newChat('demo-1')
  await action('lookup',{name:'github_lookup',query:'sample/title'})
  assert.equal(owner().title,'sample/title');assert.equal(runtimeInfo(),null);assert.equal(requests.length,beforeOff)
  await newChat('demo-1')
  await action('lookup',{name:'web_search',query:'public',engine:'bing'})
  assert.equal(owner().title,'public');assert.equal(runtimeInfo(),null);assert.equal(requests.length,beforeOff)

  await newChat('demo-1');const priorAccount=await first('P67_TITLE_ACCOUNT','切换账号时保持会话标题归属')
  await until(()=>delayed.has('P67_TITLE_ACCOUNT'),'title before account switch')
  const accountFallback=owner().title
  await action('logout');assert.ok(delayed.get('P67_TITLE_ACCOUNT').signal.aborted)
  await action('login',other)
  release('P67_TITLE_ACCOUNT','另一个账号不应收到');await wait(120)
  assert.ok(!db.sessions.some(s=>s.id===priorAccount))
  await action('logout');await action('login',key);update()
  assert.equal(db.sessions.find(s=>s.id===priorAccount).title,accountFallback)

  await newChat('demo-1');await first('P67_TITLE_QUIT','退出时取消在途命名')
  await until(()=>delayed.has('P67_TITLE_QUIT'),'title before quit')
  assert.equal(requests.length,9,'exactly one request per eligible successful first conversation')
  console.log('P67 TITLE NATIVE OK: same model, bounded input, manual rename, model/identity switch, simultaneous owner scope, disabled/failed/stopped/direct/old no title, quit')
  // The late title is deliberately delivered after abort to exercised quit
  // cancellation; no snapshot or title prompt should be replayed on reopen.
  delayed.get('P67_TITLE_QUIT').signal.addEventListener('abort',()=>release('P67_TITLE_QUIT','退出后迟到标题'),{once:true})
  app.quit()
}
