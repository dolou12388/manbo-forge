// Development-only synthetic profile: exercise the actual Electron renderer,
// SDK SSE tool continuation, approvals, encrypted checkpoint and NTFS files.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{pathToFileURL}=require('node:url')
const {dialog,shell}=require('electron')
module.exports=async({win,db,store,action,update,state,app,images,documents,save,confirmRetraction,buildRetractionPreview})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-retract-p70'
  const base=path.join(path.dirname(store),path.basename(store)+'-retract-workspace'),root=path.join(base,'Project'),evidence=path.join(path.dirname(store),path.basename(store)+'-retract-evidence')
  fs.mkdirSync(evidence,{recursive:true})
  const checks=[],pass=x=>{checks.push(x);console.log('P70 RETRACT PASS '+x)}
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=async x=>{try{return await win.webContents.executeJavaScript(x)}catch(e){throw Error('P70 renderer fixture expression failed: '+x.slice(0,160)+' : '+e.message)}}
  const active=()=>db.sessions.find(s=>s.id===db.active),view=()=>state().messageRetraction
  const file=(p)=>path.join(root,p),read=p=>fs.readFileSync(file(p),'utf8'),exists=p=>fs.existsSync(file(p))
  const act=async(type,value)=>{await action(type,value);update()}
  let network=0,titleCalls=0
  global.fetch=async(url,opt)=>{
    const u=new URL(url),auth=opt?.headers?.Authorization
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&['Bearer '+key,'Bearer '+other].includes(auth))return Response.json({success:true,data:[{id:model,input_modalities:['text','image'],context_length:32768,max_input_tokens:28672,max_output_tokens:4096}]})
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/chat/completions'){titleCalls++;throw Error('Unexpected title request')}
    network++;throw Error('Unexpected P70 retraction network')
  }
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]})
  dialog.showMessageBox=async()=>({response:0})
  shell.openExternal=async()=>{throw Error('Unexpected external navigation')}
  win.webContents.setBackgroundThrottling(false)
  async function until(fn,label,ms=110000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await wait(65)}throw Error('P70 retraction timeout '+label+' '+JSON.stringify({view:view(),busy:state().busy,approval:state().approval?.title,answer:active()?.messages.at(-1)?.error}))}
  async function click(selector){await until(()=>js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e||e.disabled)return false;e.click();return true})()'),'enabled '+selector)}
  async function fill(text){const id=db.active;await until(()=>js('(()=>{const e=document.querySelector("textarea");if(!e||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+JSON.stringify(id)+')return false;e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(text)+');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'exact active draft '+id);await until(()=>js('document.querySelector("textarea")?.value==='+JSON.stringify(text)),'draft')}
  async function send(text,expectedApprovals=0){
    const s=active(),n=s.messages.length,approved=new Set()
    await fill(text);await click('#send')
    await until(async()=>{
      const a=state().approval
      if(a&&!approved.has(a.id)){
        assert.equal(a.kind,'file');approved.add(a.id);await wait(100)
        await click('#allow')
      }
      return s.messages.length===n+2&&!state().tasks.some(t=>t.id===s.id)&&s.messages.at(-1).runState!=='running'
    },'actual turn '+text)
    assert.equal(s.messages.at(-1).runState,'succeeded',s.messages.at(-1).error);assert.equal(approved.size,expectedApprovals)
    return s.messages.at(-1)
  }
  async function snap(name){await wait(150);const image=await win.webContents.capturePage();if(!image.isEmpty())fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG())}
  async function open(turnId){
    await until(()=>view().available&&view().turnId===turnId,'retraction availability')
    await click('[data-retract-turn="'+turnId+'"]')
    await until(()=>state().retractPreview?.turnId===turnId&&js('!!document.querySelector(".reply-retract-dialog")'),'exact preview UI')
    return state().retractPreview
  }
  async function close(){await click('[aria-label="关闭撤回窗口"]');await until(()=>js('!document.querySelector(".reply-retract-dialog")'),'dialog closed')}
  function writeReport(){
    assert.equal(titleCalls,0);assert.equal(network,0)
    const encrypted=fs.readFileSync(path.join(store,'sessions.dat'))
    for(const privateText of [key,'P70_RETRACT_LATEST_ANSWER','P70_RETRACT_PRIVATE_DOC','P70_RETRACT_FOREIGN_OK'])assert.ok(!encrypted.includes(Buffer.from(privateText)))
    fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify({checks,titleCalls,network},null,2))
  }
  async function fillEdit(text){
    const sel='textarea[aria-label="修改问题"]'
    await until(()=>js('!!document.querySelector('+JSON.stringify(sel)+')'),'in-place editor')
    await js('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(text)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await until(()=>js('document.querySelector('+JSON.stringify(sel)+').value==='+JSON.stringify(text)),'edited question')
  }
  async function waitEditedTurn(expected,approvals=0){
    const accepted=new Set()
    await until(async()=>{
      const row=state().approval
      if(row&&!accepted.has(row.id)){assert.equal(row.kind,'file');accepted.add(row.id);await click('#allow')}
      return !state().tasks.length&&active().messages.at(-1)?.text===expected
    },'edited model answer '+expected)
    assert.equal(accepted.size,approvals)
  }
  async function testEdit(){
    await act('projectNew',active().projectId);await act('model',model);await act('autoSessionTitles',false)
    const editId=db.active
    fs.writeFileSync(file('edit.txt'),'before');fs.writeFileSync(file('edit-conflict.txt'),'seed')
    await send('P702_EDIT_SEED')
    await send('P702_EDIT_ORIGINAL',1)
    assert.equal(read('edit.txt'),'from original')
    const original=structuredClone(active().messages),count=original.length,index=count-2
    await fill('普通未发送草稿')
    await documents.perform('import',editId,{name:'edit-draft.txt',bytes:Buffer.from('P702_DRAFT_PRIVATE')});update()
    const draftId=active().documentDraft[0].id
    await click('[data-message-edit="'+index+'"]');await fillEdit('cancel this edit')
    await click('#message-edit-cancel')
    assert.deepEqual(active().messages,original);assert.equal(read('edit.txt'),'from original')
    await click('[data-message-edit="'+index+'"]');await fillEdit('P702_EDIT_REPLACEMENT')
    await click('#message-edit-submit');await until(()=>state().retractPreview?.turnId===original.at(-1).turnId,'editing preview')
    assert.equal(read('edit.txt'),'from original');assert.deepEqual(active().messages,original)
    await snap('edit-confirm');await close()
    assert.equal(await js('document.querySelector("textarea[aria-label=\\\"修改问题\\\"]").value'),'P702_EDIT_REPLACEMENT')
    await click('#message-edit-submit');await until(()=>state().retractPreview?.turnId===original.at(-1).turnId,'retry editing preview')
    await click('#retract-confirm');await waitEditedTurn('P702_EDIT_NEW_ANSWER',1)
    await until(()=>js('!document.querySelector(".message-editor")&&!document.querySelector(".reply-retract-dialog")'),'new message replaces original')
    assert.equal(active().messages.length,count);assert.equal(active().messages[index].text,'P702_EDIT_REPLACEMENT');assert.notEqual(active().messages[index].turnId,original[index].turnId);assert.equal(read('edit.txt'),'from replacement')
    assert.equal(active().documentDraft[0].id,draftId);assert.ok(!active().messages[index].documents);assert.equal(await js('document.querySelector(".composer textarea").value'),'普通未发送草稿')
    await documents.perform('draft',editId,[]);update()
    pass('P702 edit cancellation + preview cancel retain original files and native history; confirmed editing restores original checkpoint and uses normal new approval, unrelated composer text and private attachment untouched')
    const conflict=await send('P702_EDIT_CONFLICT',1),conflictIndex=active().messages.length-2
    await click('[data-message-edit="'+conflictIndex+'"]');await fillEdit('P702_EDIT_REPLACEMENT')
    await click('#message-edit-submit');await until(()=>state().retractPreview?.turnId===conflict.turnId,'edit conflict preview')
    fs.writeFileSync(file('edit-conflict.txt'),'external')
    await click('#retract-confirm')
    await until(()=>js('!!document.querySelector(".reply-retract-dialog [role=alert]")'),'edit conflict reported')
    assert.equal(read('edit-conflict.txt'),'external');assert.equal(active().messages.at(-1).turnId,conflict.turnId)
    await close();assert.equal(await js('document.querySelector("textarea[aria-label=\\\"修改问题\\\"]").value'),'P702_EDIT_REPLACEMENT')
    await click('#message-edit-cancel')
    const prefix=structuredClone(active().messages)
    await click('[data-message-edit="0"]');await fillEdit('P702_EDIT_APPEND')
    assert.match(await js('document.querySelector(".message-editor").innerText'),/作为新消息发送/)
    await click('#message-edit-submit');await waitEditedTurn('P702_EDIT_APPEND_OK')
    assert.deepEqual(active().messages.slice(0,prefix.length),prefix);assert.equal(active().messages.length,prefix.length+2)
    assert.equal(read('edit-conflict.txt'),'external')
    pass('P702 edit rejects external change after preview, keeps local draft; earlier-question edit appends only after explicit confirmation and preserves subsequent transcript and external file')
    return {editId,editNative:active().native.data.info.id,editStamps:active().messages.map(m=>m.createdAt??m.startedAt)}
  }
  const sha=x=>createHash('sha256').update(x).digest('hex')
  const scopeDir=(s,kind)=>path.join(store,kind==='image'?'user-images':'user-documents',sha((kind==='image'?'manbo-attachments-v1\0':'manbo-documents-v1\0')+JSON.stringify([db.profile,s.projectId||'',s.id,s.root||''])))
  if(phase==='p70-retract-reopen'){
    const r=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.equal(db.profile,r.owner);assert.equal(db.active,r.id)
    assert.equal(read('a.txt'),'AC');assert.equal(read('b.txt'),'EXTERNAL AFTER PREVIEW');assert.equal(read('c.txt'),'C0');assert.equal(exists('new.txt'),false)
    assert.equal(active().native?.data?.info?.id,r.nativeID)
    assert.ok(!active().messages.some(m=>m.text.includes('P70_RETRACT_CHANGE')||m.text.includes('P70_RETRACT_LATEST_ANSWER')))
    assert.ok(!JSON.stringify(active().native).includes('P70_RETRACT_LATEST_ANSWER'))
    assert.equal(active().retractCheckpoint?.turnId,r.conflictTurn)
    await assert.rejects(action('retractConfirm',r.stale))
    await assert.rejects(action('retractPreview',{turnId:r.conflictTurn}))
    await send('P70_RETRACT_REOPEN')
    assert.equal(active().messages.at(-1).text,'P70_RETRACT_REOPEN_OK')
    pass('cold restart keeps exact encrypted native history; stale token and modified conflict file cannot be restored; subsequent real SDK context excludes revoked turn')
    await act('select',r.editId)
    assert.equal(active().native.data.info.id,r.editNative)
    assert.deepEqual(active().messages.map(m=>m.createdAt??m.startedAt),r.editStamps)
    assert.ok(active().messages.some(m=>m.text==='P702_EDIT_REPLACEMENT')&&!active().messages.some(m=>m.text==='P702_EDIT_ORIGINAL'))
    await send('P702_EDIT_REOPEN')
    assert.equal(active().messages.at(-1).text,'P702_EDIT_REOPEN_OK')
    pass('P702 cold restart preserves edited local timeline and actual restored-and-continued SDK context')
    await act('select',r.pendingId)
    assert.equal(active().pendingMessageEdit.id,r.pendingToken)
    assert.equal(active().messages.length,2)
    await until(()=>js('!!document.querySelector("#edit-retry")'),'durable retry card on cold start')
    assert.ok(await js('document.querySelector("textarea[aria-label=\\\"待发修改内容\\\"]").value==="P702_PENDING_RETRY"'))
    await assert.rejects(action('send','P702_PENDING_RETRY'))
    await click('#edit-retry');await waitEditedTurn('P702_PENDING_RETRY_OK')
    assert.equal(active().messages.length,4);assert.equal(active().pendingMessageEdit,undefined)
    await assert.rejects(action('editRetry',r.pendingToken))
    pass('P702 durable rollback transaction saved before a synthetic interruption; real cold start does not send; explicit retry sends once and stale retry is rejected')
    await act('select',r.id)
    await act('logout');await act('login',other);assert.ok(active().messages.some(m=>m.text==='P70_RETRACT_FOREIGN_OK'));assert.ok(!active().messages.some(m=>m.text==='P70_RETRACT_PRIOR_ANSWER'))
    pass('foreign account retained its independent history across cold restart')
    writeReport();console.log('P70 RETRACT REOPEN ACCEPTANCE OK');app.quit();return
  }
  assert.equal(db.key,'')
  fs.mkdirSync(root,{recursive:true})
  for(const [p,data] of [['a.txt','A0'],['b.txt','B0'],['c.txt','C0']])fs.writeFileSync(file(p),data)
  await act('login',key);await act('folder');await act('model',model);await act('autoSessionTitles',false)
  const id=db.active,owner=db.profile
  await send('P70_RETRACT_SEED')
  const prior=structuredClone(active().native),priorCount=active().messages.length
  const {syntheticPair}=await import(pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
  const [pic]=syntheticPair()
  await images.perform('import',id,{bytes:pic,mime:'image/png'})
  await documents.perform('import',id,{name:'synthetic.txt',bytes:Buffer.from('P70_RETRACT_PRIVATE_DOC')})
  const imageId=active().imageDraft[0].id,documentId=active().documentDraft[0].id
  const imageObject=path.join(scopeDir(active(),'image'),imageId),docObject=path.join(scopeDir(active(),'document'),documentId+'.bin')
  assert.ok(fs.existsSync(imageObject)&&fs.existsSync(docObject))
  const changed=await send('P70_RETRACT_CHANGE',4)
  assert.equal(changed.text,'P70_RETRACT_LATEST_ANSWER');assert.equal(read('a.txt'),'A2');assert.equal(read('new.txt'),'P70_RETRACT_PRIVATE_NEW');assert.equal(exists('c.txt'),false)
  assert.equal(active().messages.at(-2).attachments[0].id,imageId);assert.equal(active().messages.at(-2).documents[0].id,documentId)
  const oldReply=state().replyTargets?.[active().messages.length-1]?.token
  pass('real SDK through UI sends image/document and receives four explicit approvals for repeated same-file edit, create and delete')
  const p=await open(changed.turnId)
  assert.deepEqual(p.files.map(f=>[f.path,f.operation]),[['a.txt','restore'],['new.txt','remove'],['c.txt','recreate']])
  assert.ok(p.files[0].diff.includes('-A2')&&p.files[0].diff.includes('+A0'))
  assert.match(await js('document.querySelector(".reply-retract-dialog").innerText'),/数据.*无法撤回/)
  assert.equal(read('a.txt'),'A2');assert.ok(exists('new.txt'));assert.equal(exists('c.txt'),false)
  await snap('retract-preview');await close()
  pass('preview shows all net file operations and diff, warns external data not unsent; cancel does not change files')
  const loggedOutPreview={turnId:p.turnId,revision:p.revision,token:p.token}
  await act('logout');await act('login',key);await act('select',id)
  await assert.rejects(action('retractConfirm',loggedOutPreview));assert.equal(read('a.txt'),'A2')
  pass('logout and re-login to the same account invalidates old preview token without touching disk')
  // Actual first encrypted journal save failure, before any project write.
  const retry=await open(changed.turnId),tmpRecord=path.join(store,'sessions.dat.tmp')
  assert.ok(!fs.existsSync(tmpRecord));fs.mkdirSync(tmpRecord)
  try{
    await click('#retract-confirm')
    await until(()=>js('!!document.querySelector(".retract-error")||/保存失败|日志未能安全保存/.test(document.querySelector(".reply-retract-dialog")?.innerText||"")'),'actual disk fault reported')
    assert.equal(active().messages.length,priorCount+2);assert.equal(read('a.txt'),'A2');assert.ok(exists('new.txt'));assert.equal(exists('c.txt'),false)
    assert.ok(fs.existsSync(imageObject)&&fs.existsSync(docObject));assert.equal(active().retractJournal,undefined)
  }finally{fs.rmdirSync(tmpRecord)}
  await close()
  const confirmed=await open(changed.turnId)
  assert.notEqual(confirmed.token,retry.token)
  await click('#retract-confirm')
  await until(()=>active().messages.length===priorCount&&js('!document.querySelector(".reply-retract-dialog")'),'real confirmation committed')
  assert.equal(read('a.txt'),'A0');assert.equal(exists('new.txt'),false);assert.equal(read('c.txt'),'C0')
  assert.deepEqual(active().native,prior);assert.equal(active().changes.length,0)
  assert.equal(fs.existsSync(imageObject),false);assert.equal(fs.existsSync(docObject),false)
  if(oldReply)await assert.rejects(action('send',{text:'P70_RETRACT_VERIFY',replyToken:oldReply}))
  pass('first journal failure touched no file/attachment/history; retry explicit UI confirm restores all files and exact native, removes only revoked attachment refs/objects')
  await send('P70_RETRACT_VERIFY')
  assert.equal(active().messages.at(-1).text,'P70_RETRACT_VERIFIED_PRECEDING_HISTORY')
  pass('next ordinary SDK request receives precise preceding native checkpoint, not reverted prompt/assistant/tools')
  const conflict=await send('P70_RETRACT_CONFLICT',2)
  const cp=await open(conflict.turnId)
  fs.writeFileSync(file('b.txt'),'EXTERNAL AFTER PREVIEW')
  await click('#retract-confirm')
  await until(()=>js('!!document.querySelector(".retract-error")||/冲突|改变/.test(document.querySelector(".reply-retract-dialog")?.innerText||"")'),'conflict surfaced')
  assert.equal(read('a.txt'),'AC');assert.equal(read('b.txt'),'EXTERNAL AFTER PREVIEW');assert.equal(active().messages.at(-1).turnId,conflict.turnId)
  await snap('external-conflict');await close()
  const stale={turnId:cp.turnId,revision:cp.revision,token:cp.token}
  await act('logout');await act('login',other);await act('model',model)
  await assert.rejects(action('retractConfirm',stale));await assert.rejects(action('retractPreview',{turnId:conflict.turnId}))
  await send('P70_RETRACT_FOREIGN');assert.equal(active().messages.at(-1).text,'P70_RETRACT_FOREIGN_OK')
  await act('logout');await act('login',key);await act('select',id)
  await assert.rejects(action('retractConfirm',stale))
  assert.equal(active().messages.at(-1).turnId,conflict.turnId)
  pass('external modification after preview cancels all work; account switch rejects prior owner preview/confirmation, independent thread retained')
  const editEvidence=await testEdit()
  // Emulate a crash exactly between the real durable rollback transaction and
  // the new model admission (same transaction implementation as editConfirm).
  await act('projectNew',active().projectId);await act('model',model);await act('autoSessionTitles',false)
  await send('P702_EDIT_SEED');const stopped=await send('P702_PENDING_ORIGINAL')
  const pendingId=db.active,pendingToken=require('node:crypto').randomUUID(),pre=buildRetractionPreview(db,active(),{turnId:stopped.turnId})
  const {turnId,revision,token}=pre.view
  await confirmRetraction({db,s:active(),value:{turnId,revision,token},preview:pre.internal,save,replacement:{id:pendingToken,text:'P702_PENDING_RETRY'}})
  assert.equal(active().messages.length,2);assert.equal(active().pendingMessageEdit.id,pendingToken)
  Object.assign(editEvidence,{pendingId,pendingToken})
  await act('select',id)
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({...editEvidence,owner,id,nativeID:active().native.data.info.id,conflictTurn:conflict.turnId,stale}))
  writeReport();console.log('P70 RETRACT ACCEPTANCE OK');app.quit()
}
