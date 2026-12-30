const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {shell,safeStorage,dialog}=require('electron')
const {createHash}=require('node:crypto')
module.exports=async({win,db,store,action,update,state,app,runtimeInfo,autoRefresh})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const phase=process.env.MANBO_P3_TEST_PHASE
  const key='offline-fixture-key',other=key+'-B'
  const keyId=k=>'key-'+createHash('sha256').update(k).digest('hex')
  const record=path.join(store,'sessions.dat')
  const workspace=path.join(path.dirname(store),path.basename(store)+'-workspace')
  const switchedModel='provider/demo-2(ultra)'
  const models=['demo-1',switchedModel]
  const oldId='legacy-p3-fixture-session'
  let user=71,rotated71=false
  const accountCredentials=()=>({access_token:'mba_'+String(user===71&&rotated71?91:user).repeat(26),refresh_token:String(user===71&&rotated71?92:user+1).repeat(26),expires_in:1800,user_id:user,username:'fixture-'+user})
  shell.openExternal=async url=>assert.equal(url,'https://manbo.cloud/api/agent/authorize')
  global.fetch=async(url,options)=>{
    assert.equal(new URL(url).origin,'https://api.manbo.cloud')
    const endpoint=new URL(url).pathname
    const header=options.headers.Authorization
    if(endpoint==='/v1/models'){
      assert.ok([key,other,accountCredentials().access_token].some(k=>header==='Bearer '+k))
      return Response.json({success:true,data:models.map(id=>({id}))})
    }
    if(endpoint==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(endpoint==='/api/agent/exchange')return Response.json(accountCredentials())
    if(endpoint==='/api/agent/refresh'){
      assert.equal(user,71);assert.equal(JSON.parse(options.body).refresh,accountCredentials().refresh_token)
      rotated71=true;return Response.json(accountCredentials())
    }
    if(endpoint==='/api/agent/revoke')return Response.json({revoked:true})
    throw Error('offline test blocked endpoint '+endpoint)
  }
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const js=code=>win.webContents.executeJavaScript(code)
  const session=()=>db.sessions.find(s=>s.id===db.active)
  const answer=()=>session().messages.at(-1)
  const shot=async name=>{
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    win.webContents.invalidate();await wait(180);await win.webContents.capturePage()
    const image=await win.webContents.capturePage();assert.ok(!image.isEmpty())
    fs.writeFileSync(path.join(store,name+'.png'),image.toPNG())
  }
  async function until(fn,label,ms=40000){
    const end=Date.now()+ms
    while(Date.now()<end){if(await fn())return;await wait(120)}
    throw Error('P3 UI timeout '+label+'; '+JSON.stringify({busy:state().busy,answer:answer()?.runState,error:answer()?.error,warning:state().warning}))
  }
  async function send(prompt){
    await until(()=>js('!!document.querySelector("textarea")'),'textarea')
    const init='(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(prompt)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()'
    await js(init)
    await until(()=>js('!document.querySelector("#send").disabled'),'send enabled')
    await js('document.querySelector("#send").click()')
    await until(()=>state().busy||session().messages.at(-2)?.text===prompt,'turn admitted')
  }
  async function settled(expected){
    await until(()=>!state().busy,'turn settled',90000)
    assert.equal(answer().runState,'succeeded',answer().error||'run not succeeded')
    assert.equal(answer().text,expected)
    assert.equal(session().native.data.info.metadata.manboSession,session().id)
    assert.ok(session().native.data.messages.some(m=>m.type==='idle'))
    assert.equal(state().sessions.some(s=>Object.hasOwn(s,'native')),false)
  }
  async function waitApproval(){
    await until(()=>!!state().approval,'approval request',60000)
    await until(()=>js('!!document.querySelector("#allow")'),'approval modal')
  }
  async function approve(allow){
    await waitApproval()
    await js('document.querySelector("'+(allow?'#allow':'#deny')+'").click()')
  }
  async function switchModel(){
    await js('document.querySelector("#model").click()')
    await until(()=>js('!!document.querySelector(".menu")'),'model menu')
    await js('[...document.querySelectorAll(".menu section button")].find(x=>x.textContent.includes("demo-2")).click()')
    await until(()=>session().model===switchedModel,'model change')
  }
  async function select(id){ await action('select',id);update() }
  async function loginAccount(id){
    user=id
    await until(()=>js('!!document.querySelector("#browser")'),'account login')
    await js('document.querySelector("#browser").click()')
    await until(()=>db.profile==='user-'+id&&!!db.key,'account authorized',22000)
    await until(()=>js('!!document.querySelector("#wallet")'),'account desktop')
  }
  function encryptedCheck(){
    const data=fs.readFileSync(record)
    for(const sentinel of [key,other,'LEGACY_CONTEXT_SENTINEL','P3_FIXTURE_FILE_CONTENT','ONE_WRITE_ONLY','MUST_NOT_WRITE',accountCredentials().access_token])
      assert.ok(!data.includes(Buffer.from(sentinel)),'unencrypted fixture in record')
    return data
  }
  function checkNativeRuntime(){
    const dir=runtimeInfo()?.directory
    assert.ok(dir)
    function scan(folder){
      for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
        const p=path.join(folder,entry.name)
        if(entry.isDirectory())scan(p)
        else if(entry.isFile()){
          assert.ok(!/\.sqlite(?:-wal|-shm)?$|\.db(?:-wal|-shm)?$/i.test(entry.name),'plaintext SDK database '+entry.name)
          if(fs.statSync(p).size<24*1024*1024){
            const contents=fs.readFileSync(p)
            for(const sentinel of [key,'LEGACY_CONTEXT_SENTINEL','P3_FIXTURE_FILE_CONTENT'])assert.ok(!contents.includes(Buffer.from(sentinel)),'plaintext native context '+entry.name)
          }
        }
      }
    }
    scan(dir)
  }
  if(phase==='seed'){
    fs.mkdirSync(workspace)
    fs.writeFileSync(path.join(workspace,'fixture.txt'),'P3_FIXTURE_FILE_CONTENT')
    const old={profile:'key',key,account:null,models,sessions:[{id:oldId,title:'legacy fixture',model:'demo-1',
      root:fs.realpathSync.native(workspace),messages:[{role:'user',text:'LEGACY_CONTEXT_SENTINEL'},{role:'assistant',model:'demo-1',text:'legacy visible answer',tools:[]}]}],
      active:oldId,profiles:{'user-19':{sessions:[{id:'hidden-user19',title:'other user hidden',model:'demo-1',root:'',messages:[]}],active:'hidden-user19'},
      'user-71':{sessions:[{id:'legacy-account71',title:'legacy account history',model:'demo-1',root:'',messages:[{role:'user',text:'ACCOUNT71_LEGACY'},{role:'assistant',text:'old account response',model:'demo-1',tools:[]}]}],active:'legacy-account71'}}}
    fs.writeFileSync(record,await safeStorage.encryptStringAsync(JSON.stringify(old)))
    encryptedCheck()
    console.log('P3 SYNTHETIC V0.3.0 SEED OK');app.exit(0);return
  }
  assert.equal(db.profile,keyId(key))
  assert.equal(db.schemaVersion,5)
  assert.ok(db.profiles['user-19'].sessions.some(s=>s.id==='hidden-user19'))
  assert.equal(runtimeInfo(),null,'startup must not spawn a model worker')
  if(phase==='run1'){
    assert.ok(state().legacyAvailable,'legacy history remains explicitly importable')
    assert.ok(state().sessions.every(s=>s.id!==oldId),'shared legacy history must not be auto-assigned')
    let confirmCount=0
    dialog.showMessageBox=async(_win,opt)=>{assert.match(opt.message,/旧版 API Key 会话/);return {response:++confirmCount===1?1:0}}
    await until(()=>js('!!document.querySelector("#import-legacy")'),'legacy import option')
    await js('document.querySelector("#import-legacy").click()')
    await until(()=>confirmCount===1,'legacy import cancelled');await wait(500)
    assert.ok(state().legacyAvailable);assert.equal(runtimeInfo(),null)
    await js('document.querySelector("#import-legacy").click()')
    await until(()=>!state().legacyAvailable&&db.active===oldId,'legacy import confirmed')
    assert.equal(runtimeInfo(),null,'import must not send a prompt')
    assert.equal(session().native,undefined)
    await send('P3_READ');await settled('P3_READ_OK')
    const nativeId=session().native.data.info.id, firstPid=runtimeInfo().pid
    assert.ok(answer().tools.some(t=>t.phase==='completed'&&t.output==='P3_FIXTURE_FILE_CONTENT'))
    checkNativeRuntime();encryptedCheck()
    console.log('P3 MIGRATION, REAL SDK TOOLS, ENCRYPTED RECORD OK')
    await send('P3_FOLLOWUP');await settled('P3_NATIVE_HISTORY_OK')
    assert.equal(runtimeInfo().pid,firstPid);assert.equal(runtimeInfo().nativeID,nativeId)
    console.log('P3 SAME HOST NATIVE HISTORY OK')
    await switchModel()
    await send('P3_SWITCH_MODEL');await settled('P3_SWITCH_MODEL_OK')
    assert.equal(session().native.data.info.id,nativeId)
    assert.notEqual(runtimeInfo().pid,firstPid)
    const oldNative=JSON.stringify(session().native)
    await js('document.querySelector("#new").click()')
    await until(()=>db.active!==oldId,'new session')
    await send('P3_NEW');await settled('P3_NEW_OK')
    assert.notEqual(session().native.data.info.id,nativeId)
    await select(oldId)
    assert.equal(JSON.stringify(session().native),oldNative)
    const secondRoot=path.join(workspace,'second-workspace');fs.mkdirSync(secondRoot)
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[store]})
    await assert.rejects(action('folder'),/请选择本机项目子目录/);assert.equal(db.active,oldId)
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[secondRoot]})
    await until(()=>js('!document.querySelector("#folder")&&!!document.querySelector("#workspace-inspect")'),'existing chat uses workspace inspector')
    await js('document.querySelector("#workspace-inspect").click()')
    await until(()=>js('!!document.querySelector(".workspace-panel #workspace-folder")'),'workspace directory selection')
    await js('document.querySelector("#workspace-folder").click()')
    await until(()=>session()?.root===fs.realpathSync.native(secondRoot)&&db.active!==oldId,'workspace change creates session')
    await send('P3_NEW');await settled('P3_NEW_OK')
    await select(oldId);assert.equal(JSON.stringify(session().native),oldNative)
    console.log('P3 MODEL SWITCH, SESSION AND WORKSPACE BOUNDARIES OK')
    await send('P3_DENY');await approve(false);await settled('P3_DENIED_OK')
    assert.ok(answer().tools.some(t=>t.phase==='not_executed'&&t.decision==='denied'))
    assert.ok(!fs.existsSync(path.join(workspace,'denied.txt')))
    await send('P3_CANCEL');await waitApproval()
    await js('document.querySelector("#stop-task").click()')
    await until(()=>!state().busy,'cancelled',20000)
    assert.equal(answer().runState,'interrupted');assert.ok(answer().tools.some(t=>t.phase==='not_executed'))
    assert.ok(!fs.existsSync(path.join(workspace,'cancelled.txt')))
    await until(()=>js('!!document.querySelector("#resume")'),'explicit resume offered')
    await js('document.querySelector("#resume").click()')
    await until(()=>state().busy||answer().text==='P3_RESUME_OK','resume started')
    await settled('P3_RESUME_OK')
    assert.equal(session().messages.at(-2).localResume,1)
    assert.equal(session().messages.at(-2).text,'继续上次任务')
    await until(()=>js('!!document.querySelector(".resume-marker")&&!document.body.innerText.includes("根据本机操作记录先核对已执行和结果未知事项")'),'system resume prompt not displayed as user message')
    assert.equal(session().recovery.length,0)
    console.log('P3 DENY, STOP, EXPLICIT RESUME OK')
    await send('P3_TERMINAL_STOP');await approve(true)
    const terminalFile=path.join(workspace,'terminal-once.txt')
    await until(()=>fs.existsSync(terminalFile),'approved terminal started',15000)
    const terminalTime=fs.statSync(terminalFile).mtimeMs
    await js('document.querySelector("#send").click()')
    await until(()=>!state().busy,'running terminal stopped',20000)
    assert.equal(answer().runState,'interrupted')
    assert.ok(answer().tools.some(t=>t.name==='run_terminal'&&t.phase==='unknown'))
    const interrupted=answer(),oldTurn=interrupted.turnId
    await until(()=>js('!!document.querySelector("#resume")&&!!document.querySelector(".message-error")'),'old interrupted prompt and red card')
    await shot('manual-send-before')
    // A rejected admission is not a new turn and must not dismiss the prompt.
    const beforeCount=session().messages.length
    await assert.rejects(action('send',{text:'not admitted',documentIds:['invalid-document-id']}))
    assert.equal(session().messages.length,beforeCount)
    assert.ok(state().sessions.find(s=>s.id===oldId).recoveryAvailable)
    fs.writeFileSync(path.join(workspace,'regex-compat.txt'),'Inspect P3_REGEX_MATCH_A\nPROJECT SKILL P3_REGEX_MATCH_B\nroutine P3_REGEX_MATCH_C\nother\n')
    await send('P3_TERM_RESUME')
    await until(async()=>state().busy&&answer().tools.some(t=>t.name==='search_files'&&t.phase==='completed')&&!state().sessions.find(s=>s.id===oldId).recoveryAvailable&&await js('!document.querySelector("#resume")&&!!document.querySelector(".message-error")'),'manual new turn hides old prompt while actual SDK search runs')
    assert.ok(session().recovery.includes(oldTurn),'safety ledger must survive until native checkpoint')
    assert.equal(interrupted.runState,'interrupted')
    const admitted=await require('./read-fixture-session.cjs')(store,safeStorage)
    const durable=admitted.sessions.find(s=>s.id===oldId)
    assert.deepEqual(durable.messages.at(-2).recoveryAcknowledged,[oldTurn])
    assert.ok(durable.recovery.includes(oldTurn));assert.equal(durable.messages.at(-1).runState,'running')
    const searches=answer().tools.filter(t=>t.name==='search_files')
    assert.equal(searches.length,2,'only one deliberate corrected reissue')
    assert.equal(searches[0].phase,'failed')
    assert.match(searches[0].output,/操作失败 正则表达式无效.*请修正模式或改用文本搜索/)
    assert.equal(searches[1].phase,'completed')
    const result=searches[1].output
    for(const name of ['P3_REGEX_MATCH_A','P3_REGEX_MATCH_B','P3_REGEX_MATCH_C'])assert.ok(result.includes(name))
    await shot('manual-send-running')
    await settled('P3_TERM_RESUME_OK')
    assert.equal(fs.statSync(terminalFile).mtimeMs,terminalTime)
    console.log('P3 RUNNING TERMINAL STOP, UNKNOWN OUTCOME, MANUAL PROMPT DISMISSED, REGEX CORRECTED RETRY, NO REPLAY OK')
    await send('P3_CRASH_AFTER_TOOL');await approve(true)
    await until(()=>!state().busy,'worker crash',25000)
    assert.equal(answer().runState,'interrupted')
    assert.ok(answer().tools.some(t=>t.phase==='completed'&&t.output==='已写入 once.txt'))
    assert.equal(fs.readFileSync(path.join(workspace,'once.txt'),'utf8'),'ONE_WRITE_ONLY')
    assert.ok(session().recovery.length)
    console.log('P3 WORKER CRASH AFTER APPROVED WRITE RECORDED OK')
    await send('P3_APP_CRASH');await waitApproval()
    await until(()=>js('!document.querySelector("#resume")&&!!document.querySelector(".message-error")'),'later manual send dismisses old prompt before crash')
    const saved=await require('./read-fixture-session.cjs')(store,safeStorage)
    const savedSession=saved.sessions.find(s=>s.id===oldId),last=savedSession.messages.at(-1)
    assert.ok(savedSession.messages.at(-2).recoveryAcknowledged?.length)
    assert.equal(last.runState,'running');assert.ok(last.tools.some(t=>t.phase==='awaiting_approval'))
    console.log('P3 ABRUPT APP EXIT WITH DURABLE PENDING APPROVAL OK')
    app.exit(73);return
  }
  if(phase==='run2'){
    assert.equal(db.active,oldId)
    assert.equal(answer().runState,'interrupted')
    assert.ok(answer().tools.some(t=>t.phase==='not_executed'))
    assert.ok(session().recovery.length>=2)
    assert.ok(!fs.existsSync(path.join(workspace,'app-crash-denied.txt')))
    await until(()=>js('!!document.querySelector("#resume")&&!!document.querySelector(".message-error")'),'new interruption replaces earlier hidden prompt on cold reopen')
    assert.ok(session().messages.at(-2).recoveryAcknowledged?.length)
    await shot('new-interruption-after-reopen')
    const before=fs.statSync(path.join(workspace,'once.txt')).mtimeMs
    const nativeId=session().native.data.info.id
    await send('P3_RECOVER');await settled('P3_RECOVER_OK')
    assert.equal(session().native.data.info.id,nativeId);assert.equal(session().recovery.length,0)
    assert.equal(fs.statSync(path.join(workspace,'once.txt')).mtimeMs,before)
    assert.ok(!fs.existsSync(path.join(workspace,'app-crash-denied.txt')))
    console.log('P3 APP REOPEN NATIVE + CRASH JOURNAL NO REPLAY OK')
    const original=JSON.stringify(session().native)
    await action('logout');update();assert.equal(runtimeInfo(),null)
    await action('login',other);update()
    assert.equal(db.profile,keyId(other))
    assert.ok(db.sessions.every(s=>s.id!==oldId))
    await send('P3_OTHER_KEY');await settled('P3_OTHER_KEY_OK')
    await action('logout');update()
    await loginAccount(71)
    await send('P3_OTHER_ACCOUNT_71');await settled('P3_OTHER_ACCOUNT_OK')
    const accountSession=session().id,accountNative=session().native.data.info.id
    const accountPid=runtimeInfo().pid,priorKey=db.key
    db.account.expires=Date.now()+1000;await autoRefresh()
    assert.notEqual(db.key,priorKey);assert.equal(db.key,accountCredentials().access_token)
    await send('P3_ACCOUNT_ROTATED');await settled('P3_ACCOUNT_ROTATED_OK')
    assert.equal(runtimeInfo().pid,accountPid);assert.equal(session().native.data.info.id,accountNative)
    console.log('P3 NATIVE HOST CONTINUES WITH ROTATED ACCOUNT CREDENTIAL OK')
    await action('logout');update()
    await loginAccount(72)
    assert.ok(db.sessions.every(s=>s.id!==accountSession))
    await send('P3_OTHER_ACCOUNT_72');await settled('P3_OTHER_ACCOUNT_OK')
    await action('logout');update()
    await loginAccount(71)
    assert.equal(session().id,accountSession);assert.equal(session().native.data.info.id,accountNative)
    assert.equal(runtimeInfo(),null)
    await send('P3_ACCOUNT_RETURN');await settled('P3_ACCOUNT_RETURN_OK')
    await action('logout');update()
    await action('login',key);update()
    assert.equal(session().id,oldId);assert.equal(JSON.stringify(session().native),original)
    assert.equal(runtimeInfo(),null)
    encryptedCheck()
    console.log('P3 DIFFERENT API KEY AND ACCOUNT ISOLATION, ORIGINAL NATIVE RESTORE OK')
    console.log('MANBO P3 OFFLINE RUNTIME UI PASS')
    app.quit();return
  }
  throw Error('unknown isolated P3 test phase')
}
