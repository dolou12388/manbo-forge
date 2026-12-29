// Development-only Electron integration. The injected platform NEVER enumerates
// windows/displays. Keep this file out of releases.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto')
const {BrowserWindow,WebContentsView,session:electronSession,shell,dialog}=require('electron')
const sha=b=>createHash('sha256').update(b).digest('hex')
const wait=ms=>new Promise(r=>setTimeout(r,ms))
let context
function ctx(){
  assert.ok(['p683','p683-reopen'].includes(process.env.MANBO_V6_TEST_PHASE))
  assert.equal(process.env.MANBO_UI_TEST,'1')
  assert.match(path.basename(process.env.MANBO_P3_TEST_STORE||''),/^manbo-p3-test-[a-f0-9]+$/)
  assert.ok(context,'P683 fixture not ready');return context
}
function pngResult(image){
  assert.ok(!image.isEmpty(),'nonempty synthetic WebContents surface')
  const bytes=image.toPNG()
  return {mime:'image/png',bytes,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)}
}
async function fixtureImage(kind,signal){
  const c=ctx()
  assert.ok(c.scene&&!c.scene.isDestroyed());assert.ok(!signal?.aborted)
  c.takes.push(kind)
  const img=await c.scene.webContents.capturePage(kind==='region'?{x:44,y:33,width:160,height:96}:undefined)
  assert.ok(!signal?.aborted);return pngResult(img)
}
const capturePlatform={
  list:async()=>{ctx();return [{kind:'region',id:'only-synthetic-region',label:'Synthetic region'},{kind:'window',id:'only-synthetic-window',label:'Synthetic window'}]},
  take:async(s,{signal})=>{assert.equal(s.id,'only-synthetic-'+s.kind);assert.ok(['window','region'].includes(s.kind));return fixtureImage(s.kind,signal)}
}
function captureBrowser(sid){const c=ctx(),page=sid===c.db.active&&c.browser?.manualCaptureSource(sid);return page?{id:page.id,capture:async o=>{c.takes.push('browser');return page.capture(o)}}:null}
async function runner({win,db,store,action,update,state,app}){
  assert.match(path.basename(store),/^manbo-p3-test-[a-f0-9]+$/)
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p683','p683-reopen'].includes(phase))
  const c=context={db,takes:[],scene:null}
  const report={phase,checks:[],network:'synthetic fetch and isolated SDK fallback only',capture:'fixture-owned real WebContents; no OS display/window enumeration'}
  const evidence=store+'-evidence',workspace=store+'-workspace';fs.mkdirSync(evidence,{recursive:true})
  const model='fixture-vision-p681-main',unsupported='fixture-vision-p681-textonly'
  const key='offline-fixture-key',account='mba_'+('71'.repeat(26))
  const writeReport=()=>fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
  const pass=s=>{report.checks.push(s);writeReport();console.log('P683 PASS '+s)}
  const apply=async(type,value)=>{await action(type,value);update()}
  const session=()=>db.sessions.find(s=>s.id===db.active),draft=()=>state().imageDraft||[],answer=()=>session()?.messages?.at(-1)
  const js=(code,gesture=false)=>win.webContents.executeJavaScript(code,gesture)
  async function until(check,name,ms=30000){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await wait(60)}const cause=await js('document.querySelector("dialog [role=alert]")?.textContent?.slice(0,140) || ""');throw Error('P683 timeout: '+name+' (last run '+(answer()?.runState||'none')+'; fixture UI: '+cause+')')}
  const dom=s=>js('!!document.querySelector('+JSON.stringify(s)+')')
  async function setText(value){await js('(()=>{const t=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(value)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')}
  async function click(s){
    await until(()=>js('(()=>{const e=document.querySelector('+JSON.stringify(s)+');return e&&!e.disabled&&e.getBoundingClientRect().height>0})()'),'visible button '+s)
    // Real keyboard activation targets the control across DPI/layout transitions.
    // Pointer drawing is exercised separately on the canvas below.
    await js('(()=>{const e=document.querySelector('+JSON.stringify(s)+');e.focus({preventScroll:true});return e===document.activeElement})()')
    for(const type of ['keyDown','keyUp'])await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:type==='keyDown'?'\r':undefined})
  }
  async function pointer(type,p){return win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'||p.drag?1:0,clickCount:type==='mouseMoved'?0:1})}
  async function pointerClick(s){
    let p
    await until(async()=>{p=await js('(()=>{const e=document.querySelector('+JSON.stringify(s)+');if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(x,y))?{x,y}:null})()');return !!p},'pointer-accessible button '+s)
    await pointer('mouseMoved',p);await pointer('mousePressed',p);await pointer('mouseReleased',p)
  }
  async function bytesFor(id){const res=await js('window.manbo.images.preview('+JSON.stringify(db.active)+','+JSON.stringify(id)+',true)');assert.ok(!res?.error,res?.error);return Buffer.from(Object.values(res.bytes))}
  async function fresh(){const before=db.active;await apply('newChat');await apply('model',model);await until(()=>db.active!==before&&js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(db.active)+' && !!document.querySelector("textarea")'),'new chat renderer scope');await wait(90);return db.active}
  async function settled(expected){await until(()=>!state().busy&&answer()?.runState==='succeeded','successful native turn',75000);assert.equal(answer().text,expected);assert.ok(session().native?.data?.messages?.length)}
  async function snap(name){await wait(120);const im=await win.webContents.capturePage();assert.ok(!im.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),im.toPNG())}
  shell.openExternal=async u=>assert.equal(u,'https://manbo.cloud/api/agent/authorize')
  dialog.showOpenDialog=async(_w,o)=>{assert.ok(o.properties.includes('openDirectory'));return {filePaths:[workspace]}}
  c.mockFetch=async(input,opt={})=>{
    const u=new URL(input?.url||input);assert.equal(u.origin,'https://api.manbo.cloud','only synthetic ManboAPI origin')
    const auth=new Headers(opt.headers||input?.headers).get('authorization')
    if(u.pathname==='/v1/models'){
      assert.ok(auth==='Bearer '+key||auth==='Bearer '+account)
      return Response.json({success:true,data:[{id:model,input_modalities:['text','image']},{id:unsupported,input_modalities:['text']}]})
    }
    if(u.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(u.pathname==='/api/agent/exchange')return Response.json({access_token:account,refresh_token:'72'.repeat(26),expires_in:1800,user_id:71,username:'fixture-71'})
    if(u.pathname==='/api/agent/revoke')return Response.json({revoked:true})
    if(u.pathname==='/v1/chat/completions')return Response.json({choices:[{message:{content:'{"title":"Synthetic media"}'},finish_reason:'stop'}]})
    throw Error('Unexpected fixture endpoint: '+u.pathname)
  }
  global.fetch=c.mockFetch
  const add='#composer-more',menu='#composer-add-menu',snapshot='[data-testid="snapshot-open"]',dlg='dialog.snapshot-dialog',canvas='canvas[data-snapshot-canvas]',attach='[data-snapshot-attach]'
  const menuOpen=()=>js('document.querySelector('+JSON.stringify(add)+')?.getAttribute("aria-expanded")==="true"&&!document.querySelector('+JSON.stringify(menu)+')?.hidden')
  async function openCaptureMenu(){
    assert.equal(await menuOpen(),false,'attachment menu starts closed')
    assert.equal(await js('document.querySelector('+JSON.stringify(snapshot)+')?.getBoundingClientRect().height'),0,'screenshot action is hidden until the plus menu opens')
    await pointerClick(add);await until(menuOpen,'attachment menu open')
    assert.ok(await js('document.querySelector('+JSON.stringify(add)+')?.getAttribute("aria-controls")==="composer-add-menu"&&document.querySelector('+JSON.stringify(menu)+')?.contains(document.querySelector('+JSON.stringify(snapshot)+'))&&!!document.querySelector('+JSON.stringify(snapshot)+')?.getAttribute("aria-label")'),'named screenshot action belongs to accessible plus menu')
  }
  async function openSnapshot(){await openCaptureMenu();await pointerClick(snapshot);await until(()=>dom(dlg),'screenshot dialog');assert.equal(await menuOpen(),false,'plus menu closes after screenshot action')}
  const callCapture=(op,sid,payload)=>js('window.manbo.capture['+JSON.stringify(op)+']('+[sid,payload].filter(x=>x!==undefined).map(x=>JSON.stringify(x)).join(',')+')')
  win.webContents.setBackgroundThrottling(false)
  if(phase==='p683-reopen'){
    const resume=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.equal(db.active,resume.sid);assert.equal(draft().length,1);assert.equal(sha(await bytesFor(draft()[0].id)),resume.hash)
    assert.ok(!state().busy&&!state().tasks?.length);assert.equal(c.takes.length,0)
    const history=session().messages.find(m=>m.role==='user'&&m.attachments?.length===2);assert.ok(history,'approved image turn persists')
    assert.ok(!JSON.stringify(session().native).includes('data:image/'));const record=fs.readFileSync(path.join(store,'sessions.dat'))
    assert.ok(!record.includes(Buffer.from('P681_EDIT'))&&!record.includes(Buffer.from(key)))
    pass('cold restart recovered encrypted captured draft and history; no capture replay')
    console.log('P683 MEDIA REOPEN OK');app.quit();return
  }
  assert.equal(db.key,'');fs.mkdirSync(workspace,{recursive:true});fs.writeFileSync(path.join(workspace,'view.txt'),'P681_SOURCE_BLUE\n')
  c.scene=new BrowserWindow({width:640,height:420,show:false,paintWhenInitiallyHidden:true,webPreferences:{partition:'p683-synthetic-'+Date.now(),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}})
  const html='<!doctype html><meta charset="utf-8"><style>*{margin:0}html{background:#006d77}h1{padding:32px;color:white;background:#13243a}div{height:250px;background:linear-gradient(130deg,#1ed795,#914adf)}</style><h1>P68.3 synthetic view</h1><div></div>'
  await c.scene.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))
  win.webContents.debugger.attach('1.3')
  try{
    await apply('login',key);await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
    const original=db.active
    // Windows/Chromium requires a composited host for WebContentsView pixels.
    // This tiny fixture window contains generated HTML exclusively and never takes focus.
    c.scene.setSkipTaskbar(true);c.scene.showInactive()
    // Real production embedded-browser runtime and source resolution, isolated
    // in our own synthetic host, mapped to a loopback-only fixture transport.
    const loopback=require('./p62-browser-fixture.cjs')
    const {createLiveBrowserRuntime}=require('./live-browser-runtime.mjs')
    c.browser=createLiveBrowserRuntime({...loopback.createOptions({BrowserWindow}),WebContentsView,session:electronSession,parent:()=>c.scene})
    c.stopBrowser=()=>{c.browser.reset();loopback.close()}
    await c.browser.manual(original,'open','http://guide.example.org/')
    c.browser.setViewport(original,{visible:true,x:16,y:82,width:500,height:230})
    assert.ok(c.browser.state(original).embedded&&loopback.wire.length,'real embedded page fetched only via pinned synthetic proxy')
    await until(()=>dom(add)&&dom(snapshot),'plus and screenshot action')
    const capture=async(kind)=>{await openSnapshot();if(kind==='browser'){c.browser.setViewport(original,{visible:false});assert.equal(c.browser.state(original).nativeVisible,false)}await click('[data-capture-kind="'+kind+'"]');await click('[data-capture-source][data-kind="'+kind+'"]');await until(async()=>{if(await dom('dialog [role="alert"]'))throw Error('P683 '+kind+' preview: '+await js('document.querySelector("dialog [role=alert]").innerText'));return await dom(canvas)},'capture preview '+kind)}
    const layout=async(name)=>{const g=await js('(()=>{const e=document.querySelector("[data-snapshot-attach]"),c=document.querySelector("canvas[data-snapshot-canvas]");const r=e.getBoundingClientRect(),s=c.getBoundingClientRect();return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,overflow:document.documentElement.scrollWidth>innerWidth,visible:r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&s.width>0&&s.height>0}})()')
      assert.ok(!g.overflow&&g.visible,JSON.stringify(g));assert.ok(Math.abs(g.dpr-1.5)<0.02,JSON.stringify(g));report[name]=g;await snap(name)}
    async function paint(){
      const r=await js('(()=>{const b=document.querySelector('+JSON.stringify(canvas)+').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()')
      const p=(x,y)=>({x:r.x+x*r.w,y:r.y+y*r.h})
      await pointer('mouseMoved',p(.23,.31));await pointer('mousePressed',p(.23,.31));await pointer('mouseMoved',{...p(.61,.76),drag:true});await pointer('mouseReleased',p(.61,.76));await wait(120)
    }
    await openSnapshot();await click('[aria-label="关闭截图"]');await until(()=>js('!document.querySelector("dialog.snapshot-dialog")'),'cancel source')
    assert.deepEqual(c.takes,[]);assert.equal(draft().length,0)
    const ticket=await callCapture('list',original);assert.ok(ticket.ticket);await fresh();const blocked=await callCapture('take',original,{ticket:ticket.ticket,id:ticket.sources[0].id});assert.ok(blocked?.error||blocked?.cancelled);await apply('select',original);assert.equal(c.takes.length,0)
    pass('picker can cancel without capture; switched session invalidates source ticket before pixels')
    async function buttonLayout(width,height){
      win.setSize(width,height)
      await until(()=>js('Math.abs(innerWidth-'+width+')<=10'),'renderer resized to '+width)
      await wait(120)
      const geo=await js('(()=>{const cmp=document.querySelector(".composer").getBoundingClientRect(),ss=["#composer-more","#send"];return ss.map(s=>{const r=document.querySelector(s).getBoundingClientRect();return {name:s,x:r.x,y:r.y,w:r.width,h:r.height,inside:r.width>0&&r.height>0&&r.left>=Math.max(0,cmp.left)-1&&r.right<=Math.min(innerWidth,cmp.right)+1&&r.top>=Math.max(0,cmp.top)-1&&r.bottom<=Math.min(innerHeight,cmp.bottom)+1}})})()')
      assert.ok(geo.every(g=>g.inside),'composer control outside surface: '+JSON.stringify(geo))
      assert.equal(geo.length,2);report['controls'+width]=geo
      await openCaptureMenu()
      const popup=await js('(()=>{const m=document.querySelector('+JSON.stringify(menu)+').getBoundingClientRect(),e=document.querySelector('+JSON.stringify(snapshot)+'),r=e.getBoundingClientRect();return {menu:{x:m.x,y:m.y,w:m.width,h:m.height},snapshot:{x:r.x,y:r.y,w:r.width,h:r.height},visible:r.width>0&&r.height>0&&m.left>=-1&&m.top>=-1&&m.right<=innerWidth+1&&m.bottom<=innerHeight+1&&r.left>=m.left-1&&r.top>=m.top-1&&r.right<=m.right+1&&r.bottom<=m.bottom+1&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()')
      assert.ok(popup.visible,'plus popup or screenshot action outside viewport or occluded: '+JSON.stringify(popup));report['menu'+width]=popup
      await pointerClick(add);await until(async()=>!await menuOpen(),'attachment menu closed')
    }
    await buttonLayout(1240,820);await capture('browser')
    const before=await js('document.querySelector('+JSON.stringify(canvas)+').toDataURL()')
    await click('[data-snapshot-tool="rect"]');await paint()
    const after=await js('document.querySelector('+JSON.stringify(canvas)+').toDataURL()')
    assert.notEqual(sha(before),sha(after),'drawing visibly changes canvas')
    await click('[aria-label="撤销标注"]');await until(()=>js('document.querySelector('+JSON.stringify(canvas)+').toDataURL()').then(x=>sha(x)===sha(before)),'undo restores original pixels')
    await click('[aria-label="重做标注"]');await until(()=>js('document.querySelector('+JSON.stringify(canvas)+').toDataURL()').then(x=>sha(x)===sha(after)),'redo restores annotated pixels')
    await layout('wide-preview');await click(attach);await until(()=>draft().length===1,'explicit add to existing draft')
    assert.equal(session().messages.length,0)
    const guest=c.scene.contentView.children.find(child=>child.webContents!==c.scene.webContents)?.webContents
    assert.ok(guest&&guest.getURL()==='http://guide.example.org/')
    await guest.executeJavaScript('(()=>{const i=document.createElement("input");i.type="password";i.id="p683-sensitive";document.body.prepend(i)})()')
    await openSnapshot();await click('[data-capture-kind="browser"]');await click('[data-capture-source][data-kind="browser"]')
    await until(()=>dom('dialog [role="alert"]'),'sensitive embedded page refused')
    assert.equal(draft().length,1);assert.ok(!await dom(canvas));await click('[aria-label="关闭截图"]')
    await guest.executeJavaScript('document.querySelector("#p683-sensitive").remove()')
    pass('real embedded browser excludes a sensitive fixture page before preview/import')
    await buttonLayout(800,720);await capture('window');await layout('narrow-preview');await click('[aria-label="关闭截图"]');assert.equal(draft().length,1)
    await capture('region');await click(attach);await until(()=>draft().length===2,'explicitly attach selected region')
    win.setSize(1240,820)
    const ordered=draft().map(i=>i.id),hashes=await Promise.all(ordered.map(async id=>sha(await bytesFor(id))))
    assert.notEqual(hashes[0],hashes[1]);assert.deepEqual(c.takes,['browser','browser','window','region'])
    pass('synthetic browser/window/region surfaces, visible rect undo/redo, cancel and compact/wide 150% layout')
    await apply('model',unsupported);await assert.rejects(action('send',{text:'Do not send to text-only',attachmentIds:ordered}));assert.deepEqual(draft().map(i=>i.id),ordered)
    await apply('model',model);await setText('P681_EDIT synthetic screen test WIRE:'+hashes.join(','));await click('#send')
    await until(()=>!!state().approval,'edit approval',75000);assert.equal(fs.readFileSync(path.join(workspace,'view.txt'),'utf8'),'P681_SOURCE_BLUE\n')
    await click('#allow');await settled('P681_EDIT_VERIFIED')
    assert.equal(fs.readFileSync(path.join(workspace,'view.txt'),'utf8'),'P681_EDITED_GOLD\n')
    pass('both exact captured images across real SDK tool rounds; text-only rejection, ordinary file approval preserved')
    await apply('select',original);await capture('region');await click(attach);await until(()=>draft().length===1,'final encrypted draft')
    const pending=draft()[0].id,pendingHash=sha(await bytesFor(pending))
    await apply('logout');await apply('browser');assert.equal(db.profile,'user-71');await apply('model',model)
    const noAccess=await js('window.manbo.images.preview('+JSON.stringify(db.active)+','+JSON.stringify(pending)+',true)')
    assert.ok(noAccess?.error,'other identity cannot read previous preview')
    await apply('logout');await apply('login',key);await apply('select',original)
    assert.equal(draft().length,1);assert.equal(sha(await bytesFor(draft()[0].id)),pendingHash)
    assert.ok(!JSON.stringify(state()).includes(key)&&!JSON.stringify(state()).includes(account))
    fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({sid:original,hash:pendingHash}))
    writeReport();console.log('P683 MEDIA ACCEPTANCE OK')
  }catch(err){
    report.failure=String(err?.message||err).slice(0,300);writeReport()
    // No OS pixels. This can contain only the synthetic fixture UI.
    try{await snap('failed-fixture-app')}catch{}
    throw err
  }finally{
    win.webContents.debugger.detach()
    c.stopBrowser?.();if(c.scene&&!c.scene.isDestroyed())c.scene.destroy()
  }
  app.quit()
}
module.exports=Object.assign(runner,{capturePlatform,captureBrowser})
