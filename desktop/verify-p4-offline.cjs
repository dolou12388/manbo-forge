const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const {safeStorage}=require('electron')
module.exports=async({win,db,store,action,update,state,app,runtimeInfo})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const phase=process.env.MANBO_P4_TEST_PHASE,key='offline-fixture-key',id='p4-fixture-session'
  const profile='key-'+createHash('sha256').update(key).digest('hex')
  const workspace=path.join(path.dirname(store),path.basename(store)+'-p4-workspace')
  const record=path.join(store,'sessions.dat')
  const write=(name,value)=>fs.writeFileSync(path.join(workspace,name),value,'utf8')
  const read=name=>fs.readFileSync(path.join(workspace,name),'utf8')
  const exists=name=>fs.existsSync(path.join(workspace,name))
  const git=(...args)=>{const p=spawnSync('git',args,{cwd:workspace,windowsHide:true,encoding:'utf8'});assert.equal(p.status,0,p.stderr);return p.stdout}
  const encrypted=()=>fs.readFileSync(record)
  const prior='header\r\nORIGINAL\r\nfooter\r\n',precise=prior.replace('ORIGINAL','PRECISE')
  global.fetch=async()=>{throw Error('P4 test blocked actual account endpoint')}
  if(phase==='seed'){
    fs.mkdirSync(workspace);fs.mkdirSync(path.join(workspace,'sub'))
    write('tracked.txt',prior);write('other.txt','OTHER_BASE');write('remove.txt','REMOVE_ME')
    write('visible.txt','P4_QUERY_42');write('ignored.txt','P4_QUERY_99')
    write('.env','P4_QUERY_99');write('.gitignore','ignored.txt\n');write('ambiguous.txt','repeat repeat')
    git('init','-q');git('add','--','tracked.txt','other.txt','remove.txt')
    const old={schemaVersion:3,key,profile,account:null,models:['demo-1'],sessions:[{id,title:'P4 fixture',root:fs.realpathSync.native(workspace),model:'demo-1',messages:[],recovery:[]}],active:id,profiles:{}}
    fs.writeFileSync(record,await safeStorage.encryptStringAsync(JSON.stringify(old)))
    console.log('P4 SYNTHETIC SCHEMA3 AND LOCAL GIT SEED OK');app.exit(0);return
  }
  assert.equal(db.profile,profile);assert.equal(db.schemaVersion,5);assert.equal(db.active,id)
  assert.equal(runtimeInfo(),null)
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const s=()=>db.sessions.find(s=>s.id===id)
  const answer=()=>s().messages.at(-1)
  const indexHash=()=>createHash('sha256').update(fs.readFileSync(path.join(workspace,'.git','index'))).digest('hex')
  async function until(fn,label,ms=50000){
    const end=Date.now()+ms
    while(Date.now()<end){if(await fn())return;await wait(100)}
    throw Error('P4 UI timeout '+label+'; '+JSON.stringify({busy:state().busy,answer:answer()?.runState,error:answer()?.error,toast:await js("document.querySelector('.toast')?.textContent||''")}))
  }
  async function input(selector,value){
    await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()')
  }
  async function send(prompt){
    await until(()=>js('!!document.querySelector("textarea")'),'textarea')
    await input('textarea',prompt);await until(()=>js('!document.querySelector("#send").disabled'),'send')
    await js('document.querySelector("#send").click()')
    await until(()=>state().busy||s().messages.at(-2)?.text===prompt,'prompt admitted')
  }
  async function settled(expected){
    await until(()=>!state().busy,'settled',90000)
    assert.equal(answer().runState,'succeeded',answer().error||'run failed')
    assert.equal(answer().text,expected)
  }
  let lastApproval=''
  async function approval(){
    await until(()=>state().approval?.id&&state().approval.id!==lastApproval,'new approval')
    await until(()=>js('!!document.querySelector("#allow")'),'approval modal')
    const a=state().approval;lastApproval=a.id;return a
  }
  async function decide(allowed){await js('document.querySelector("'+(allowed?'#allow':'#deny')+'").click()')}
  async function approve(allowed=true){const a=await approval();await decide(allowed);return a}
  const receipt=()=>s().changes.at(-1)
  async function undoClick(id){
    const msg=s().messages.find(m=>m.tools?.some(t=>t.changeId===id))
    assert.ok(msg,'undo message exists')
    const toggle='.operation-toggle[data-operation-turn="'+s().id+':'+msg.turnId+'"]'
    await until(()=>js('!!document.querySelector('+JSON.stringify(toggle)+')'),'undo group')
    if(await js('document.querySelector('+JSON.stringify(toggle)+').getAttribute("aria-expanded")==="false"'))
      await js('document.querySelector('+JSON.stringify(toggle)+').click()')
    await until(()=>js('!!document.querySelector('+JSON.stringify('[data-undo="'+id+'"]')+')'),'undo button')
    await js('document.querySelector('+JSON.stringify('[data-undo="'+id+'"]')+').click()')
  }
  function assertNoRawReceipt(){
    assert.ok(state().sessions.every(session=>session.changes.every(c=>c.files.every(f=>!Object.hasOwn(f,'before')&&!Object.hasOwn(f,'after')))))
    assert.ok(!encrypted().includes(Buffer.from('P4_RESTART_CONTENT')))
  }
  if(phase==='run1'){
    await send('P4_SEARCH');await settled('P4_SEARCH_OK')
    console.log('P4 ACTUAL SDK REGEX/TEXT/NAME SEARCH AND IGNORE OK')
    await send('P4_AMBIG');await settled('P4_AMBIG_OK');assert.equal(read('ambiguous.txt'),'repeat repeat')
    await send('P4_EDIT');const edit=await approval();assert.match(edit.detail,/PRECISE/);assert.equal(read('tracked.txt'),prior);await decide(true);await settled('P4_EDIT_OK')
    assert.equal(read('tracked.txt'),precise);const editId=receipt().id;assert.equal(receipt().state,'applied')
    await send('P4_PATCH_DENY');await approve();assert.equal(read('tracked.txt'),precise);await approve(false);await settled('P4_PATCH_DENY_OK')
    assert.equal(read('tracked.txt'),precise);assert.ok(!exists('denied-patch.txt'));assert.equal(receipt().state,'rejected')
    await send('P4_PATCH_CONFLICT');await approve();await approval();write('other.txt','EXTERNAL_CHANGE');await decide(true);await settled('P4_PATCH_CONFLICT_OK')
    assert.equal(read('tracked.txt'),precise);assert.equal(read('other.txt'),'EXTERNAL_CHANGE');assert.equal(receipt().state,'conflict');write('other.txt','OTHER_BASE')
    console.log('P4 PRECISE EDIT, ALL OR NONE APPROVAL, EXTERNAL CONFLICT OK')
    await send('P4_PATCH_APPLY')
    for(let i=0;i<4;i++){const a=await approval();assert.equal(a.transaction.index,i+1);assert.equal(a.transaction.total,4);assert.equal(read('tracked.txt'),precise);assert.equal(read('other.txt'),'OTHER_BASE');assert.ok(!exists('created.txt'));assert.ok(exists('remove.txt'));await decide(true)}
    await settled('P4_PATCH_APPLY_OK')
    const patchId=receipt().id
    assert.equal(read('tracked.txt'),precise.replace('PRECISE','PATCHED'));assert.equal(read('other.txt'),'OTHER_CHANGED');assert.equal(read('created.txt'),'CREATED');assert.ok(!exists('remove.txt'));assert.equal(receipt().state,'applied')
    const hash=indexHash()
    await send('P4_GIT');await settled('P4_GIT_OK');assert.equal(indexHash(),hash)
    await js('document.querySelector("#workspace-inspect").click()')
    await until(()=>js('!!document.querySelector("#inspect-query")'),'inspector')
    await input('#inspect-query','P4_QUERY_42');await js('document.querySelector("#inspect-run").click()')
    await until(()=>js('document.querySelector("#inspect-result").textContent.includes("visible.txt")'),'direct search result')
    await until(()=>js('!document.querySelector("#inspect-git").disabled'),'direct search action fully settled')
    await js('document.querySelector("#inspect-git").click()')
    await until(()=>js('document.querySelector("#inspect-git").classList.contains("selected")&&!document.querySelector("#inspect-run").disabled'),'git tab ready')
    await js('document.querySelector("#inspect-run").click()')
    await until(()=>js('document.querySelector("#inspect-result").textContent.includes("PATCHED")'),'direct git diff result')
    await js('document.querySelector(".workspace-panel h2 button").click()')
    assert.equal(indexHash(),hash)
    console.log('P4 MULTIFILE CREATE/REPLACE/DELETE, SDK AND DIRECT GIT/SEARCH OK')
    await send('P4_TERMINAL');const shell=await approval();assert.match(shell.cwd,/sub$/);assert.equal(shell.timeoutSeconds,12);await decide(true)
    await until(()=>state().busy&&answer().tools.some(t=>t.live&&t.output.includes('P4_LIVE_FIRST')&&!t.output.includes('P4_LIVE_LAST')),'stream before completion',15000)
    // Compact operation previews no longer auto-expand during streaming.
    await until(()=>js('!!document.querySelector(".operation-preview .tool-event summary")'),'live operation preview')
    await js('document.querySelector(".operation-preview .tool-event summary").click()')
    await until(()=>js('[...document.querySelectorAll("details[open] pre")].some(e=>e.textContent.includes("P4_LIVE_FIRST"))'),'visible streaming output after explicit expansion')
    await settled('P4_TERMINAL_OK')
    await send('P4_TERM_TIMEOUT');await approve();await settled('P4_TERM_TIMEOUT_OK');assert.equal(answer().tools[0].phase,'unknown')
    await send('P4_CANCEL');await approve();await until(()=>exists('sub/cancel-start.txt'),'terminal started');await js('document.querySelector("#send").click()');await until(()=>!state().busy,'cancel')
    assert.equal(answer().runState,'interrupted');assert.equal(answer().tools[0].phase,'unknown');assert.ok(!exists('sub/cancel-late.txt'))
    await send('P4_CANCEL_RESUME');await settled('P4_CANCEL_RESUME_OK')
    console.log('P4 TERMINAL APPROVAL/CWD/LIVE OUTPUT/TIMEOUT/CANCEL OK')
    const beforePid=runtimeInfo().pid, beforeMessages=s().messages.length
    await undoClick(patchId)
    for(let i=0;i<4;i++){const a=await approval();assert.ok(a.transaction.undo);await decide(true)}
    await until(()=>!state().busy,'local undo')
    assert.equal(s().changes.find(r=>r.id===patchId).state,'undone');assert.equal(runtimeInfo().pid,beforePid);assert.equal(s().messages.length,beforeMessages)
    assert.equal(read('tracked.txt'),precise);assert.equal(read('other.txt'),'OTHER_BASE');assert.equal(read('remove.txt'),'REMOVE_ME');assert.ok(!exists('created.txt'))
    await send('P4_UNDO_CONTEXT');await settled('P4_UNDO_CONTEXT_OK')
    write('tracked.txt','EXTERNAL_LATER');await undoClick(editId)
    await until(()=>js('!!document.querySelector(".toast")&&document.querySelector(".toast").textContent.includes("撤销冲突")'),'undo conflict')
    assert.equal(read('tracked.txt'),'EXTERNAL_LATER');assert.equal(state().approval,undefined)
    console.log('P4 EXPLICIT LOCAL UNDO, NATIVE CONTEXT AND CONFLICT PROTECTION OK')
    await send('P4_RESTART_CHANGE');await approve();await approve();await settled('P4_RESTART_CHANGE_OK')
    assert.equal(read('restart.txt'),'P4_RESTART_CONTENT');assert.equal(read('other.txt'),'RESTART_OTHER')
    assertNoRawReceipt()
    await send('P4_APP_CRASH');await approve();await approval()
    assert.ok(!exists('crash-denied-a.txt')&&!exists('crash-denied-b.txt'))
    const sealed=await require('./read-fixture-session.cjs')(store,safeStorage),last=sealed.sessions.find(x=>x.id===id).changes.at(-1)
    assert.equal(last.state,'approving');assert.equal(last.files[0].state,'approved')
    console.log('P4 INTENTIONAL APP CRASH WHILE PATCH AWAITING APPROVAL OK')
    app.exit(73);return
  }
  if(phase==='run2'){
    assert.equal(answer().runState,'interrupted');assert.equal(receipt().state,'interrupted')
    assert.ok(!exists('crash-denied-a.txt')&&!exists('crash-denied-b.txt'));assert.equal(runtimeInfo(),null)
    const original=s().changes.find(c=>c.files.some(f=>f.path==='restart.txt')&&c.state==='applied')
    assert.ok(original)
    await undoClick(original.id);await approve();await approve();await until(()=>!state().busy,'restart undo')
    assert.equal(runtimeInfo(),null);assert.equal(original.state,'undone');assert.ok(!exists('restart.txt'));assert.equal(read('other.txt'),'OTHER_BASE')
    await send('P4_RECOVER');await settled('P4_RECOVER_OK')
    assert.ok(!exists('crash-denied-a.txt')&&!exists('crash-denied-b.txt')&&!exists('sub/cancel-late.txt'))
    assertNoRawReceipt()
    console.log('P4 REOPEN, ENCRYPTED RECEIPT, UNDO WITHOUT MODEL, NO REPLAY OK')
    await send('P4_MID_COMMIT');await approve();await approve()
    await wait(30000);throw Error('expected development fault injection did not exit')
  }
  if(phase==='run3'){
    assert.equal(runtimeInfo(),null)
    assert.equal(answer().runState,'interrupted');assert.equal(receipt().state,'unknown')
    assert.deepEqual(receipt().files.map(f=>f.state),['applied','not_applied'])
    assert.equal(read('mid-crash-a.txt'),'FIRST_DURABLE');assert.ok(!exists('mid-crash-b.txt'))
    const mtime=fs.statSync(path.join(workspace,'mid-crash-a.txt')).mtimeMs
    await send('P4_MID_RECOVER');await settled('P4_MID_RECOVER_OK')
    assert.equal(fs.statSync(path.join(workspace,'mid-crash-a.txt')).mtimeMs,mtime);assert.ok(!exists('mid-crash-b.txt'))
    assertNoRawReceipt();console.log('P4 MID-COMMIT CRASH REOPEN, KNOWN FIRST/UNEXECUTED SECOND, NO REPLAY OK')
    console.log('MANBO P4 OFFLINE UI PASS');app.quit();return
  }
  throw Error('unexpected P4 fixture phase')
}
