// Actual isolated Electron, preload, main and native SDK with synthetic provider.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog,shell}=require('electron')
module.exports=async({win,db,store,action,update,state,app})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-reply-p70'
  assert.match(path.basename(store),/^manbo-p3-test-/);assert.match(path.resolve(store),/^D:[\\/]/i)
  const root=path.join(path.dirname(store),path.basename(store)+'-reply-workspace')
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
  const checks=[],pass=x=>{checks.push(x);console.log('P70 REPLY PASS '+x)}
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=x=>win.webContents.executeJavaScript(x)
  const active=()=>db.sessions.find(s=>s.id===db.active),answer=()=>active()?.messages.at(-1)
  const act=async(type,value)=>{await action(type,value);update()}
  let forbiddenNetwork=0,titleCalls=0
  global.fetch=async(url,opt)=>{
    const u=new URL(url),auth=opt?.headers?.Authorization
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&['Bearer '+key,'Bearer '+other].includes(auth))return Response.json({success:true,data:[{id:model,input_modalities:['text'],context_length:32768,max_input_tokens:28672,max_output_tokens:4096}]})
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/chat/completions'){titleCalls++;throw Error('Unexpected title model request')}
    forbiddenNetwork++;throw Error('P70 reply network not admitted')
  }
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]})
  dialog.showMessageBox=async(_w,o)=>{assert.match(o.message,/完整访问/);return {response:0}}
  shell.openExternal=async()=>{throw Error('unexpected external navigation')}
  win.webContents.setBackgroundThrottling(false)
  async function until(fn,label,ms=60000){const untilAt=Date.now()+ms;while(Date.now()<untilAt){if(await fn())return;await wait(65)}throw Error('P70 reply timeout '+label+' '+JSON.stringify({busy:state().busy,runState:answer()?.runState,error:answer()?.error}))}
  async function send(text,replyToken){
    const s=active(),n=s.messages.length
    await act('send',replyToken?{text,replyToken}:text)
    await until(()=>s.messages.length>n&&!state().tasks.some(t=>t.id===s.id)&&s.messages.at(-1).runState!=='running','terminal '+text)
    assert.equal(answer().runState,'succeeded',answer().error);return answer()
  }
  async function snap(name){await wait(200);const image=await win.webContents.capturePage();if(!image.isEmpty())fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG())}
  async function select(id){await act('select',id);await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(id)),'session selected')}
  async function click(selector){await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')'),'find '+selector);await js('document.querySelector('+JSON.stringify(selector)+').click()')}
  async function fill(value){
    await js('(()=>{const e=document.querySelector("textarea");e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}));})()')
    await until(()=>js('document.querySelector("textarea").value==='+JSON.stringify(value)),'draft committed')
  }
  const target=i=>state().replyTargets[i]
  function checkpoint(){assert.ok(active().native);assert.ok(!JSON.stringify(active().native).includes('MANBO_USER_REPLY_V1'),'quote must not persist as a native input')}
  function write(){assert.equal(forbiddenNetwork,0);assert.equal(titleCalls,0);const encrypted=fs.readFileSync(path.join(store,'sessions.dat'));assert.ok(!encrypted.includes(Buffer.from('P70_REPLY_LONG_SOURCE'))&&!encrypted.includes(Buffer.from(key)));fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify({checks,titleCalls,forbiddenNetwork},null,2))}
  if(phase==='p70-reply-reopen'){
    const old=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.deepEqual(active().messages.map(m=>m.createdAt??m.startedAt),old.stamps)
    await until(async()=>await js('document.querySelectorAll("[data-message-index] time").length')===old.stamps.length,'timestamp count after encrypted restart')
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[data-message-index] time"),t=>Date.parse(t.dateTime))'),old.stamps)
    pass('reopened renderer timestamps match the original per-message values before restart')
    assert.equal(db.profile,old.owner);assert.equal(db.active,old.id)
    assert.equal(active().native.data.info.id,old.nativeID);checkpoint()
    assert.ok(state().sessions.find(s=>s.id===old.id).messages.some(m=>m.reply?.available))
    await assert.rejects(action('send',{text:'P70_REPLY_MUST_NOT_RUN',replyToken:old.token}));assert.ok(!active().messages.some(m=>m.text==='P70_REPLY_MUST_NOT_RUN'))
    assert.notEqual(target(1).token,old.token)
    await send('P70_REPLY_NO_QUOTE reopen')
    checkpoint();pass('restart preserves exact encrypted history and source jump, rejects stale token and does not attach previous quote');await snap('reopened');write();console.log('P70 REPLY REOPEN ACCEPTANCE OK');app.quit();return
  }
  assert.equal(db.key,'')
  fs.mkdirSync(root,{recursive:true})
  await act('login',key);await act('folder');await act('model',model);await act('autoSessionTitles',false)
  const id=db.active,owner=db.profile,wallStart=Date.now()
  await send('P70_REPLY_SEED first');await send('P70_REPLY_SEED second')
  assert.equal(target(1).truncated,true);assert.equal(target(3).redacted,true)
  for(const m of active().messages){const t=m.createdAt??m.startedAt;assert.ok(Number.isSafeInteger(t)&&t>=wallStart&&t<=Date.now());if(m.role==='user')assert.ok(Object.hasOwn(m,'createdAt'))}
  const oldToken=target(1).token
  assert.equal(active().messages.length,4);assert.ok(target(0)?.token)
  await act('autoSessionTitles',true)
  // Reply from real history row, with current text preserved, cancellation,
  // and exact jump to the corresponding user or assistant message.
  await fill('未发送的本机草稿');await click('[data-message-reply="0"]')
  await until(()=>js('!!document.querySelector(".reply-draft")&&document.querySelector("textarea").value==="未发送的本机草稿"'),'reply draft preserves current text')
  await click('[data-reply-jump="0"]');await until(()=>js('document.activeElement?.dataset.messageIndex==="0"'),'exact source focus')
  await click('#reply-cancel');assert.equal(active().messages.length,4)
  await fill('');await click('[data-message-reply="1"]')
  await until(()=>js('document.querySelector(".reply-draft")&&document.querySelector("#send").disabled'),'quote alone cannot send')
  await fill('/search public');await until(()=>js('document.querySelector("#send").disabled&&!!document.querySelector(".reply-error")'),'search with quote blocked')
  await assert.rejects(action('send',{text:'/search P70_REPLY_MUST_NOT_RUN',replyToken:oldToken}))
  await assert.rejects(action('autoSend',{text:'P70_REPLY_MUST_NOT_RUN',replyToken:oldToken,limit:1,model}))
  await assert.rejects(action('send',{text:'P70_REPLY_MUST_NOT_RUN',replyToken:'1.'+'a'.repeat(64)}))
  await fill('P70_REPLY_SELECTED assistant');await snap('reply-draft')
  await click('#send')
  await until(()=>active().messages.length===6&&!state().tasks.length,'assistant reply completed')
  assert.equal(answer().text,'P70_REPLY_ASSISTANT_OK');assert.equal(answer().runState,'succeeded');checkpoint()
  const sent=active().messages.at(-2);assert.equal(sent.replyRef.index,1);assert.equal(sent.replyRef.role,'assistant');assert.ok(!JSON.stringify(sent).includes('P70_REPLY_LONG_SOURCE')&&!JSON.stringify(sent).includes(oldToken))
  await until(()=>js('!document.querySelector(".reply-draft")&&!!document.querySelector("[data-reply-history=\\\"1\\\"]")'),'accepted clears composer; history source')
  await click('[data-reply-history="1"]');await until(()=>js('document.activeElement?.dataset.messageIndex==="1"'),'historical quote jump')
  await snap('reply-history');pass('real composer preserves draft and source jump, blocks invalid/search/team, sends exact truncated assistant quote; current tool continuation blocks search; no raw duplicate persisted')
  // Even full-access preference cannot turn a referenced instruction into
  // approval. Main marks quote as untrusted, a real broker write is denied.
  await act('permission','full');assert.equal(state().permission.mode,'full')
  await act('send',{text:'P70_REPLY_SELECTED user',replyToken:target(0).token})
  await until(()=>!!state().approval,'actual user reply requires file approval')
  assert.ok(!fs.existsSync(path.join(root,'reply-should-not-write.txt')))
  await act('approve',{id:state().approval.id,allow:false})
  await until(()=>!state().tasks.length,'denied write completed')
  assert.equal(answer().text,'P70_REPLY_USER_OK');assert.ok(!fs.existsSync(path.join(root,'reply-should-not-write.txt')));checkpoint()
  await send('P70_REPLY_SELECTED redacted',target(3).token);assert.equal(answer().text,'P70_REPLY_REDACTED_OK');checkpoint()
  pass('selected old user body does not authorize tool writes, credential-bearing assistant body redacted, no implicit model or browser requests')
  await send('P70_REPLY_NO_QUOTE next');checkpoint()
  const stale=target(1).token
  await act('newChat');await act('model',model)
  await assert.rejects(action('send',{text:'P70_REPLY_MUST_NOT_RUN',replyToken:stale}));assert.equal(active().messages.length,0)
  await select(id);assert.notEqual(target(1).token,stale)
  await act('logout');await act('login',other);await act('model',model)
  await assert.rejects(action('send',{text:'P70_REPLY_MUST_NOT_RUN',replyToken:stale}))
  await act('logout');await act('login',key);await select(id)
  checkpoint();const token=target(1).token
  // Existing scheduler may run an independently authorized turn, but quote
  // draft/references are renderer-only and never get copied into it.
  await click('[data-message-reply="1"]');await until(()=>js('!!document.querySelector(".reply-draft")'),'draft selected')
  await act('scheduleSave',{name:'P70 reply isolation',prompt:'P70_REPLY_NO_QUOTE scheduled',sessionId:id,model,kind:'once',startAt:Date.now()+180000,maxRuns:1,enabled:false})
  const row=state().schedules.find(x=>x.sessionId===id);await act('scheduleRun',{id:row.id,revision:row.revision})
  await until(()=>state().schedules.find(x=>x.id===row.id)?.history?.at(-1)?.outcome==='succeeded','scheduled quote isolation')
  assert.equal(answer().text,'P70_REPLY_NO_QUOTE_OK');checkpoint();assert.ok(await js('!!document.querySelector(".reply-draft")'))
  pass('next plain/scheduled request does not carry quote; cross-session, account and returned-scope stale tokens fail closed')
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({owner,id,stamps:active().messages.map(m=>m.createdAt??m.startedAt),nativeID:active().native.data.info.id,token}));write()
  console.log('P70 REPLY ACCEPTANCE OK');app.quit()
}
