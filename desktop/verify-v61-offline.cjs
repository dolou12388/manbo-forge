const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {safeStorage}=require('electron')

// Actual Electron renderer, encrypted isolated store, native OpenCode SDK mock SSE.
// No real user data, account calls, or model requests.
module.exports=async({win,db,store,action,update,state,app,runtimeInfo})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key'
  const profile='key-'+createHash('sha256').update(key).digest('hex')
  const workspace=path.join(path.dirname(store),path.basename(store)+'-v61-workspace')
  const record=path.join(store,'sessions.dat'),id='v61-main',otherId='v61-other'
  const write=(n,v)=>fs.writeFileSync(path.join(workspace,n),v,'utf8')
  const read=n=>fs.readFileSync(path.join(workspace,n),'utf8')
  const prior=[{role:'user',text:'旧版工具历史'},{role:'assistant',model:'demo-1',text:'这是旧版保留下来的正文。',tools:Array.from({length:9},(_,i)=>({name:'read_file',label:'old-'+i+'.txt',args:{path:'old-'+i+'.txt'},status:'已完成',output:'旧版合成文件详情 '+i}))}]
  global.fetch=async()=>{throw Error('V61 test blocked actual account endpoint')}
  if(phase==='v61-seed'){
    fs.mkdirSync(workspace)
    for(let i=1;i<=7;i++)write('fixture-'+i+'.txt','V61_READ_CONTENT_'+i)
    write('main.tsx','export const Main = "ORIGINAL_MAIN"')
    write('greeting.ts','export const greeting = "ORIGINAL_GREETING"')
    write('conflict.txt','ORIGINAL_CONFLICT')
    const root=fs.realpathSync.native(workspace)
    const mk=(id,title,messages)=>({id,title,root,model:'demo-1',messages,recovery:[],changes:[],localEvents:[]})
    const old={schemaVersion:4,key,profile,account:null,models:['demo-1'],active:id,sessions:[mk(id,'操作列表验收',prior),mk(otherId,'独立聊天',[])],profiles:{}}
    fs.writeFileSync(record,await safeStorage.encryptStringAsync(JSON.stringify(old)))
    console.log('V61 SYNTHETIC LEGACY NINE TOOLS SEED OK');app.exit(0);return
  }
  assert.equal(db.profile,profile);assert.equal(db.schemaVersion,5);assert.equal(db.active,id);assert.equal(runtimeInfo(),null)
  win.webContents.setBackgroundThrottling(false)
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const session=()=>db.sessions.find(s=>s.id===id),answer=()=>session().messages.at(-1)
  async function until(fn,label,ms=45000){
    const end=Date.now()+ms
    while(Date.now()<end){if(await fn())return;await wait(80)}
    throw Error('V61 UI timeout '+label+'; '+JSON.stringify({active:db.active,busy:state().busy,answer:answer()?.runState,tool:answer()?.tools?.at(-1),error:answer()?.error,toast:await js("document.querySelector('.toast')?.textContent||''"),groups:await js('[...document.querySelectorAll(".operation-toggle")].map(x=>({summary:x.textContent,expanded:x.getAttribute("aria-expanded"),turn:x.getAttribute("data-operation-turn")}))')}))
  }
  async function click(selector){
    await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')&&!document.querySelector('+JSON.stringify(selector)+').disabled'),'click '+selector)
    await js('document.querySelector('+JSON.stringify(selector)+').click()')
  }
  async function send(prompt){
    await until(()=>js('!!document.querySelector("textarea")'),'textarea')
    await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(prompt)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await click('#send')
    await until(()=>state().busy||session().messages.at(-2)?.text===prompt,'prompt admitted')
  }
  async function settled(expected){
    await until(()=>!state().busy,'settled',90000);assert.equal(answer().runState,'succeeded',answer().error||'run failed')
    assert.match(answer().text,expected)
  }
  const toggle=(turn)=>'.operation-toggle[data-operation-turn="'+(turn.startsWith(id+':')?turn:id+':'+turn)+'"]'
  function groupScript(turn,expr){
    return '(()=>{const t=document.querySelector('+JSON.stringify(toggle(turn))+');if(!t)return null;const g=t.closest(".operation-group");return '+expr+'})()'
  }
  function group(turn,expr){return js(groupScript(turn,expr))}
  async function groupState(turn,expanded){
    await until(()=>group(turn,'t.getAttribute("aria-expanded")==="'+expanded+'"'),'group '+turn+' expanded='+expanded)
  }
  async function groupToggle(turn,expanded){
    await click(toggle(turn));await groupState(turn,expanded)
  }
  async function collapsed(turn,count){
    await groupState(turn,false)
    assert.match(await group(turn,'t.textContent'),new RegExp(count+'\\s*项'))
    assert.equal(await group(turn,'g.querySelectorAll(".operation-list .tool-event").length'),0)
    assert.equal(await group(turn,'[...g.querySelectorAll(".tool-event")].filter(x=>x.getBoundingClientRect().height>0).length'),0)
    const height=await group(turn,'g.getBoundingClientRect().height')
    assert.ok(height>0&&height<=56,'completed group not a compact row: '+height)
  }
  async function critical(turn,re){
    await until(()=>group(turn,'!!g.querySelector(".operation-critical")&&g.querySelector(".operation-critical").getBoundingClientRect().height>0'),'visible critical summary')
    assert.match(await group(turn,'g.querySelector(".operation-critical").textContent'),re)
    assert.equal(await group(turn,'t.getAttribute("aria-expanded")'),'false')
  }
  let priorApproval=''
  async function approval(){
    await until(()=>state().approval?.id&&state().approval.id!==priorApproval,'new approval')
    await until(()=>js('!!document.querySelector("#allow")&&document.querySelector("[role=dialog]").getBoundingClientRect().height>0'),'visible approval')
    const a=state().approval;priorApproval=a.id;return a
  }
  async function approve(){const a=await approval();await click('#allow');return a}
  async function select(sel){
    if(!await js('!!document.querySelector("#add-project")'))await click('.sidebar-toggle')
    const s=db.sessions.find(x=>x.id===sel),p=db.projects.find(x=>x.id===s.projectId)
    if(p?.collapsed){await click('[data-project-toggle="'+p.id+'"]');await until(()=>!p.collapsed,'expand project')}
    await click('[data-session-select="'+sel+'"]');await until(()=>db.active===sel,'select conversation')
    await until(()=>js('document.querySelector(".breadcrumb strong")?.title==='+JSON.stringify(s.title)),'rendered conversation')
  }
  async function shot(name,width,height,turn){
    win.setSize(width,height);await wait(250)
    if(turn){
      await js('(()=>{const t=document.querySelector('+JSON.stringify(toggle(turn))+');const a=t.closest(".answer");const f=document.querySelector(".feed");f.scrollTop+=a.getBoundingClientRect().top-f.getBoundingClientRect().top-16})()')
    }
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(130)
    const layout=await js('(()=>({width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,boxes:["#send","#model","#permission"].map(sel=>{const r=document.querySelector(sel).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}})}))()')
    assert.ok(layout.scroll<=layout.width+1,JSON.stringify(layout))
    for(const b of layout.boxes)assert.ok(b.width>0&&b.height>0&&b.left>=0&&b.right<=layout.width+2&&b.top>=0&&b.bottom<=layout.height+2,JSON.stringify(layout))
    const bitmap=await win.webContents.capturePage(),sz=bitmap.getSize();assert.ok(sz.width>500&&sz.height>400)
    fs.writeFileSync(path.join(store,'v61-'+name+'.png'),bitmap.toPNG())
    if(turn&&name.startsWith('collapsed-')){
      const visible=await group(turn,'(()=>{const a=t.closest(".answer"),b=a.querySelector(".message-text").getBoundingClientRect(),f=document.querySelector(".feed").getBoundingClientRect();return {height:b.height,top:b.top,bottom:b.bottom,feedTop:f.top,feedBottom:f.bottom}})()')
      assert.ok(visible.height>0&&visible.top>=visible.feedTop-1&&visible.bottom<=visible.feedBottom+1,'completed正文 not immediately visible: '+JSON.stringify(visible))
    }
  }
  await until(()=>js('!!document.querySelector(".operation-toggle")'),'legacy group')
  const legacyTurn=await js('document.querySelector(".operation-toggle").getAttribute("data-operation-turn")')
  assert.ok(legacyTurn);await collapsed(legacyTurn,9)
  assert.ok(await js('document.querySelector(".message-text").textContent.includes("旧版保留下来的正文")'))
  if(phase==='v61-run'){
    await groupToggle(legacyTurn,true)
    assert.equal(await group(legacyTurn,'g.querySelectorAll(".operation-list .tool-event").length'),9)
    await groupToggle(legacyTurn,false)
    await send('V61_MANY');const turn=answer().turnId
    await until(()=>state().busy&&answer().tools.length>=4,'running four operations')
    await groupState(turn,false)
    assert.ok(await group(turn,'g.querySelectorAll(".tool-event").length<=2'),'running preview must not expose entire list')
    const a=await approval();assert.equal(answer().tools.length,8);assert.match(a.title,/main.tsx/);assert.match(a.detail,/EDITED_MAIN/)
    assert.match(read('main.tsx'),/ORIGINAL_MAIN/);assert.ok(await js('document.querySelector("[role=dialog]")?.textContent.includes("批准修改文件")'))
    await shot('approval',760,560,turn)
    await click('#allow');await until(()=>!state().approval||state().approval.id!==a.id,'first decision')
    const b=await approval();assert.match(b.title,/greeting.ts/);assert.match(read('greeting.ts'),/ORIGINAL_GREETING/);await click('#allow')
    await settled(/本段正文直接可读/);assert.equal(answer().tools.length,9)
    assert.match(read('main.tsx'),/EDITED_MAIN/);assert.match(read('greeting.ts'),/EDITED_GREETING/)
    await collapsed(turn,9)
    await shot('collapsed-wide',1240,820,turn);await shot('collapsed-narrow',760,560,turn)
    await groupToggle(turn,true);assert.equal(await group(turn,'g.querySelectorAll(".operation-list .tool-event").length'),9)
    assert.equal(await group(turn,'g.querySelectorAll("[data-undo]").length'),2)
    await js(groupScript(turn,'(g.querySelector(".tool-event summary").click(),true)'))
    await until(()=>group(turn,'g.querySelector("details[open] pre")?.textContent.includes("V61_READ_CONTENT_1")'),'read detail visible')
    await shot('expanded',1240,820,turn)
    await select(otherId);assert.equal(await js('document.querySelectorAll(".operation-group").length'),0)
    await select(id);await groupState(turn,true)
    assert.ok(await group(turn,'g.querySelector("details[open] pre")?.textContent.includes("V61_READ_CONTENT_1")'),'detail open retained on switch')
    const change=answer().tools.find(t=>t.name==='edit_file').changeId
    const calls=runtimeInfo()?.pid??null,beforeMessages=session().messages.length
    await click('[data-undo="'+change+'"]');const undo=await approve();assert.ok(undo.transaction.undo)
    await until(()=>!state().busy,'undo settled')
    assert.equal(runtimeInfo()?.pid??null,calls);assert.equal(session().messages.length,beforeMessages)
    assert.equal(session().changes.find(c=>c.id===change).state,'undone');assert.match(read('main.tsx'),/ORIGINAL_MAIN/)
    await until(()=>group(turn,'!g.querySelector('+JSON.stringify('[data-undo="'+change+'"]')+')&&g.textContent.includes("已撤销")'),'undo reflected')
    await groupToggle(turn,false);await collapsed(turn,9)
    console.log('V61 ACTUAL NINE SDK TOOLS, COMPACT WIDE/NARROW BODY, APPROVAL, FULL DETAILS, UNDO AND SESSION SWITCH OK')

    await send('V61_KEEP_OPEN');const keep=answer().turnId
    await until(()=>state().busy&&answer().tools.length===1,'first keep-open tool')
    await groupToggle(keep,true);await settled(/保留用户自己展开/);await groupState(keep,true)
    assert.equal(await group(keep,'g.querySelectorAll(".operation-list .tool-event").length'),2)
    console.log('V61 EXPLICIT RUNNING EXPANSION RESPECTED AFTER COMPLETION OK')
    await send('V61_CONFLICT');const conflict=answer().turnId;await approval()
    write('conflict.txt','EXTERNAL_UPDATE');await click('#allow');await settled(/未覆盖外部修改/)
    assert.equal(read('conflict.txt'),'EXTERNAL_UPDATE');await critical(conflict,/冲突|未执行/)
    await send('V61_ERROR');const error=answer().turnId;await settled(/文件不存在/);await critical(error,/失败|未成功|错误/)
    await send('V61_INTERRUPTED');const interrupted=answer().turnId
    await approval();await click('#allow')
    await until(()=>state().busy&&answer().tools.some(t=>t.live&&t.output.includes('V61_LIVE_FIRST')),'real live shell')
    await until(()=>group(interrupted,'!!g.querySelector("details[open] pre")&&g.querySelector("details[open] pre").textContent.includes("V61_LIVE_FIRST")'),'live shell visible collapsed')
    await click('#send');await until(()=>!state().busy,'stop shell');assert.equal(answer().runState,'interrupted')
    assert.equal(answer().tools[0].phase,'unknown')
    await critical(interrupted,/中断|未知|核对|终止/)
    await until(()=>js('!!document.querySelector(".resume-notice")&&document.querySelector(".resume-notice").getBoundingClientRect().height>0&&!!document.querySelector(".message-error")'),'interruption and recovery visible')
    await shot('interrupted',760,560,interrupted)
    console.log('V61 CONFLICT, TOOL FAILURE, LIVE TERMINAL, INTERRUPTED STATUS AND RECOVERY VISIBLE OK')
    app.quit();return
  }
  if(phase==='v61-reopen'){
    const many=session().messages.find(m=>m.text?.includes('本段正文直接可读')),keep=session().messages.find(m=>m.text?.includes('保留用户自己展开')),failed=session().messages.find(m=>m.text?.includes('查找的文件不存在')),conflicted=session().messages.find(m=>m.text?.includes('未覆盖外部修改'))
    assert.ok(many&&keep&&failed&&conflicted)
    await collapsed(many.turnId,9);await collapsed(keep.turnId,2)
    await critical(failed.turnId,/失败|错误|未成功/);await critical(conflicted.turnId,/冲突|未执行/)
    await critical(answer().turnId,/中断|未知|核对|终止/)
    assert.equal(answer().runState,'interrupted');assert.equal(state().permission.mode,'default')
    assert.match(read('main.tsx'),/ORIGINAL_MAIN/);assert.match(read('greeting.ts'),/EDITED_GREETING/)
    assert.ok(session().changes.some(c=>c.state==='undone'))
    await groupToggle(many.turnId,true);assert.equal(await group(many.turnId,'g.querySelectorAll("[data-undo]").length'),1)
    await groupToggle(many.turnId,false)
    console.log('V61 RESTART OLD/NEW GROUPS DEFAULT COLLAPSED, RECEIPTS/CRITICAL STATUS PERSIST, NO MODEL WORKER OK')
    console.log('MANBO V61 OFFLINE UI PASS');app.quit();return
  }
  throw Error('unexpected V61 phase')
}