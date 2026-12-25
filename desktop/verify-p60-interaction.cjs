const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),dns=require('node:dns/promises')
const {BrowserWindow,dialog}=require('electron')
module.exports=async({win,db,state,action,update,js,click,until,wait,send,settled,answer,select,store,app,aid,bid,cid})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const wire=[]
  const server=http.createServer((req,res)=>{
    wire.push(req.url)
    assert.equal(req.method,'GET');assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined)
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
    res.end(req.url==='/contract'?'<title>Contract</title><h1>P60_PUBLIC_CONTRACT_CONTENT</h1>':'<title>Guide</title><h1>P60_PUBLIC_FIXTURE_CONTENT</h1><a href="/contract">Contract</a><script>throw Error("not run")</script>')
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origDns=dns.lookup,origReq=http.request,origShow=BrowserWindow.prototype.show,origFocus=BrowserWindow.prototype.focus,origConfirm=dialog.showMessageBox
  const port=server.address().port
  dns.lookup=async(host)=>{assert.equal(host,'guide.example.org');return [{address:'93.184.216.34',family:4}]}
  http.request=(url,opt,cb)=>{
    assert.equal(url.hostname,'guide.example.org')
    opt.lookup(url.hostname,{},(err,address,family)=>{assert.equal(err,null);assert.equal(address,'93.184.216.34');assert.equal(family,4)})
    const redirected=new URL('http://127.0.0.1:'+port);redirected.pathname=url.pathname;redirected.search=url.search
    return origReq.call(http,redirected,{method:opt.method,agent:false,signal:opt.signal,headers:opt.headers},cb)
  }
  BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){}
  const a=()=>state().interaction.browser
  async function approve(allow,expectTitle,expectDetail,kind='browser'){
    await until(()=>state().approval?.kind===kind,kind+' approval')
    const x=state().approval
    assert.equal(x.title,expectTitle)
    if(expectDetail)assert.match(x.detail,expectDetail)
    assert.match(x.policyReason,/逐项/)
    await until(()=>js('!!document.querySelector("#allow")'),'visible approval')
    const body=await js('document.querySelector("[role=dialog]")?.textContent||""')
    assert.match(body,kind==='browser'?/浏览器|网页/:/电脑|窗口/)
    await click(allow?'#allow':'#deny')
    await until(()=>state().approval?.id!==x.id,'approval settled')
  }
  try{
    await select(aid);await action('interactionBrowserEnable',false);update();await send('P60_INTERACTION_DISABLED');await settled('P60_DISABLED_OK')
    assert.equal(a().enabled,false)
    dialog.showMessageBox=async()=>({response:0})
    await action('permission','full');update();assert.equal(state().permission.mode,'full')
    await action('interactionBrowserEnable',true);update();assert.equal(a().enabled,true)
    await send('P60_INTERACTION_DENY')
    await approve(false,'打开网页',/EXACT_DENIED_URL/);await settled('P60_DENIED_OK')
    assert.equal(wire.length,0);assert.equal(a().open,false)
    assert.ok(answer().tools.some(t=>t.name==='browser_open'&&t.phase==='not_executed'))
    assert.ok(!JSON.stringify(answer().tools).includes('EXACT_DENIED_URL'))
    await send('P60_INTERACTION_HAPPY')
    await approve(true,'打开网页',/APPROVED_URL/)
    await approve(true,'读取网页')
    await approve(true,'打开网页链接',/contract/)
    await approve(true,'读取网页')
    await settled('P60_HAPPY_OK')
    assert.deepEqual(wire,['/start?fixture=APPROVED_URL','/contract'])
    assert.equal(a().open,true);assert.equal(a().canBack,true)
    assert.equal(answer().tools.filter(t=>t.name.startsWith('browser_')&&t.phase==='completed').length,4)
    assert.ok(!JSON.stringify(answer().tools).includes('P60_PUBLIC_FIXTURE_CONTENT'))
    assert.ok(!JSON.stringify(answer().tools).includes('APPROVED_URL'))
    assert.equal(answer().localGuidance,true)
    const shot=await win.webContents.capturePage();fs.writeFileSync(path.join(store,'p60-main-chat.png'),shot.toPNG())
    await send('P60_INTERACTION_STALE')
    await until(()=>state().approval?.kind==='browser','stale plan approval')
    const id=state().approval.id,n=wire.length
    await select(bid);assert.equal(a().enabled,true);assert.equal(a().open,false)
    await select(aid);assert.equal(a().enabled,true);assert.equal(state().approval.id,id)
    await approve(true,'打开网页',/stale/);await settled('P60_STALE_OK')
    assert.equal(wire.length,n)
    assert.equal(a().open,false);assert.equal(a().enabled,true)
    await action('interactionBrowserEnable',false);update();await send('P60_INTERACTION_DISABLED_AFTER_SWITCH');await settled('P60_DISABLED_OK')
    const native=require('./p60-computer-fixture.cjs')
    assert.equal(state().interaction.computer.enabled,false)
    await action('interactionComputerList',null);update()
    const targets=state().interaction.computer.windows
    assert.equal(targets.length,1);assert.match(targets[0].label,/记事本/)
    await action('interactionComputerSelect',{targetId:targets[0].id});update()
    assert.equal(state().interaction.computer.enabled,true)
    await send('P60_INTERACTION_COMPUTER')
    await approve(true,'观察选中窗口',/记事本/,'computer')
    await approve(true,'填写窗口控件',/P60_SYNTHETIC_INPUT/,'computer')
    await settled('P60_COMPUTER_OK')
    assert.deepEqual(native.calls,['list','observe','type'])
    assert.ok(!JSON.stringify(answer().tools).includes('P60_SYNTHETIC_INPUT'))
    assert.ok(!JSON.stringify(answer().tools).includes('P60_SYNTHETIC_EDIT_FIELD'))
    assert.equal(answer().tools.filter(t=>t.name.startsWith('computer_')&&t.phase==='completed').length,2)
    await action('interactionComputerClear',null);update();assert.equal(state().interaction.computer.enabled,false)
    await send('P60_INTERACTION_DISABLED');await settled('P60_DISABLED_OK')
    const record=fs.readFileSync(path.join(store,'sessions.dat'))
    assert.ok(!record.includes(Buffer.from('P60_PUBLIC_FIXTURE_CONTENT')),'encrypted context')
    console.log('P60_INTERACTION_ELECTRON_OK')
  }finally{
    dns.lookup=origDns;http.request=origReq;BrowserWindow.prototype.show=origShow;BrowserWindow.prototype.focus=origFocus;dialog.showMessageBox=origConfirm;server.close()
  }
  app.quit()
}
