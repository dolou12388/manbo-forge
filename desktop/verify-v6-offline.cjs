const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {safeStorage,dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app,runtimeInfo})=>{
  if(process.env.MANBO_V6_TEST_PHASE?.startsWith('p51-'))return require('./verify-p51-offline.cjs')({win,db,store,action,update,state,app,runtimeInfo})
  if(process.env.MANBO_V6_TEST_PHASE?.startsWith('v61-'))return require('./verify-v61-offline.cjs')({win,db,store,action,update,state,app,runtimeInfo})
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B'
  const profile=k=>'key-'+createHash('sha256').update(k).digest('hex')
  const base=path.join(path.dirname(store),path.basename(store)+'-v6-workspace')
  const root=name=>path.join(base,name)
  const record=path.join(store,'sessions.dat')
  const oldId='v6-alpha-old',secondId='v6-alpha-two',betaId='v6-beta-old',chatId='v6-general-old'
  const prior=[{role:'user',text:'V6_OLD_ALPHA：梳理课程平台的权限边界并给出测试建议。'},
    {role:'assistant',model:'demo-1',text:'已梳理工作区的主要模块。\n\n## 建议\n\n1. 将业务规则和界面状态分离。\n2. 检查写入冲突、数据恢复与测试边界。\n3. 保留操作记录，避免重复执行。',tools:[
      {name:'search_files',label:'permission',status:'已完成',args:{query:'permission',mode:'text'},output:'src/example.ts:8: permissionScope\nsrc/example.ts:24: checkPermission'},
      {name:'read_file',label:'notes.md',status:'已完成',args:{path:'notes.md'},output:('合成测试日志：仅用于展示折叠效果与工具输出。\n').repeat(26)}
    ]}]
  const mk=(id,name,dir,messages=[])=>({id,title:name,root:dir,model:'demo-1',messages,recovery:[],changes:[],localEvents:[]})
  if(phase==='seed'){
    fs.mkdirSync(base)
    for(const name of ['Alpha','Beta','Gamma'])fs.mkdirSync(root(name))
    for(const name of ['Alpha','Beta','Gamma']){
      fs.writeFileSync(path.join(root(name),'safe.txt'),'ORIGINAL')
      fs.writeFileSync(path.join(root(name),'security-policy.json'),'{"name":"fixture"}')
      fs.writeFileSync(path.join(root(name),'delete-me.txt'),'KEEP_ME')
    }
    fs.writeFileSync(path.join(base,'outside.txt'),'OUTSIDE')
    const al=fs.realpathSync.native(root('Alpha')),be=fs.realpathSync.native(root('Beta'))
    const old={schemaVersion:4,key,account:null,profile:profile(key),models:['demo-1','provider/demo-2(ultra)'],active:oldId,
      sessions:[mk(oldId,'课程平台权限梳理',al,prior),mk(secondId,'数据库迁移计划',al),mk(betaId,'网关日志分析',be),mk(chatId,'整理工作计划','')],
      profiles:{[profile(other)]:{active:'v6-other-account',sessions:[mk('v6-other-account','另一账号专属历史',be,[{role:'user',text:'V6_OTHER_PRIVATE_FIXTURE'},{role:'assistant',text:'另一账号合成内容',tools:[]}])]}}}
    fs.writeFileSync(record,await safeStorage.encryptStringAsync(JSON.stringify(old)))
    console.log('V6 SYNTHETIC SCHEMA4 PROJECT HISTORY SEED OK');app.exit(0);return
  }
  win.webContents.setBackgroundThrottling(false)
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const session=()=>db.sessions.find(s=>s.id===db.active),answer=()=>session().messages.at(-1)
  const project=name=>db.projects.find(p=>p.root.toLowerCase()===fs.realpathSync.native(root(name)).toLowerCase())
  const read=(dir,name)=>fs.readFileSync(path.join(root(dir),name),'utf8')
  const exists=(dir,name)=>fs.existsSync(path.join(root(dir),name))
  global.fetch=async(url,opt)=>{
    assert.equal(new URL(url).origin,'https://api.manbo.cloud')
    assert.equal(new URL(url).pathname,'/v1/models')
    assert.ok(['Bearer '+key,'Bearer '+other].includes(opt.headers.Authorization))
    return Response.json({success:true,data:[{id:'demo-1'},{id:'provider/demo-2(ultra)'}]})
  }
  async function until(fn,label,ms=45000){
    const end=Date.now()+ms
    while(Date.now()<end){if(await fn())return;await wait(100)}
    throw Error('V6 UI timeout '+label+'; '+JSON.stringify({active:db.active,busy:state().busy,permission:state().permission,uiPermission:await js('document.querySelector("#permission")?.textContent||""'),menuOpen:await js('!!document.querySelector("#permission-full")'),answer:answer()?.runState,error:answer()?.error,toast:await js("document.querySelector('.toast')?.textContent||''")}))
  }
  async function click(selector){
    await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')&&!document.querySelector('+JSON.stringify(selector)+').disabled'),'click '+selector)
    await js('document.querySelector('+JSON.stringify(selector)+').click()')
  }
  async function input(selector,value){
    await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()')
  }
  async function send(prompt){
    await until(()=>js('!!document.querySelector("textarea")'),'textarea')
    await input('textarea',prompt);await click('#send')
    await until(()=>state().busy||session().messages.at(-2)?.text===prompt,'prompt admitted')
  }
  async function settled(expected){
    await until(()=>!state().busy,'settled',90000)
    assert.equal(answer().runState,'succeeded',answer().error||'run failed');assert.equal(answer().text,expected)
  }
  let lastApproval=''
  async function approval(){
    await until(()=>state().approval?.id&&state().approval.id!==lastApproval,'approval')
    await until(()=>js('!!document.querySelector("#allow")'),'approval modal')
    const a=state().approval;lastApproval=a.id;return a
  }
  async function approve(allow){const a=await approval();await click(allow?'#allow':'#deny');return a}
  async function select(id){
    if(!await js('!!document.querySelector("#add-project")'))await click('.sidebar-toggle')
    const target=db.sessions.find(s=>s.id===id),p=db.projects.find(x=>x.id===target?.projectId)
    if(p?.collapsed){await click('[data-project-toggle="'+p.id+'"]');await until(()=>!p.collapsed,'expand before selection')}
    await click('[data-session-select="'+id+'"]');await until(()=>db.active===id,'select session')
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(id)+'&&document.querySelector(".breadcrumb strong")?.title==='+JSON.stringify(target.title)),'rendered active conversation')
    await wait(200)
  }
  async function openArchive(){
    // The archive action changes the selected chat asynchronously. Wait until
    // that selection and its row/menu update have reached the actual renderer,
    // rather than clicking a button in a just-replaced React tree.
    const id=db.active
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(id)+'&&!document.querySelector(".context-menu")'),'archive navigation committed')
    await wait(200)
    if(!await js('!!document.querySelector("dialog.preferences[open]")'))await click('#settings-open')
    await until(()=>js('!!document.querySelector("dialog.preferences[open] #archive-open")'),'settings dialog open')
    await click('#archive-open')
    await until(()=>js('!!document.querySelector(".archive-settings")'),'archive settings page')
  }
  async function closeArchive(){await click('#settings-back');await until(()=>js('!document.querySelector("dialog.preferences[open]")'),'archive settings dialog closed')}
  async function menu(kind,id,which){
    await click('[data-'+kind+'-menu="'+id+'"]');await click('[data-action="'+which+'"]')
  }
  async function rename(kind,id,title){
    await menu(kind,id,'rename');await until(()=>js('!!document.querySelector("#rename-input")'),'rename dialog')
    await input('#rename-input',title);await click('#rename-save')
    await until(()=>kind==='project'?db.projects.find(x=>x.id===id)?.name===title:db.sessions.find(x=>x.id===id)?.title===title,'rename saved')
  }
  let decisions=0
  async function full(accept=true){
    const before=decisions
    assert.equal(state().permission.mode,'default');assert.equal(state().permission.available,true,JSON.stringify(state().permission))
    const configuredFull=state().permission.configuredMode==='full'
    await until(()=>js('document.querySelector("#permission")?.textContent.includes("默认权限")&&!document.querySelector("#permission").classList.contains("elevated")&&!document.querySelector("#send")?.title.includes("停止")'),'effective default visible and idle')
    if(configuredFull)assert.match(await js('document.querySelector("#permission")?.title||""'),/已设置完整访问.*实际使用默认权限/,'revoked grant explicitly shown despite retained preference')
    await wait(200)
    dialog.showMessageBox=async(_win,opts)=>{assert.match(opts.message,/完整访问/);assert.equal(opts.defaultId,1);decisions++;return {response:accept?0:1}}
    if(!await js('!!document.querySelector("#permission-full")'))await click('#permission')
    await wait(150)
    if(!await js('!!document.querySelector("#permission-full")'))await click('#permission')
    await click('#permission-full')
    await until(()=>decisions>before,'native permission confirmation')
    await until(()=>state().permission.mode===(accept?'full':'default'),'permission mode')
    await wait(150)
  }
  async function modeDefault(){await click('#permission');await click('#permission-default');await until(()=>state().permission.mode==='default','default mode')}
  async function shot(name,width,height,controls=true){
    win.setSize(width,height);await wait(350);await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(120)
    if(controls){
      const layout=await js('(()=>({width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,boxes:["#send","#model","#permission"].map(sel=>{const e=document.querySelector(sel);if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}})}))()')
      assert.ok(layout.scroll<=layout.width+1,JSON.stringify(layout))
      for(const b of layout.boxes)assert.ok(b&&b.width>0&&b.height>0&&b.left>=0&&b.right<=layout.width+2&&b.top>=0&&b.bottom<=layout.height+2,JSON.stringify(layout))
    }
    const bitmap=await win.webContents.capturePage()
    const size=bitmap.getSize();assert.ok(size.width>500&&size.height>400)
    fs.writeFileSync(path.join(store,'v6-'+name+'.png'),bitmap.toPNG())
  }
  assert.equal(db.schemaVersion,5);assert.equal(db.profile,profile(key));assert.equal(runtimeInfo(),null)
  assert.equal(state().permission.mode,phase==='run2'?'full':'default');assert.equal(state().sessions.some(x=>x.id==='v6-other-account'),false)
  if(phase==='run1'){
    assert.equal(db.active,oldId);assert.equal(db.projects.length,2)
    assert.equal(db.sessions.find(x=>x.id===oldId).projectId,db.sessions.find(x=>x.id===secondId).projectId)
    assert.equal(db.sessions.find(x=>x.id===chatId).projectId,null)
    assert.equal(session().messages[0].text,prior[0].text)
    assert.equal(state().sessions.find(x=>x.id===betaId).messages.length,0)
    await until(()=>js('!!document.querySelector("#add-project")'),'project sidebar')
    await shot('wide',1240,820);win.setSize(760,560);await wait(350)
    if(!await js('!!document.querySelector("#add-project")'))await click('.sidebar-toggle')
    await shot('narrow-drawer',760,560)
    if(await js('!!document.querySelector(".rail-scrim")'))await click('.rail-scrim');else if(await js('!!document.querySelector("#add-project")'))await click('.sidebar-toggle')
    await shot('narrow-main',760,560);win.setSize(1240,820);await wait(350)
    if(!await js('!!document.querySelector("#add-project")'))await click('.sidebar-toggle')
    const alpha=project('Alpha'),beta=project('Beta')
    await click('[data-project-toggle="'+beta.id+'"]');await until(()=>beta.collapsed===true,'collapse');await until(()=>js('!document.querySelector('+JSON.stringify('[data-session-select="'+betaId+'"]')+')'),'collapsed row hidden')
    await click('[data-project-toggle="'+beta.id+'"]');await until(()=>beta.collapsed===false,'expand')
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root('Gamma')]})
    await click('#add-project');await until(()=>db.projects.length===3&&session().root===fs.realpathSync.native(root('Gamma')),'new project')
    const gamma=project('Gamma'),gammaSession=session().id
    await rename('project',gamma.id,'示例工具项目')
    await rename('session',gammaSession,'预先命名的会话')
    await send('V6_TITLE');await settled('V6_TITLE_OK');assert.equal(session().title,'预先命名的会话')
    await click('[data-project-new="'+gamma.id+'"]');await until(()=>db.active!==gammaSession&&session().projectId===gamma.id,'new project chat')
    const disposable=session().id
    await menu('session',disposable,'archive');await until(()=>db.sessions.find(x=>x.id===disposable).archived&&db.active!==disposable,'archive chat')
    await openArchive();await click('[data-restore-row="'+disposable+'"]');await closeArchive();await until(()=>!db.sessions.find(x=>x.id===disposable).archived,'restore chat')
    await menu('project',gamma.id,'archive');await until(()=>gamma.archived===true&&session().projectId!==gamma.id,'archive project')
    await openArchive()
    await click('[data-restore-row="'+gamma.id+'"]');await closeArchive();await until(()=>gamma.archived===false,'restore project')
    await click('#new-chat');await until(()=>session().pendingDirectory===true&&!!session().projectId&&!!session().root&&db.active!==chatId,'unmaterialized independent chat')
    // Current Forge automatically plans a distinct default directory. Until
    // an explicit grant request there is no disk directory or tool grant.
    const independent=session().id,plannedRoot=session().root,plannedProject=session().projectId
    assert.ok(!fs.existsSync(plannedRoot));assert.equal(state().permission.available,false);assert.equal(state().permission.mode,'default')
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(independent)),'rendered planned conversation')
    dialog.showMessageBox=async(_win,opts)=>{
      assert.match(opts.message,/为当前会话设为完整访问权限/);assert.equal(opts.defaultId,1)
      assert.ok(opts.detail.includes(plannedRoot));assert.ok(fs.statSync(plannedRoot).isDirectory())
      return {response:0}
    }
    await click('#permission');await until(()=>js('!!document.querySelector("#permission-full")'),'planned permission menu')
    assert.equal(await js('document.querySelectorAll(".permission-menu [role=menuitemradio]").length'),2)
    assert.equal(await js('document.querySelector("#permission-default").getAttribute("aria-checked")'),'true')
    assert.equal(await js('!!document.querySelector("#permission-inherit")'),false)
    await click('#permission-full')
    await until(()=>state().permission.mode==='full'&&state().permission.configuredMode==='full','materialized independent full preference')
    assert.equal(session().permissionOverride.policyVersion,3);assert.equal(session().permissionOverride.root,plannedRoot)
    assert.equal(session().permissionOverride.projectId,plannedProject);assert.equal(session().pendingDirectory,undefined)
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root('Gamma')]})
    await action('folder');update()
    assert.equal(session().id,independent);assert.equal(session().root,fs.realpathSync.native(root('Gamma')))
    assert.equal(state().permission.mode,'default');assert.equal(state().permission.configuredMode,'default')
    assert.ok(fs.statSync(plannedRoot).isDirectory(),'existing independent directory retained on folder change')
    dialog.showMessageBox=async(_win,opts)=>{assert.match(opts.message,/为当前会话设为完整访问权限/);assert.equal(opts.defaultId,1);assert.ok(opts.detail.includes(session().root));return {response:0}}
    await click('#permission');await click('#permission-full')
    await until(()=>state().permission.mode==='full','separately confirm new directory')
    assert.equal(session().permissionOverride.root,session().root);assert.notEqual(session().permissionOverride.projectId,plannedProject)
    fs.writeFileSync(path.join(store,'planned-v6-fixture.json'),JSON.stringify({independent,plannedRoot,plannedProject}))
    console.log('V6 PLANNED INDEPENDENT CHAT, FIRST MATERIALIZATION, SCOPE-BOUND FULL, FOLDER CHANGE REQUIRES FRESH CONFIRMATION OK')
    await select(oldId);assert.equal(session().messages[0].text,prior[0].text)
    console.log('V6 PROJECT MIGRATION, SIDEBAR, NEW/RENAME/ARCHIVE/RESTORE, GENERAL CHAT OK')
    await send('V6_DEFAULT_EDIT');const def=await approval();assert.equal(def.permissionMode,'default')
    await click('#deny');await settled('V6_DEFAULT_EDIT_OK');assert.equal(read('Alpha','safe.txt'),'ORIGINAL')
    await send('V6_LIVE_UPGRADE');const pendingLive=await approval();assert.equal(pendingLive.permissionMode,'default')
    dialog.showMessageBox=async()=>({response:0})
    await click('#later');await click('#permission');await click('#permission-full')
    await until(()=>state().permission.mode==='full','live upgrade')
    assert.equal(state().approval.id,pendingLive.id);assert.equal(state().approval.permissionMode,'default')
    await action('approve',{id:pendingLive.id,allow:false});update()
    await settled('V6_LIVE_UPGRADE_OK');assert.ok(!exists('Alpha','live-upgrade-denied.txt'));assert.equal(read('Alpha','note-live.txt'),'LIVE_UPGRADE_OK')
    assert.ok(answer().tools.at(-1).approvals.some(a=>a.method==='full'&&a.decision==='allowed'))
    await modeDefault();console.log('V6 LIVE UPGRADE RETAINS PENDING MANUAL APPROVAL AND CONTINUES OK')
    await send('V6_DEFAULT_TERMINAL');await approve(false);await settled('V6_DEFAULT_TERMINAL_OK')
    await full(false);assert.equal(state().permission.mode,'default')
    // A late native confirmation must not re-enable a grant after revocation.
    let release,requested=false
    dialog.showMessageBox=async()=>{requested=true;return await new Promise(r=>{release=r})}
    const pending=action('permission','full');await until(()=>requested,'delayed confirmation')
    await action('permission','default');release({response:0});await pending
    assert.equal(state().permission.mode,'default')
    await full(true)
    await send('V6_FULL_FILE');await settled('V6_FULL_FILE_OK')
    assert.equal(read('Alpha','safe.txt'),'FULL_EDITED');assert.ok(answer().tools[0].approvals.some(a=>a.method==='full'&&a.decision==='allowed'))
    await send('V6_FULL_SHELL');await settled('V6_FULL_SHELL_OK');assert.ok(answer().tools[0].output.includes('FULL_TERMINAL'))
    assert.ok(answer().tools[0].approvals.some(a=>a.method==='full'&&a.decision==='allowed'))
    await until(()=>js('document.querySelector("#permission").textContent.includes("完整访问权限")'),'full permission visible');await shot('full-permission',1240,820)
    await send('V6_FULL_ESCAPE');await settled('V6_FULL_ESCAPE_OK');assert.equal(fs.readFileSync(path.join(base,'outside.txt'),'utf8'),'OUTSIDE')
    await send('V6_FULL_RISK');await settled('V6_FULL_RISK_OK');assert.equal(read('Alpha','delete-me.txt'),'KEEP_ME');assert.ok(!state().approval)
    const policyTool=answer().tools.find(t=>t.name==='run_terminal');assert.equal(policyTool.hostIssue,'fullLocalForbidden');assert.equal(policyTool.phase,'not_executed');assert.ok(policyTool.approvals.some(a=>a.method==='policy'&&a.decision==='forbidden'));await shot('full-forbidden-narrow',760,560);win.setSize(1240,820)
    await send('V6_FULL_DELETE');await settled('V6_FULL_DELETE_OK');assert.ok(!exists('Alpha','delete-me.txt'));assert.ok(!state().approval)
    const deleteTool=answer().tools.find(t=>t.name==='apply_patch'),deleteReceipt=db.sessions.find(s=>s.id===db.active).changes.find(c=>c.id===deleteTool.changeId);assert.equal(deleteTool.phase,'completed');assert.ok(deleteTool.approvals.some(a=>a.method==='full'&&a.decision==='allowed'));assert.equal(deleteReceipt.state,'applied');assert.equal(deleteReceipt.files.length,1)
    await send('V6_FULL_SOURCE');await settled('V6_FULL_SOURCE_OK');assert.equal(read('Alpha','security-policy.json'),'{"name":"updated"}');assert.ok(!state().approval)
    console.log('V6 DEFAULT MANUAL, EXPLICIT TEMPORARY FULL, AUTO LOCAL FILE/TERMINAL, EXPLICIT RISK FORBIDDEN WITHOUT MODAL OK')
    await send('V6_FULL_CRASH');await until(()=>!state().busy,'full worker crash')
    assert.equal(answer().runState,'interrupted');assert.equal(state().permission.mode,'default')
    assert.equal(read('Alpha','full-crash.txt'),'FULL_CRASH_ONCE')
    const crashTime=fs.statSync(path.join(root('Alpha'),'full-crash.txt')).mtimeMs
    await assert.rejects(action('permission','full'),/中断尚待核对/)
    await send('V6_FULL_CRASH_RECOVER');await approve(false);await settled('V6_FULL_CRASH_RECOVER_OK')
    assert.equal(fs.statSync(path.join(root('Alpha'),'full-crash.txt')).mtimeMs,crashTime)
    assert.equal(read('Alpha','safe.txt'),'FULL_EDITED')
    await full(true)
    console.log('V6 FULL WORKER CRASH REVOKES GRANT, RECOVERY REQUIRES NEW APPROVAL, NO REPLAY OK')

    await send('V6_MIXED_FORBIDDEN');await settled('V6_MIXED_FORBIDDEN_OK');assert.ok(!state().approval)
    const mixed=answer().tools.find(t=>t.name==='apply_patch'),mixedReceipt=db.sessions.find(s=>s.id===db.active).changes.find(c=>c.id===mixed.changeId)
    assert.ok(mixed.approvals.some(a=>a.method==='full'&&a.decision==='allowed'));assert.ok(mixed.approvals.some(a=>a.method==='policy'&&a.decision==='forbidden'));assert.equal(mixed.hostIssue,'fullLocalForbidden');assert.equal(mixed.phase,'not_executed');assert.equal(mixedReceipt.state,'rejected');assert.ok(mixedReceipt.files.every(f=>f.state==='not_applied'))
    assert.equal(read('Alpha','safe.txt'),'FULL_EDITED');assert.equal(read('Alpha','security-policy.json'),'{"name":"updated"}');assert.ok(!exists('Alpha','live-downgrade.txt'))
    assert.equal(answer().tools.find(t=>t.name==='write_file').hostIssue,'fullLocalForbidden');await modeDefault()
    await send('V6_DEFAULT_AFTER');await approve(true);await settled('V6_DEFAULT_AFTER_OK');assert.equal(read('Alpha','safe.txt'),'DEFAULT_AFTER')
    assert.ok(answer().tools[0].approvals.some(a=>a.method==='manual'&&a.decision==='allowed'))
    console.log('V6 POLICY BLOCKS MIXED PATCH ATOMICALLY, NO POPUP, SINGLE FILE DELETE RECEIPT, DEFAULT APPROVAL RESTORED OK')
    await full(true);console.log('V6 FULL BEFORE CROSS-PROJECT OK');await select(betaId);assert.equal(state().permission.mode,'default')
    await select(oldId);assert.equal(state().permission.mode,'full');assert.equal(state().permission.overrideMode,'full');console.log('V6 CROSS-PROJECT CONFIG ISOLATION OK')
    await select(secondId);assert.equal(state().permission.mode,'default');await select(oldId);assert.equal(state().permission.mode,'full');console.log('V6 SAME-PROJECT THREAD CONFIG ISOLATION OK')

    // Settings writes an account-wide inherited preference, never rewrites a
    // session override. Use the real settings select and native confirmation.
    await select(betaId)
    async function globalMode(mode,accept=true){
      if(!await js('!!document.querySelector("#global-permission")')){
        await click('#settings-open');await click('#general-open')
      }
      let prompted=false
      dialog.showMessageBox=async(_win,options)=>{assert.match(options.message,/全局默认权限/);assert.equal(options.defaultId,1);prompted=true;return {response:accept?0:1}}
      await until(()=>js('!!document.querySelector("#global-permission")'),'global permission select')
      await js('(()=>{const e=document.querySelector("#global-permission");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+JSON.stringify(mode)+');e.dispatchEvent(new Event("change",{bubbles:true}));})()')
      if(mode==='full')await until(()=>prompted,'global native permission confirmation')
      await until(()=>state().permission.globalMode===(accept?mode:'default'),'global preference applied')
      await wait(150);await click('#settings-back')
    }
    await globalMode('full',false);assert.equal(state().permission.mode,'default')
    await globalMode('full');assert.equal(state().permission.mode,'full')
    await select(secondId);assert.equal(state().permission.mode,'full');assert.equal(state().permission.overrideMode,'inherit')
    await select(oldId);await modeDefault();assert.equal(state().permission.overrideMode,'default');assert.equal(state().permission.globalMode,'full')
    await select(betaId);assert.equal(state().permission.mode,'full')
    await select(oldId);assert.equal(state().permission.mode,'default')
    await click('#permission');await until(()=>js('!!document.querySelector("#permission-default")'),'two permission choices')
    assert.equal(await js('document.querySelectorAll(".permission-menu [role=menuitemradio]").length'),2)
    assert.equal(await js('document.querySelector("#permission-default").getAttribute("aria-checked")'),'true')
    assert.equal(await js('!!document.querySelector("#permission-inherit")'),false)
    await click('#permission')
    // Preserve the internal compatibility API without exposing a third
    // option in the production permission menu.
    await action('permission','inherit');update()
    await until(()=>state().permission.mode==='full'&&state().permission.overrideMode==='inherit','inherit global')
    await until(()=>js('document.querySelector("#permission")?.textContent.includes("完整访问权限")'),'inherited global mode displayed directly')
    await globalMode('default');assert.equal(state().permission.mode,'default')
    await select(betaId);assert.equal(state().permission.mode,'default')
    await globalMode('full');assert.equal(state().permission.mode,'full')
    await select(oldId);await modeDefault()
    await select(betaId);assert.equal(state().permission.mode,'full')
    await action('logout');update()
    await action('login',other);update();assert.equal(db.profile,profile(other));assert.equal(state().permission.mode,'default');assert.equal(state().permission.globalMode,'default')
    assert.equal(state().projects.length,1);assert.ok(state().sessions.every(x=>![oldId,secondId,betaId,chatId].includes(x.id)))
    assert.ok(session().messages.some(m=>m.text==='V6_OTHER_PRIVATE_FIXTURE'))
    await action('logout');await action('login',key);update()
    assert.equal(db.profile,profile(key));assert.equal(state().permission.globalMode,'full');assert.equal(project('Gamma').name,'示例工具项目')
    assert.ok(state().sessions.every(x=>x.id!=='v6-other-account'))
    await select(oldId);assert.equal(state().permission.mode,'default');assert.equal(state().permission.overrideMode,'default')
    await select(betaId);assert.equal(state().permission.mode,'full')
    const persisted=await require('./read-fixture-session.cjs')(store,safeStorage)
    assert.equal(persisted.permissionGrant,undefined);assert.equal(persisted.permission,undefined)
    assert.equal(persisted.permissionDefaults[profile(key)],'full-v3');assert.equal(persisted.sessions.find(x=>x.id===oldId).permissionOverride.mode,'default')
    console.log('V6 GLOBAL/SESSION CONFIG, ACCOUNT ISOLATION, ENCRYPTED PREFERENCE PERSISTENCE OK')
    console.log('V6 PROJECT/SESSION/KEY SWITCH RESETS GRANT, ENCRYPTED PROJECT PERSISTENCE OK')

    app.quit();return
  }
  if(phase==='run2'){
    assert.equal(state().permission.mode,'full');assert.equal(state().permission.globalMode,'full')
    // Three explicitly named projects and the exact retained automatic
    // workspace materialized by this fixture. It must not become a visible
    // project, silently move the independent conversation or lose its files.
    assert.equal(db.projects.filter(p=>!p.automatic).length,3)
    const plan=JSON.parse(fs.readFileSync(path.join(store,'planned-v6-fixture.json'),'utf8')),automatic=db.projects.filter(p=>p.automatic)
    assert.equal(automatic.length,1);assert.equal(automatic[0].id,plan.plannedProject);assert.equal(automatic[0].root,plan.plannedRoot)
    assert.ok(!state().projects.some(p=>p.id===plan.plannedProject));assert.ok(fs.statSync(plan.plannedRoot).isDirectory())
    assert.equal(db.sessions.find(s=>s.id===plan.independent).root,fs.realpathSync.native(root('Gamma')))
    assert.equal(project('Gamma').name,'示例工具项目')
    assert.ok(db.sessions.some(x=>x.title==='预先命名的会话'&&x.messages.some(m=>m.text==='V6_TITLE_OK')))
    assert.equal(db.sessions.find(x=>x.id===oldId).messages[0].text,prior[0].text)
    assert.equal(read('Alpha','safe.txt'),'DEFAULT_AFTER')
    assert.ok(db.sessions.find(x=>x.id===oldId).native)
    await select(oldId);assert.equal(state().permission.mode,'default');assert.equal(state().permission.overrideMode,'default')
    await select(betaId);assert.equal(state().permission.mode,'full')
    await shot('reopened',1240,820)
    console.log('V6 RESTART GLOBAL/SESSION CONFIG, PROJECT/HISTORY/NATIVE PERSISTED, NO AUTOMATIC WORKER OK')
    console.log('MANBO V6 OFFLINE UI PASS');app.quit();return
  }
  throw Error('unexpected V6 test phase')
}
