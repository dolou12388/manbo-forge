const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict')
const {safeStorage}=require('electron')
module.exports=async({win,db,store,action,update,state,app,autoRefresh})=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const js=code=>win.webContents.executeJavaScript(code)
  async function until(fn){
    for(let i=0;i<180;i++){if(await fn())return;if(i===25||i===75)console.log(String(fn),await js("document.querySelector('.toast')?.textContent || document.querySelector('.error')?.textContent || 'waiting'"));await wait(250)}
    throw Error('UI timed out')
  }
  const shot=async name=>{if(process.env.MANBO_P2_TEST==="1")return
    await wait(450)
    fs.writeFileSync(path.join(process.cwd(),name+'.png'),(await win.webContents.capturePage()).toPNG())
  }
  await until(()=>js('!!document.querySelector(".login")'))
  await shot('login-test')
  await js('document.querySelector("#manual").click()')
  await until(()=>js('!!document.querySelector(".envlogin")'))
  await js('document.querySelector(".envlogin").click()')
  await until(()=>js('!!document.querySelector("#new")'))
  await shot('home-test')
  if(process.env.MANBO_P2_TEST==='1'){
    await js('document.querySelector("#wallet").click()')
    await until(()=>js('!!document.querySelector(".wallet section b")'))
    assert.ok(state().bill.balance)
    console.log('LIVE KEY BILLING OK')
    await action('logout')
    update()
    const {shell}=require('electron')
    let launched=false,rotated=false,revoked=false
    shell.openExternal=async url=>{assert.equal(url,'https://manbo.cloud/api/agent/authorize');launched=true}
    const auth=n=>({access_token:'mba_'+String(n).repeat(52),refresh_token:String(n).repeat(52),expires_in:1800,user_id:128,username:'测试账号'})
    global.fetch=async(url,opt)=>{
      const path=new URL(url).pathname
      if(path==='/api/agent/device')return Response.json({device_code:'a'.repeat(52),user_code:'ABCDE23456'})
      if(path==='/api/agent/exchange')return Response.json(auth(1))
      if(path==='/v1/models')return Response.json({data:[{id:'demo'}]})
      if(path==='/api/agent/refresh'){rotated=JSON.parse(opt.body).refresh===auth(1).refresh_token;return Response.json(auth(2))}
      if(path==='/api/agent/revoke'){revoked=JSON.parse(opt.body).refresh===auth(2).refresh_token;return Response.json({revoked:true})}
      if(path==='/api/agent/billing')return Response.json({quota:500000,used_quota:10000,items:[{created_at:1800000000,model_name:'demo',quota:10000,prompt_tokens:10,completion_tokens:11}],quota_per_unit:500000,quota_display_type:'CNY',usd_exchange_rate:1})
      throw Error('unexpected path')
    }
    await until(()=>js('!!document.querySelector("#browser")'))
    await js('document.querySelector("#browser").click()')
    await until(()=>js('!!document.querySelector(".paircode")'))
    assert.ok(launched)
    assert.ok(!JSON.stringify(state()).includes('a'.repeat(52)))
    await until(()=>js('!!document.querySelector("#wallet")'))
    assert.equal(db.profile,'user-128')
    db.account.expires=Date.now()+5000
    await autoRefresh()
    assert.ok(rotated)
    await js('document.querySelector("#wallet").click()')
    await until(()=>js('!!document.querySelector(".ledger td")'))
    assert.equal(state().bill.balance,'¥1.00')
    assert.ok(!JSON.stringify(state()).includes(auth(2).refresh_token))
    await action('logout')
    assert.ok(revoked&&!db.key)
    console.log('SIMULATED DEVICE LOGIN ROTATION BILLING LOGOUT OK')
    app.exit(0)
    return
  }
  const s=db.sessions[0]
  await js('document.querySelector("#model").click()')
  await wait(100)
  await js('document.querySelector(".menu section button:nth-child(2)").click()')
  await until(()=>s.model===db.models[1])
  await action('model','deepseek-v4-flash')
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(app.getPath('temp'),'manbo-verify-')))
  s.root=dir
  await action('new')
  assert.equal(db.sessions[0].root,dir)
  await action('select',s.id)
  update()
  console.log('LOGIN MODEL SESSIONS OK')
  const text='Please use write_file to create hello.txt containing exactly MANBO_OK. Then use run_terminal to run exactly Get-Content .\\hello.txt. Do not use other tools. Reply with the result.'
  await action('send',text)
  update()
  let approved=0
  await until(async()=>{
    const a=state().approval
    if(!a)return !state().busy
    await wait(300)
    if(a.kind==='file'&&a.title==='hello.txt'&&!approved){
      await shot('approval-test')
      approved=1
      await js('document.querySelector("#allow").click()')
    }else{
      if(a.kind==='shell')approved=2
      await js('document.querySelector("#deny").click()')
    }
    return false
  })
  const m=s.messages.at(-1)
  console.log('TASK',approved,m.error||'complete',m.tools.map(t=>t.status))
  assert.equal(approved,2)
  assert.equal(fs.readFileSync(path.join(dir,'hello.txt'),'utf8').trim(),'MANBO_OK')
  assert.ok(m.tools.some(t=>t.name==='run_terminal'&&t.status==='已拒绝'))
  assert.equal(fs.readFileSync(path.join(store,'sessions.dat')).includes(db.key),false)
  await shot('thread-test')
  await action('send','I now explicitly want to run a new command. Use run_terminal once to execute exactly Get-Content hello.txt and reply with the content. No other tools.')
  update()
  await until(async()=>{
    const a=state().approval
    if(!a)return !state().busy
    await wait(250)
    const ok=a.kind==='shell' && /^Get-Content +(?:-Path +|-LiteralPath +)?["']?(?:\.[\\/])?hello\.txt["']?$/i.test(a.detail.trim())
    console.log('Shell match',ok)
    await js(ok?'document.querySelector("#allow").click()':'document.querySelector("#deny").click()')
    return false
  })
  console.log('Second task',s.messages.at(-1).error,s.messages.at(-1).tools.map(t=>[t.name,t.status]))
  assert.ok(s.messages.at(-1).tools.some(t=>t.output?.includes('MANBO_OK')))
  await wait(800)
  const restored=JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(path.join(store,'sessions.dat')))).result)
  assert.equal(restored.active,s.id)
  assert.equal(restored.sessions[0].root,dir)
  assert.equal(restored.sessions[0].model,s.model)
  assert.equal(restored.sessions[0].messages.length,4)
  assert.equal(restored.key===db.key,true)
  console.log('APPROVED POWERSHELL AND ENCRYPTED RESTORE OK')
  await action('logout')
  console.log('PASS')
  app.exit(0)
}



