const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {shell,safeStorage}=require('electron')
module.exports=async({win,db,store,action,update,state,app,autoRefresh})=>{
  assert.match(path.basename(store),/^manbo-test-/)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const js=code=>win.webContents.executeJavaScript(code)
  async function until(fn,label){
    for(let i=0;i<100;i++){if(await fn())return;await wait(150)}
    throw Error('offline UI timeout: '+label)
  }
  let id=101,version=1,models=[],revoked=[],opened=0,failRevoke=false,slowRefresh=false,startedRefresh,failKeyBill=false
  const localDay=offset=>{const d=new Date();d.setDate(d.getDate()-offset);d.setHours(12,0,0,0);return {seconds:Math.floor(d.getTime()/1000),key:[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}}
  const aDay=localDay(2),bDay=localDay(3),keyDay=localDay(4),unknownDay=localDay(1)
  let posted=0,ref,credited=false,shop='https://8.8.8.8/store-v1'
  const shops=[]
  const billingCalls=[]
  const issued=()=>({access_token:'mba_'+String(version).repeat(52),refresh_token:String(version+1).repeat(52),expires_in:1800,user_id:id,username:'fixture-'+id})
  const auth=()=>issued().access_token
  const key='offline-fixture-key';const keyId='key-'+require('node:crypto').createHash('sha256').update(key).digest('hex')
  shell.openExternal=async url=>{
    if(url==='https://manbo.cloud/api/agent/authorize'){opened++;return}
    assert.equal(url,shop);shops.push(url)
  }
  global.fetch=async(url,opt)=>{
    assert.equal(new URL(url).origin,'https://api.manbo.cloud')
    assert.equal(opt.redirect,'error')
    const route=new URL(url).pathname
    const header=opt.headers.Authorization
    const body=opt.body?JSON.parse(opt.body):{}
    if(route==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(route==='/api/agent/exchange'){assert.equal(body.device,'D'.repeat(52));return Response.json(issued())}
    if(route==='/v1/models'){
      assert.ok(header==='Bearer '+auth()||header==='Bearer '+key)
      return Response.json({success:true,data:models})
    }
    if(route==='/api/agent/refresh'){
      assert.equal(body.refresh,issued().refresh_token)
      if(slowRefresh){startedRefresh();await wait(300)}
      version++
      return Response.json(issued())
    }
    if(route==='/api/agent/revoke'){
      assert.equal(body.refresh,issued().refresh_token)
      revoked.push(id)
      return Response.json({revoked:!failRevoke})
    }
    if(route==='/api/agent/wallet'||route==='/api/agent/gifts'){
      assert.equal(header,'Bearer '+auth())
      if(id===101)return new Response('',{status:404})
      if(route.endsWith('/gifts'))return Response.json({total:0,recent:[]})
      return Response.json({user_id:id,enable_redemption:true,allow_redeem:id!==303,topup_link:shop,quota:credited?1500000:500000})
    }
    if(route.startsWith('/api/agent/redeem')){
      assert.equal(header,'Bearer '+auth())
      assert.equal(body.user_id,202)
      if(route.endsWith('/redeem')){
        assert.equal(body.key,'c'.repeat(32))
        ref=body.request_id;posted++
        throw Error('simulated lost response')
      }
      assert.equal(route,'/api/agent/redeem/receipt')
      assert.deepEqual(body,{user_id:id,request_id:ref})
      credited=true
      return Response.json({...body,state:'credited',quota:1000000,created_at:bDay.seconds})
    }
    if(route==='/api/agent/billing'){
      assert.equal(header,'Bearer '+auth())
      billingCalls.push('account-'+id)
      const items=id===101?[{created_at:aDay.seconds,model_name:'allowed-chat',quota:10000,prompt_tokens:10,completion_tokens:11,content:'synthetic raw private log'}, {created_at:aDay.seconds+10,model_name:'allowed-chat',quota:20000,prompt_tokens:20,completion_tokens:21}]:[{created_at:bDay.seconds,model_name:'allowed-chat',quota:50000,prompt_tokens:70,completion_tokens:8}]
      return Response.json({quota:500000,used_quota:10000,items,quota_per_unit:500000,quota_display_type:'CNY',usd_exchange_rate:1})
    }
    if(route==='/api/usage/token/'){
      assert.equal(header,'Bearer '+key);billingCalls.push('key-usage');return Response.json({success:true,data:{total_available:500000,total_used:40000,unlimited_quota:false}})
    }
    if(route==='/api/log/token'){
      assert.equal(header,'Bearer '+key);billingCalls.push('key-logs')
      if(failKeyBill)return new Response('{}',{status:403})
      return Response.json({success:true,data:[{type:2,created_at:keyDay.seconds,model_name:'allowed-chat',quota:40000,prompt_tokens:90,completion_tokens:12},{type:1,created_at:aDay.seconds,model_name:'excluded-non-consumption',quota:900000,prompt_tokens:500,completion_tokens:500}]})
    }
    if(route==='/api/status'){
      assert.equal(header,undefined);billingCalls.push('status');return Response.json({success:true,data:{quota_per_unit:500000,quota_display_type:'CNY',usd_exchange_rate:1}})
    }
    throw Error('offline test rejected unexpected endpoint')
  }
  async function browserSignIn(){
    await until(()=>js('!!document.querySelector("#browser")'),'login')
    await js('document.querySelector("#browser").click()')
    await until(()=>js('!!document.querySelector(".paircode")'),'pair code')
    assert.ok(!JSON.stringify(state()).includes('D'.repeat(52)))
    await until(()=>js('!!document.querySelector("#wallet")'),'signed in')
    assert.equal(db.profile,'user-'+id)
    assert.equal(state().account,'fixture-'+id)
    assert.ok(!JSON.stringify(state()).includes(issued().refresh_token))
    assert.ok(!JSON.stringify(state()).includes(auth()))
  }
  async function wallet(){
    await js('document.querySelector("#wallet").click()')
    await until(()=>js('!!document.querySelector("#usage-open")'),'account menu')
    await js('document.querySelector("#usage-open").click()')
    await until(()=>js('!!document.querySelector(".wallet section b")'),'billing')
    assert.equal(state().bill.balance,'¥1.00')
    const sample=state().bill.usage,account=!!db.account,day=account?(id===101?aDay:bDay):keyDay,prior=account?(id===101?bDay:aDay):aDay
    assert.equal(sample.scope,account?'account':'key')
    assert.equal(sample.rows.length,account&&id===101?2:1)
    assert.ok(!JSON.stringify(state().bill).includes('synthetic raw private log'));assert.ok(!JSON.stringify(sample).includes('model'))
    assert.ok(!JSON.stringify(state().bill).includes('excluded-non-consumption'))
    const cell='[data-usage-day="'+day.key+'"]',unknown='[data-usage-day="'+unknownDay.key+'"]',foreign='[data-usage-day="'+prior.key+'"]'
    await until(()=>js('!!document.querySelector('+JSON.stringify(cell)+')'),'actual day from billing response')
    assert.equal(await js('document.querySelector('+JSON.stringify(cell)+').classList.contains("unknown")'),false)
    assert.equal(await js('document.querySelector('+JSON.stringify(foreign)+').classList.contains("unknown")'),true)
    assert.equal(await js('document.querySelector('+JSON.stringify(unknown)+').classList.contains("unknown")'),true)
    await js('document.querySelector('+JSON.stringify(cell)+').click()')
    const expected=account?(id===101?['30 / 32','62','¥0.06']:['70 / 8','78','¥0.10']):['90 / 12','102','¥0.08']
    await until(()=>js('document.querySelector("#usage-day-detail")?.innerText.includes('+JSON.stringify(expected[2])+')'),'exact aggregated fee')
    for(const value of expected)assert.ok(await js('document.querySelector("#usage-day-detail").innerText.includes('+JSON.stringify(value)+')'))
    await js('document.querySelector('+JSON.stringify(unknown)+').click()')
    await until(()=>js('document.querySelector("#usage-day-detail")?.innerText.includes("不代表零使用")'),'unknown day represents uncertainty not zero')
    assert.ok(await js('document.querySelector(".usage-hm-note").innerText.includes("30 条")'))
    assert.equal(await js('document.querySelectorAll(".ledger tbody tr").length'),sample.rows.length)
  }
  async function logout(){
    await js('document.querySelector(".wallet footer button").click()')
    await until(()=>js('!!document.querySelector("#browser")'),'logout')
    assert.equal(db.key,'')
    assert.equal(state().sessions.length,0)
    assert.ok(!state().bill,'logout clears previous account billing data')
  }
  await browserSignIn()
  assert.equal(opened,1)
  assert.equal(state().models.length,0)
  assert.match(state().warning,/分组未返回模型/)
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await assert.rejects(action('send','must not launch a task'),/分组未返回模型/)
  await wallet()
  console.log('EMPTY CATALOGUE ACCOUNT LOGIN, BILLING, SEND BLOCK OK')
  await js('document.querySelector(".wallet h2 button[title=关闭]").click()')
  models=[{id:'allowed-chat'},{id:'provider/chat(ultra)'},{id:'gpt-image-2'}]
  await js('document.querySelector("#model").click()')
  await until(()=>js('!!document.querySelector(".menu button[title=刷新模型]")'),'model refresh button')
  await js('document.querySelector(".menu button[title=刷新模型]").click()')
  await until(()=>state().models.length===2,'catalogue refreshed')
  assert.equal(state().warning,'')
  assert.equal(db.sessions[0].model,'allowed-chat')
  await action('new');db.sessions[0].title='A-only-fixture';update()
  const aId=db.active
  win.webContents.setBackgroundThrottling(false)
  const shot=async name=>{
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    await wait(350)
    const image=await win.webContents.capturePage()
    fs.writeFileSync(path.join(store,name+'.png'),image.resize({width:950}).toPNG())
  }
  const picker=require('electron').dialog,originalPicker=picker.showOpenDialog
  const directory=fs.mkdtempSync(path.join(path.dirname(store),'member-project-'))
  picker.showOpenDialog=async()=>({filePaths:[directory]})
  try{await action('addProject');update()}finally{picker.showOpenDialog=originalPicker}
  await until(()=>js(`!!document.querySelector('.project-row [title="添加常驻成员"]')`),'project add button')
  const projectId=state().projects.find(p=>p.root===directory).id
  const base={scope:state().rendererScope,projectId,model:'allowed-chat',capability:'',soul:'',effort:'default',permission:'default',skills:[],facts:[],note:''}
  await js(`document.querySelector('.project-row [title="添加常驻成员"]').click()`)
  await until(()=>js('!!document.querySelector(".member-editor input")'),'member dialog')
  await js('document.querySelector(".member-editor input").focus()')
  await win.webContents.insertText('Alpha')
  await shot('member-editor')
  await js('document.querySelector(".member-editor form").requestSubmit()')
  await until(()=>state().member?.name==='Alpha'&&!db.sessions.find(s=>s.id===db.active).messages.length,'create home')
  await until(()=>js(`!!document.querySelector('.member-group [title="新建成员会话"]')`),'member actions')
  const alpha=state().member
  await js(`document.querySelector('.member-group [title="新建成员会话"]').click()`)
  await until(()=>js('document.querySelectorAll(".member-group .chat-row").length===2'),'second chat')
  await action('memberEdit',{...base,...alpha,soul:'fixture-private',note:'fixture-memory'})
  await assert.rejects(action('memberEdit',{...base,...alpha}))
  await action('memberCreate',{...base,name:'Beta',model:'provider/chat(ultra)'})
  const beta=state().member
  await action('memberChat',{...base,id:beta.id,revision:beta.revision})
  assert.equal(state().member.soul,'')
  assert.equal(state().member.facts.length,0)
  assert.equal(db.sessions.filter(s=>s.agentId).length,4)
  update()
  await until(()=>js('document.querySelectorAll(".member-group").length===2'),'two visible agents')
  await shot('member-project')
  const homes=await require('./read-fixture-session.cjs')(store,safeStorage)
  assert.equal(homes.agentHomes.length,2)
  assert.equal(homes.agentHomes[0].soul,'fixture-private')
  const backup=fs.readdirSync(store).find(n=>n.startsWith('sessions.dat.pre-homes-'))
  assert.match(backup,/^sessions\.dat\.pre-homes-[a-f0-9-]{36}$/)
  const {sessionArchive}=await import('./session-archive.mjs')
  const old=await sessionArchive({record:path.join(store,backup,'sessions.dat'),safeStorage,readOnly:true}).read()
  assert.equal(old.agentHomes,undefined)
  assert.ok(old.sessions.some(s=>s.id===aId))
  await action('select',aId);update()
  console.log('MEMBER HOMES, INDEPENDENT CHATS, EDIT CONFLICT AND ENCRYPTED BACKUP OK')
  db.account.expires=Date.now()+1000
  await autoRefresh()
  assert.equal(version,2)
  assert.equal(db.account.refresh,issued().refresh_token)
  await wallet()
  await logout()
  assert.deepEqual(revoked,[101])
  console.log('CATALOGUE REFRESH, ROTATION, CONFIRMED LOGOUT OK')

  id=202;version=4
  await browserSignIn()
  assert.deepEqual(state().agentHomes,[])
  assert.equal(state().member,null)
  assert.ok(state().sessions.every(s=>s.title!=='A-only-fixture'&&s.id!==aId))
  await wallet()
  const {dialog}=require('electron'),show=dialog.showMessageBox
  let scope=state().rendererScope
  try{
    shop='https://8.8.8.8/store-v2'
    await action('shop',{scope});assert.deepEqual(shops,[shop])
    shop='';await assert.rejects(action('shop',{scope}),/商城地址暂不可用/)
    assert.equal(shops.length,1)
    dialog.showMessageBox=async()=>({response:0})
    await action('redeem',{scope,code:'c'.repeat(32)})
    assert.equal(posted,0);assert.ok(!db.walletRequests?.[db.profile])
    dialog.showMessageBox=async(_,options)=>{
      assert.ok(options.message.includes('fixture-202'))
      assert.equal(options.defaultId,0)
      return {response:1}
    }
    await action('redeem',{scope,code:'c'.repeat(32)})
    assert.equal(state().bill.checking,true)
    assert.equal(state().bill.result.state,'unknown')
    assert.equal(db.walletRequests[db.profile],ref)
    assert.equal(state().bill.pendingReceipt,ref)
    const disk=await require('./read-fixture-session.cjs')(store,safeStorage)
    assert.equal(disk.walletRequests[db.profile],ref)
    assert.ok(!JSON.stringify(disk).includes('c'.repeat(32)))
    assert.ok(!JSON.stringify(db).includes('c'.repeat(32)))
    await logout()
    id=303;version=6;await browserSignIn();await wallet()
    assert.equal(state().bill.checking,false);assert.equal(state().bill.pendingReceipt,null)
    assert.equal(state().bill.wallet.allowed,false)
    assert.ok(!JSON.stringify(state()).includes(ref))
    await assert.rejects(action('receipt',{scope}),/请刷新当前账号账单/)
    await assert.rejects(action('redeem',{scope:state().rendererScope,code:'c'.repeat(32)}),/授权和兑换码/)
    await logout()
    id=202;version=4;await browserSignIn();await wallet();scope=state().rendererScope
    assert.equal(state().bill.checking,true);assert.equal(state().bill.pendingReceipt,ref)
    await action('receipt',{scope})
    assert.equal(state().bill.balance,'¥3.00')
    assert.equal(state().bill.result.text,'已到账 ¥2.00')
    assert.equal(state().bill.checking,false)
    assert.equal(state().bill.pendingReceipt,null)
    assert.equal(posted,1)
    console.log('OFFLINE ACCOUNT CONFIRMATION, LIVE CONFIG SHOP REFRESH, GRANT ISOLATION, ENCRYPTED RECEIPT RECOVERY AND BALANCE OK')
  }finally{dialog.showMessageBox=show}
  failRevoke=true
  await logout()
  assert.match(state().warning,/远程撤销失败/)
  assert.deepEqual(revoked,[101,202,303,202])
  console.log('SECOND ACCOUNT ISOLATION, UNCONFIRMED REVOKE WARNING OK')

  await js('document.querySelector("#manual").click()')
  await until(()=>js('!!document.querySelector(".envlogin")'),'synthetic key option')
  await js('document.querySelector(".envlogin").click()')
  await until(()=>js('!!document.querySelector("#wallet")'),'key login')
  assert.equal(db.profile,keyId)
  assert.ok(state().sessions.every(s=>s.title!=='A-only-fixture'))
  await wallet();assert.ok(billingCalls.includes('account-101')&&billingCalls.includes('account-202')&&billingCalls.includes('key-usage')&&billingCalls.includes('key-logs'))
  failKeyBill=true
  await js('document.querySelector(".wallet h2 button[title=刷新账单]").click()')
  await until(()=>js('!!document.querySelector(".usage-hm-unavailable")||!!document.querySelector(".wallet .error")'),'key billing authorization refused')
  assert.equal(await js('!!document.querySelector("[data-usage-day]")'),false,'do not display stale calendar on refused key billing')
  failKeyBill=false
  console.log('ACTUAL ACCOUNT AND API KEY USAGE CALENDAR, DISTINCT SAMPLES, UNKNOWN DAYS, BALANCE AND REFUSED KEY OK')
  const record=path.join(store,'sessions.dat')
  // Only inspect this isolated synthetic file, never the installed app's data.
  const encrypted=fs.readFileSync(record)
  assert.equal(encrypted.includes(Buffer.from(key)),false)
  const restored=await require('./read-fixture-session.cjs')(store,safeStorage)
  assert.equal(restored.profile,keyId)
  assert.ok(restored.profiles['user-101'].sessions.some(s=>s.id===aId))
  assert.equal(restored.key,key)
  await action('logout');update()
  console.log('ISOLATED SAFE STORAGE AND KEY PROFILE OK')

  // Normal close during rotation: app should wait for the successful
  // response and its encrypted save rather than lose the new refresh.
  id=101;version=7;failRevoke=false
  await browserSignIn()
  assert.ok(state().sessions.some(s=>s.id===aId&&s.title==='A-only-fixture'))
  assert.equal(state().agentHomes.length,2)
  slowRefresh=true
  db.account.expires=Date.now()+1000
  let start
  const inFlight=new Promise(r=>{start=r})
  startedRefresh=start
  app.once('will-quit',()=>{
    try{
      assert.equal(version,8)
      assert.equal(db.account.refresh,issued().refresh_token)
      assert.equal(fs.readFileSync(record).includes(Buffer.from(issued().refresh_token)),false)
      console.log('NORMAL QUIT WAITS FOR ROTATION AND ENCRYPTED SAVE OK')
      console.log('MANBO OFFLINE ACCOUNT UI PASS')
    }catch(e){console.error('MANBO OFFLINE ACCOUNT UI FAIL: '+e.message);process.exit(1)}
  })
  const pending=autoRefresh()
  await inFlight
  app.quit()
  await pending
}
