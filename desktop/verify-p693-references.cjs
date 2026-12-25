// Actual Electron/preload/main broker and native SDK fixture, isolated D: only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog,shell}=require('electron')
module.exports=async({win,db,store,action,update,state,app})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-refs-p693'
  assert.match(path.basename(store),/^manbo-p3-test-/);assert.match(path.resolve(store),/^D:[\\/]/i)
  const base=path.join(path.dirname(store),path.basename(store)+'-p693-workspace'),root=path.join(base,'Alpha'),rootB=path.join(base,'Beta'),outside=path.join(base,'outside')
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
  const report={phase,checks:[]},pass=name=>{report.checks.push(name);console.log('P693 PASS '+name)},wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const active=()=>db.sessions.find(s=>s.id===db.active),session=id=>db.sessions.find(s=>s.id===id),answer=id=>session(id)?.messages.at(-1)
  const act=async(type,value)=>{await action(type,value);update()}
  let chosen=root,titleCalls=0,forbiddenNetwork=0
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[chosen]})
  dialog.showMessageBox=async(_w,o)=>{if(/完整访问/.test(o.message))return {response:0};assert.match(o.message,/MCP/);return {response:1}}
  shell.openExternal=async()=>{throw Error('unexpected external navigation')}
  global.fetch=async(url,opt)=>{
    const u=new URL(url),auth=opt?.headers?.Authorization
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&['Bearer '+key,'Bearer '+other].includes(auth))return Response.json({success:true,data:[{id:model,input_modalities:['text'],context_length:24000,max_input_tokens:21000,max_output_tokens:3000}]})
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/chat/completions'){titleCalls++;throw Error('unexpected title request for P693 fixture')}
    forbiddenNetwork++;throw Error('P693 network not admitted by fixture')
  }
  win.webContents.setBackgroundThrottling(false)
  async function until(fn,name,ms=60000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await wait(60)}throw Error('P693 timeout '+name+' '+JSON.stringify({active:db.active,busy:state().busy,approval:state().approval?.kind,error:answer(db.active)?.error,runState:answer(db.active)?.runState}))}
  let sequence=0
  async function query(kind,text='',parentToken,scope=db.active,requestId='p693-'+(++sequence)){
    const payload={requestId,kind,query:text,...(parentToken?{parentToken}:{})}
    return await js('window.manbo.references.query('+JSON.stringify(scope)+','+JSON.stringify(payload)+')')
  }
  const items=x=>{assert.ok(x&&!x.error,JSON.stringify(x));assert.ok(Array.isArray(x.items),JSON.stringify(x));return x.items}
  const find=(rows,kind,label)=>{const row=rows.find(r=>r.kind===kind&&[r.label,r.detail].some(x=>typeof x==='string'&&x.includes(label)));assert.ok(row,JSON.stringify(rows));assert.equal(typeof row.token,'string');return row}
  async function send(text,tokens=[],expected='succeeded'){
    const s=active(),n=s.messages.length
    await act('send',{text,attachmentIds:[],documentIds:[],referenceTokens:tokens})
    await until(()=>s.messages.length>n&&!state().tasks.some(t=>t.id===s.id)&&answer(s.id)?.runState!=='running','terminal send '+text)
    assert.equal(answer(s.id).runState,expected,JSON.stringify({error:answer(s.id).error,text:answer(s.id).text}))
    return answer(s.id)
  }
  async function select(id){await act('select',id);await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(id)),'renderer selected')}
  async function snap(name){
    // Hidden Electron windows may transiently lack a Viz copy-output surface
    // under concurrent fixture painting. Keep the capture requirement;
    // wait for a real compositor frame and retry only this exact rendering error.
    for(let attempt=0;attempt<3;attempt++){
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await wait(250+attempt*250)
      try{const image=await win.webContents.capturePage();if(!image.isEmpty()){fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG());return}}
      catch(e){if(!String(e?.message||e).includes('UnknownVizError')||attempt===2)throw e}
    }
    throw Error('P693 screenshot unavailable: '+name)
  }
  async function fillComposer(value){
    await until(()=>js('!!document.querySelector("textarea[aria-label=输入消息]")'),'composer')
    await js('(()=>{const e=document.querySelector("textarea[aria-label=输入消息]"); e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("select",{bubbles:true}))})()')
    await wait(200);await until(()=>js('(()=>{const e=document.querySelector("textarea[aria-label=输入消息]");return e.value==='+JSON.stringify(value)+'&&e.selectionStart===e.value.length&&e.selectionEnd===e.value.length})()'),'composer caret committed',10000)
  }
  async function row(kind,label,enter=false){
    const expression='[...document.querySelectorAll(".prompt-option[data-prompt-option='+kind+']")].find(e=>e.textContent.includes('+JSON.stringify(label)+'))'
    await until(()=>js('!!('+expression+')'),'actual picker '+kind+' '+label,12000)
    await js('(()=>{const e='+expression+';'+(enter?'e.querySelector("[data-prompt-enter-folder]")':'e')+'.click()})()')
    await wait(250)
  }
  async function chipCount(n){try{await until(()=>js('document.querySelectorAll(".reference-chip").length==='+n),'actual draft chips '+n,12000)}catch(e){await snap('chip-failure-'+n);console.error(JSON.stringify(await js('(()=>{const t=document.querySelector("textarea");return {text:t.value,caret:t.selectionStart,chips:[...document.querySelectorAll(".reference-chip")].map(x=>x.textContent),picker:document.querySelector(".prompt-picker")?.textContent}})()')));throw e}}

  function writeReport(){const encrypted=fs.readFileSync(path.join(store,'sessions.dat'));assert.ok(!encrypted.includes(Buffer.from('P693_FILE_BODY'))&&!encrypted.includes(Buffer.from(key)));assert.equal(forbiddenNetwork,0);fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))}
  if(phase==='p693-references-reopen'){
    const old=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.equal(db.profile,old.owner);assert.equal(db.active,old.a)
    assert.ok(session(old.a).native?.data?.info?.id===old.nativeID)
    const message=session(old.a).messages.find(m=>m.role==='user'&&m.turnId===old.turn);assert.ok(message.references.some(r=>r.kind==='file'&&r.detail==='src/target.txt'))
    await assert.rejects(action('send',{text:'P693_MUST_NOT_RUN',attachmentIds:[],documentIds:[],referenceTokens:[old.token]}))
    await until(()=>!state().tasks.length,'stale after restart')
    assert.ok(!session(old.a).messages.some(m=>m.text==='P693_MUST_NOT_RUN'))
    await send('P693_NO_REFS cold reboot')
    pass('cold restart preserves reviewed reference history and native session but rejects transient tokens; next ordinary turn receives no reference marker')
    await snap('refs-reopen');writeReport();console.log('P693 REFERENCES REOPEN ACCEPTANCE OK');app.quit();return
  }
  assert.equal(db.key,'')
  for(const name of [root,rootB,outside,path.join(root,'src'),path.join(root,'.agents','skills','fixture-guide'),path.join(rootB,'src')])fs.mkdirSync(name,{recursive:true})
  fs.writeFileSync(path.join(root,'src','target.txt'),'P693_FILE_BODY\n');fs.writeFileSync(path.join(root,'src','listed-other.txt'),'P693_UNREAD_SIBLING_BODY\n')
  fs.writeFileSync(path.join(rootB,'src','foreign-only.txt'),'P693_BETA_PRIVATE');fs.writeFileSync(path.join(root,'.env'),'P693_PROTECTED_PRIVATE');fs.writeFileSync(path.join(outside,'outside.txt'),'P693_EXTERNAL_PRIVATE')
  fs.symlinkSync(outside,path.join(root,'src','outside-junction'),'junction');fs.linkSync(path.join(outside,'outside.txt'),path.join(root,'src','hardlink.txt'))
  fs.writeFileSync(path.join(root,'.agents','skills','fixture-guide','SKILL.md'),'---\nname: fixture-guide\ndescription: Synthetic task reference.\n---\nP693_SKILL_BODY\n')
  await act('login',key)
  await until(()=>js('document.querySelector(".welcome h1")?.textContent==="有什么想一起做的？"&&!document.querySelector(".welcome-mark")'),'rootless welcome title without logo')
  await snap('welcome-rootless');await act('folder');await act('model',model);await act('autoSessionTitles',true)
  const a=db.active,owner=db.profile,projectA=active().projectId
  const roots=items(await query('workspace'))
  const folder=find(roots,'folder','src')
  const folderRows=items(await query('workspace','',folder.token));const file=find(folderRows,'file','target.txt')
  assert.ok(!folderRows.some(x=>JSON.stringify(x).includes('outside-junction')||JSON.stringify(x).includes('hardlink.txt')))
  assert.ok(!JSON.stringify([...roots,...folderRows]).includes('P693_FILE_BODY')&&!JSON.stringify([...roots,...folderRows]).includes('P693_SKILL_BODY'))
  const matches=items(await query('workspace','target'));assert.ok(find(matches,'file','target.txt'))
  for(const q of ['.env','outside-junction','hardlink.txt','C:\\Windows','../outside','src/target.txt:stream','\\\\localhost\\Share']){
    const result=await query('workspace',q);assert.ok(result?.error||Array.isArray(result?.items)&&!result.items.length,JSON.stringify({q,result}))
  }
  const wrongParent=await query('workspace','','forged-parent-token');assert.ok(wrongParent?.error||!wrongParent?.items?.length)
  const skills=items(await query('commands','fixture-guide')),skill=find(skills,'skill','fixture-guide')
  assert.ok(!JSON.stringify(skills).includes('P693_SKILL_BODY'))
  assert.equal(active().messages.length,0);assert.equal(state().tasks.length,0);assert.equal(titleCalls,0)
  pass('root/search/directory metadata only, file/folder/skill exact tokens, protected/UNC/ADS/traversal/junction/hardlink omitted; no model request')
  // Existing MCP broker is explicitly configured; a chooser query must never connect or call it.
  const counter=path.join(store,'mcp-count');await act('mcpSave',{name:'FixtureEcho',scope:'project',command:process.env.MANBO_TEST_NODE,args:[path.resolve('desktop/mcp-fixture.cjs'),counter]})
  const server=state().mcp.find(s=>s.name==='FixtureEcho');assert.ok(server&&!server.connected)
  const disconnected=items(await query('commands','echo'));assert.ok(!disconnected.some(x=>x.kind==='mcp'&&x.token));assert.equal(state().mcp[0].connected,false);assert.ok(!fs.existsSync(counter))
  await act('mcpConnect',{id:server.id});await act('mcpToggle',{id:server.id,name:'echo',enabled:true});assert.ok(state().mcp[0].connected&&state().mcp[0].tools[0].enabled)
  const mcp=find(items(await query('commands','echo')),'mcp','echo');assert.ok(!fs.existsSync(counter))
  await act('mcpToggle',{id:server.id,name:'echo',enabled:false});await assert.rejects(action('send',{text:'P693_MUST_NOT_RUN',attachmentIds:[],documentIds:[],referenceTokens:[mcp.token]}));assert.equal(active().messages.length,0);assert.ok(!fs.existsSync(counter))
  await act('mcpToggle',{id:server.id,name:'echo',enabled:true})
  const mcpFresh=find(items(await query('commands','echo')),'mcp','echo')
  await assert.rejects(action('send',{text:'P693_MUST_NOT_RUN',attachmentIds:[],documentIds:[],referenceTokens:['fake-token']}));assert.equal(active().messages.length,0)
  pass('configured disconnected MCP never connected from picker; explicit connection/toggle required, invalid/disabled/forged tokens rejected before task admission')
  await act('permission','full');assert.equal(state().permission.mode,'full')
  // No external lookup or automatic delegation is authorized by a reference.
  await assert.rejects(action('send',{text:'/search synthetic',attachmentIds:[],documentIds:[],referenceTokens:[file.token]}));assert.equal(active().messages.length,0)
  await assert.rejects(action('teamSend',{text:'P693_MUST_NOT_RUN',tasks:[{model,task:'synthetic child'}],attachmentIds:[],documentIds:[],referenceTokens:[file.token]}));assert.equal(active().messages.length,0)
  // Native SDK must first get exact user selections and actual manually loaded skill.
  // The file body arrives only after read_file. MCP requires the ordinary approval.
  // Drive the actual composer suggestions through the real preload/main at
  // the user entry point, including directory navigation and removable chips.
  await fillComposer('准备 @');await row('folder','src',true);await row('file','target.txt');await chipCount(1)
  await fillComposer('准备 @src');await row('folder','src');await chipCount(2)
  await fillComposer('准备 /fixture-guide');await row('skill','fixture-guide');await chipCount(3)
  await fillComposer('准备 /echo');await row('mcp','echo');await chipCount(4)
  assert.equal(active().messages.length,0);assert.ok(!fs.existsSync(counter));await snap('selected-references-real')
  await fillComposer('P693_REFERENCE_TASK deny')
  await until(()=>js('!document.querySelector(".prompt-picker")&&!document.querySelector("#send").disabled'),'real composer ready')
  await js('document.querySelector("#send").click()')

  await until(()=>state().approval?.kind==='mcp','MCP actual approval');assert.ok(!fs.existsSync(counter));const approval=state().approval
  await act('approve',{id:approval.id,allow:false});await until(()=>!state().tasks.some(t=>t.id===a)&&answer(a)?.runState==='succeeded','denied native turn');assert.equal(answer(a).text,'P693_REF_DENIED');assert.ok(!fs.existsSync(counter))
  const first=answer(a);assert.ok(first.skillUses.some(s=>s.id==='project:fixture-guide'&&s.method==='manual'))
  const user=active().messages.find(x=>x.role==='user'&&x.turnId===first.turnId);assert.equal(user.references.length,4);assert.ok(user.references.some(x=>x.kind==='file'&&x.detail==='src/target.txt'));assert.ok(!JSON.stringify(user.references).includes(file.token))
  assert.ok(!JSON.stringify(active().native).includes('MANBO_USER_REFERENCES_V1'));assert.equal(titleCalls,0);await chipCount(0);await until(()=>js('!!document.querySelector("details.history-references")'),'real reference history');await snap('reference-history')
  pass('real SDK primary sees exact references+manual loaded skill; genuine controlled file read; MCP denial prompts approval and executes zero calls; local history metadata contains no tokens')
  // A new reference selection with approve invokes exactly one actual local MCP call.
  const newFolder=find(items(await query('workspace')),'folder','src'),newFile=find(items(await query('workspace','',newFolder.token)),'file','target.txt')
  const newSkill=find(items(await query('commands','fixture-guide')),'skill','fixture-guide'),newMcp=find(items(await query('commands','echo')),'mcp','echo')
  await act('send',{text:'P693_REFERENCE_TASK allow',attachmentIds:[],documentIds:[],referenceTokens:[newFile.token,newFolder.token,newSkill.token,newMcp.token]})
  await until(()=>state().approval?.kind==='mcp','second MCP approval');await act('approve',{id:state().approval.id,allow:true});await until(()=>!state().tasks.some(t=>t.id===a)&&answer(a)?.runState==='succeeded','approved native turn');assert.equal(answer(a).text,'P693_REF_ALLOWED');assert.equal(fs.readFileSync(counter,'utf8'),'x')
  const nativeID=active().native.data.info.id,turn=answer(a).turnId
  await send('P693_NO_REFS next ordinary turn')
  assert.equal(active().native.data.info.id,nativeID);assert.equal(titleCalls,0)
  pass('same-model actual MCP call once only after user approval; next ordinary request has no ephemeral reference marker, title not leaked')
  const prior=find(items(await query('workspace','target')),'file','target.txt')
  await act('newChat');chosen=rootB;await act('folder');await act('model',model);const b=db.active;assert.notEqual(active().projectId,projectA)
  assert.ok(!items(await query('workspace','target')).length)
  await assert.rejects(action('send',{text:'P693_MUST_NOT_RUN',attachmentIds:[],documentIds:[],referenceTokens:[prior.token]}));assert.equal(active().messages.length,0)
  const stale=await query('workspace','target',undefined,a);assert.ok(stale?.error||!stale?.items?.length)
  await act('newChat');await act('model',model);const noProject=await query('workspace');assert.ok(noProject?.error||!noProject?.items?.length)
  await act('logout');await act('login',other);assert.notEqual(db.profile,owner);await act('model',model)
  await assert.rejects(action('send',{text:'P693_MUST_NOT_RUN',attachmentIds:[],documentIds:[],referenceTokens:[prior.token]}))
  await act('logout');await act('login',key);await select(a)
  pass('workspace and references isolated across project/session/account, no-project cannot browse and stale queries fail closed')
  // Selected UI-only references do not bleed into scheduled execution.
  const scheduledBefore=find(items(await query('workspace','target')),'file','target.txt')
  await act('scheduleSave',{name:'P693 scheduled fixture',prompt:'P693_NO_REFS scheduled exclusion',sessionId:a,model,kind:'once',startAt:Date.now()+180000,maxRuns:1,enabled:false})
  const schedule=state().schedules.find(r=>r.sessionId===a);assert.ok(schedule);await act('scheduleRun',{id:schedule.id,revision:schedule.revision});await until(()=>state().schedules.find(r=>r.id===schedule.id)?.history?.at(-1)?.outcome==='succeeded','schedule excluding refs')
  assert.equal(answer(a).text,'P693_NO_REFS_OK');assert.equal(titleCalls,0);assert.equal(fs.readFileSync(counter,'utf8'),'x')
  await snap('actual-reference-turn');pass('scheduled turn does not reuse a transient candidate, no collaborator or hidden model request')
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({owner,a,nativeID,turn,token:scheduledBefore.token}));writeReport();console.log('P693 REFERENCES ACCEPTANCE OK');app.quit()
}
