// Disposable Windows profiles only. Real Electron IPC / renderer / OpenCode / approved Windows process tree.
// Only the remote model is synthetic. Evidence is metadata; never record raw terminal history or credentials.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{dialog}=require('electron')
module.exports=async({win,db,store,action,update,state,app})=>{
 const phase=(process.env.MANBO_V6_TEST_PHASE||'').replace(/^p74-e2e-shell-/,''),model='fixture-p74-background',key='offline-fixture-key',dir=store+'-workspace',dirB=dir+'-B',evidence=store+'-evidence',J=JSON.stringify
 assert.match(store,/^D:\\Manbo-Test-Archive\\p74-temp\\manbo-p3-test-[a-f0-9]{32}$/i)
 for(const p of [dir,dirB,evidence])fs.mkdirSync(p,{recursive:true})
 let work=dir
 const local=n=>path.join(work,n),exists=n=>fs.existsSync(local(n)),read=n=>fs.readFileSync(local(n),'utf8').trim(),lines=n=>read(n).split(/\r?\n/),release=()=>fs.writeFileSync(local('release.txt'),'fixture release')
 const began=Date.now(),marks=[],mark=(what,info={})=>{marks.push({ms:Date.now()-began,what,...info});console.log('P743 CHECK '+what)}
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),js=s=>win.webContents.executeJavaScript(s),sess=()=>db.sessions.find(s=>s.id===db.active),apply=async(t,v)=>{await action(t,v);update()}
 let renderError='';win.webContents.on('console-message',event=>{if(event.level==='error'&&/ReferenceError|TypeError|not defined|React error/i.test(event.message))renderError=event.message.slice(0,300)})
 const rows=()=>state().backgroundTasks||[],sugs=()=>state().backgroundSuggestions||[],receipt=id=>state().terminalTaskReceipts?.find(x=>(x.taskId??x.id)===id),get=id=>rows().find(x=>x.id===id)
 const stats=()=>({phase,active:db.active,tasks:state().tasks.map(x=>x.id),approval:state().approval?.kind,rows:rows().map(x=>[x.kind,x.source,x.phase,x.eventState,x.reasonCode]),sug:sugs().map(x=>[x.kind,x.source]),last:sess()?.messages?.slice(-2).map(x=>[x.role,x.runState,x.text?.slice(0,140),x.tools?.map(t=>[t.name,t.phase,t.status,t.error?.slice?.(0,100)])])})
 async function until(fn,name,ms=30000){const t=Date.now();while(Date.now()-t<ms){assert.ok(!renderError,'actual renderer error: '+renderError);const v=await fn();if(v)return v;await sleep(70)}throw Error(name+' '+J(stats()))}
 const click=sel=>until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel,12000)
 const alive=p=>{if(!Number.isSafeInteger(p)||p<1)return false;try{process.kill(p,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
 const finished=(s,t)=>until(()=>s.messages.some(x=>x.role==='assistant'&&x.runState==='succeeded'&&x.text===t)&&!state().tasks.some(x=>x.id===s.id),'native reply '+t)
 async function send(prompt){const id=db.active,s=sess(),n=s.messages.length;await until(()=>js('(()=>{const e=document.querySelector(".composer textarea");if(!e||e.disabled||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(id)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(prompt)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'composer '+prompt);await click('#send');await until(()=>s.messages.slice(n).some(x=>x.role==='user'&&x.text===prompt),'committed user '+prompt)}
 const saving=path.join(evidence,'cold.json'),started=()=>until(()=>exists('starts.txt')&&Number(read('starts.txt')),'app-started shell process')
 const onePid=(pid,requireFinish)=>{assert.deepEqual(lines('starts.txt'),[String(pid)],'process started more than once');if(requireFinish)assert.deepEqual(lines('finishes.txt'),[String(pid)],'finish is not original PID')}
 const summaries=owner=>owner.messages.filter(m=>m.backgroundEventId&&m.role==='assistant')
 const ended=async(id,phase)=>{await until(()=>get(id)?.phase===phase,'task '+phase);return get(id)}
 let chosen=dir
 dialog.showOpenDialog=async()=>({filePaths:[chosen],canceled:false});dialog.showMessageBox=async()=>({response:0})
 global.fetch=async(input,opts={})=>{const u=new URL(input?.url||input);assert.equal(u.origin,'https://api.manbo.cloud');if(u.pathname==='/api/pricing')return Response.json({success:true,data:[],supported_endpoint:{}});assert.equal(u.pathname,'/v1/models');assert.equal(new Headers(opts.headers).get('authorization'),'Bearer '+key);return Response.json({data:[{id:model}]})}
 try{
 if(phase==='permission-scan'){
  await apply('login',key);await until(()=>js("!!document.querySelector('main textarea')"),'signed-in real composer')
  await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
  const owner=sess();assert.equal(owner.root,dir)
  await apply('permission','full');assert.equal(state().permission.mode,'full')
  fs.mkdirSync(local('.ssh'));fs.mkdirSync(local('manual-only-tree'));fs.writeFileSync(local('manual-only-tree/keep.txt'),'KEEP')
  fs.writeFileSync(local('PERMISSION_SCAN_MARKER.txt'),'fixture')
  await send('P743_PERMISSION_SCAN');await finished(owner,'P743_PERMISSION_SCAN_OK')
  const scan=owner.messages.at(-1).tools.find(t=>t.name==='run_terminal')
  assert.equal(scan.phase,'completed');assert.ok(scan.approvals.some(a=>a.method==='full'&&a.decision==='allowed'));assert.ok(scan.output.includes('PERMISSION_SCAN_MARKER.txt'));assert.ok(!scan.output.includes('.ssh'));assert.ok(!state().approval)
  mark('Actual PowerShell skipped synthetic credential directory and delivered inventory with full grant')
  await send('P743_PERMISSION_DENY_THEN_LIST');await finished(owner,'P743_PERMISSION_DENY_THEN_LIST_OK')
  const tools=owner.messages.at(-1).tools.filter(t=>['run_terminal','write_file'].includes(t.name))
  assert.equal(tools.length,3);assert.equal(tools[0].hostIssue,'fullLocalForbidden');assert.equal(tools[1].phase,'completed');assert.ok(tools[1].output.includes('PERMISSION_SCAN_MARKER.txt'));assert.equal(tools[2].hostIssue,'fullLocalForbidden');assert.ok(!exists('manual-bypass.txt'));assert.equal(read('manual-only-tree/keep.txt'),'KEEP');assert.ok(!state().approval)
  mark('Independent actual metadata query continued after denied destructive command; subsequent mutation still denied')
 }else if(phase==='document-cancel'){
  const fixture=require('./verify-workspace-document-fixture.json')
  await apply('login',key);await until(()=>js("!!document.querySelector('main textarea')"),'signed-in real composer')
  await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
  const owner=sess();assert.equal(owner.root,dir)
  fs.writeFileSync(local('P743-CANCEL-TEST.docx'),Buffer.from(fixture.docx,'base64'))
  fs.writeFileSync(local('离线文档（详细稿）.docx'),Buffer.from(fixture.docx,'base64'))
  await send('P743_DOC_CANCEL')
  // Test-only stage probe reports the actual utility process PID after spawn;
  // the real host's AbortSignal and actual renderer stop action do the work.
  const pid=await until(()=>globalThis.__p743DocParsingPid&&alive(globalThis.__p743DocParsingPid)&&globalThis.__p743DocParsingPid,'actual parsing utility spawned')
  const start=Date.now()
  await click('#send')
  await until(()=>!alive(pid)&&!state().tasks.some(x=>x.id===owner.id),'cancelled utility and SDK task',12000)
  const stopped=owner.messages.at(-1);assert.ok(['stopped','interrupted'].includes(stopped.runState))
  assert.ok(!J(stopped.tools).includes('DOCX 42 & 中文'));assert.ok(!stopped.tools.some(t=>t.name==='read_document'&&t.phase==='completed'))
  mark('Actual renderer stop killed original parsing utility without content transfer or replay',{elapsed:Date.now()-start})
  await send('P743_DOC_COLD');await finished(owner,'P743_DOC_COLD_DONE')
  mark('New authorized document read succeeded after cancellation')
 }else if(phase==='document'||phase==='document-reopen'){
  const fixture=require('./verify-workspace-document-fixture.json'),docs=[['离线文档（详细稿）.docx','docx'],['预算.xlsx','xlsx'],['演示.pptx','pptx'],['参考.pdf','pdf']]
  const expanded=[['旧版文档（中文）.doc','doc','FORGE LEGACY DOC 中文正文'],['旧版预算.xls','xls','SECOND SHEET 8174'],['旧版演示.ppt','ppt','FORGE_BODY_1 中文正文'],['富文本.rtf','rtf','FORGE LEGACY DOC 中文正文'],['开放文档.odt','odt','FORGE LEGACY DOC 中文正文'],['开放表格.ods','ods','SECOND SHEET 8174'],['开放演示.odp','odp','FORGE ODP 第一页']]
  if(phase==='document'){
   await apply('login',key);await until(()=>js("!!document.querySelector('main textarea')"),'signed-in real composer')
   await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
   const owner=sess();assert.equal(owner.root,dir)
   for(const [name,kind] of [...docs,...expanded])fs.writeFileSync(local(name),Buffer.from(fixture[kind],'base64'))
   fs.writeFileSync(local('broken.docx'),'invalid Office archive')
   fs.writeFileSync(path.join(store,'external.docx'),Buffer.from(fixture.docx,'base64'))
   await send('P743_DOC_READ');await finished(owner,'P743_DOC_READ_DONE')
   const first=owner.messages.at(-1),reads=first.tools.filter(t=>t.name==='read_document')
   assert.equal(reads.length,4);assert.ok(reads.every(t=>t.phase==='completed'&&t.status==='已完成'&&t.output.includes('不写入操作记录')))
   assert.ok(!first.tools.some(t=>t.name==='run_terminal'))
   assert.ok(!J(first.tools).includes('DOCX 42')&&!J(first.tools).includes('PDF page one 8174'))
   assert.ok(!state().approval)
   mark('Real native SDK read four local document formats by exact path under default permission; raw content excluded from operation logs')
   for(const [prompt,count] of [['P743_DOC_LEGACY',4],['P743_DOC_ODF',3]]){
    await send(prompt);await finished(owner,prompt+'_DONE')
    const native=owner.messages.at(-1),items=native.tools.filter(t=>t.name==='read_document')
    assert.equal(items.length,count);assert.ok(items.every(t=>t.phase==='completed'&&t.output.includes('不写入操作记录')))
    assert.ok(!native.tools.some(t=>t.name==='run_terminal'))
    assert.ok(!J(items).includes('FORGE LEGACY DOC 中文正文')&&!J(items).includes('SECOND SHEET 8174')&&!J(items).includes('FORGE_BODY_1 中文正文'))
    mark('Real isolated SDK extraction '+prompt,{count})
   }
   // Same verified formats are accepted through the actual renderer/main
   // attachment IPC and encrypted vault, with only extracted text sent.
   for(const [name,kind,expected] of expanded){
    const received=await js('window.manbo.documents.import('+J(owner.id)+',{name:'+J(name)+',bytes:Uint8Array.from(atob('+J(fixture[kind])+'),c=>c.charCodeAt(0))})')
    assert.ok(!received?.error,received?.error)
    const ref=state().documentDraft?.find(x=>x.name===name)
    assert.ok(ref&&ref.kind===kind&&!ref.localReference)
    const preview=await js('window.manbo.documents.preview('+J(owner.id)+','+J(ref.id)+')')
    assert.ok(!preview?.error&&J(preview).includes(expected),'native structured preview '+kind)
    assert.ok(!J(preview).includes('0M8R4KGxGuEA'),'raw CFB in preview')
   }
   assert.equal(state().documentDraft.length,7)
   await send('P743_DOC_ATTACH');await finished(owner,'P743_DOC_ATTACH_DONE')
   assert.equal(owner.messages.findLast(x=>x.role==='user').documents.length,7)
   assert.equal(state().documentDraft.length,0)
   mark('All seven additional formats entered through actual renderer document import, preview, vault and SDK submission; no original bytes transmitted')
   await send('P743_DOC_DENIAL');await finished(owner,'P743_DOC_DENIAL_DONE')
   const last=owner.messages.at(-1),checks=last.tools.filter(t=>t.name==='read_document')
   assert.equal(checks.length,3);assert.deepEqual(checks.map(t=>t.phase),['failed','failed','completed'])
   assert.ok(!last.tools.some(t=>t.name==='run_terminal'))
   mark('Escape and malformed Office file failed; corrected independent exact document succeeded without terminal')
   await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
   win.webContents.invalidate();await win.webContents.capturePage();await sleep(200)
   const im=await win.webContents.capturePage();assert.ok(!im.isEmpty());fs.writeFileSync(path.join(evidence,'workspace-document-read.png'),im.toPNG())
   fs.writeFileSync(saving,J({owner:owner.id,first:first.turnId}))
  }else{
   const saved=JSON.parse(fs.readFileSync(saving,'utf8')),owner=db.sessions.find(x=>x.id===saved.owner),first=owner.messages.find(x=>x.turnId===saved.first&&x.role==='assistant')
   assert.equal(first.tools.filter(t=>t.name==='read_document'&&t.phase==='completed').length,4)
   assert.ok(!J(first.tools).includes('DOCX 42'))
   await send('P743_DOC_COLD');await finished(owner,'P743_DOC_COLD_DONE')
   assert.equal(owner.messages.at(-1).tools.filter(x=>x.name==='read_document'&&x.phase==='completed').length,1)
   mark('Cold encrypted-session restore retained redacted summaries and a new legitimate direct read succeeded')
  }
 }else if(phase==='delivery'||phase==='delivery-reopen'){
  const name='离线验收报告（详细版）.docx',fixture=require('./verify-delivery-docx-fixture.json'),file=local(name)
  const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex')
  const targetHash=hash(Buffer.from(fixture.second,'base64')),firstHash=hash(Buffer.from(fixture.first,'base64'))
  const actionLog=path.join(evidence,'delivery-actions.jsonl'),actionRows=()=>fs.existsSync(actionLog)?fs.readFileSync(actionLog,'utf8').trim().split(String.fromCharCode(10)).filter(Boolean).map(x=>JSON.parse(x)):[]
  const proofFile=path.join(evidence,'delivery-real-proof.json'),deliverySelector=(turn)=>'[data-run="'+turn+'"] .delivery-file'
  if(!win.webContents.debugger.isAttached())win.webContents.debugger.attach('1.3')
  const nativeMouse=async(expr,button='left')=>{
   const r=await js("(()=>{const e="+expr+";if(!e)return null;e.scrollIntoView({block:'center',inline:'nearest'});const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
   assert.ok(r);await sleep(100)
   const hit=await js("(()=>{const e="+expr+";return e?.contains(document.elementFromPoint("+r.x+","+r.y+"))&&!e.disabled})()")
   assert.ok(hit,'real mouse target not hit-testable')
   const cd=win.webContents.debugger,buttons=button==='right'?2:1,x=Math.round(r.x),y=Math.round(r.y)
   await cd.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
   await cd.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,buttons,clickCount:1})
   await cd.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button,buttons:0,clickCount:1})
  }
  const buttonExpr=turn=>"Array.from(document.querySelectorAll("+J(deliverySelector(turn))+")).find(e=>e.title==="+J(file)+")"
  const screenshot=async name=>{await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await win.webContents.capturePage();await sleep(200);const im=await win.webContents.capturePage();assert.ok(!im.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),im.toPNG())}
  if(phase==='delivery'){
   await apply('login',key);await until(()=>js("!!document.querySelector('main textarea')"),'signed-in real composer')
   await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
   const owner=sess();assert.equal(owner.root,dir)
   await apply('permission','full');assert.equal(state().permission.mode,'full')
   fs.writeFileSync(local('unchanged-output.txt'),'unchanged synthetic file')
   await send('P743_DELIVERY_FAIL_FIRST');await finished(owner,'P743_DELIVERY_FAIL_FIRST_DONE')
   const failed=owner.messages.at(-1),first=failed.tools.find(t=>t.name==='run_terminal')
   assert.ok(first);assert.equal(first.status,'未成功');assert.equal(first.deliveryOutputs?.length||0,0)
   assert.equal(hash(fs.readFileSync(file)),firstHash)
   assert.equal(await js("document.querySelectorAll("+J(deliverySelector(failed.turnId))+").length"),0)
   mark('Actual nonzero terminal generated a partial existing Chinese DOCX; no receipt or card')
   await send('P743_DELIVERY_UPDATE');await finished(owner,'P743_DELIVERY_UPDATE_DONE')
   const updated=owner.messages.at(-1),native=updated.tools.find(t=>t.name==='run_terminal'),receipts=native.deliveryOutputs
   assert.equal(native.status,'已完成');assert.equal(hash(fs.readFileSync(file)),targetHash)
   assert.deepEqual(receipts.map(r=>[path.basename(r.path),r.outputKind]),[[name,'updated'],['new-output.txt','created']])
   assert.equal(receipts[0].beforeSha256,firstHash);assert.equal(receipts[0].sha256,targetHash)
   assert.equal(fs.readFileSync(local('unchanged-output.txt'),'utf8'),'unchanged synthetic file');assert.ok(!exists('not-created.docx'))
   await until(()=>js("!!("+buttonExpr(updated.turnId)+")"),'actual Chinese updated file card')
   await until(()=>js("document.querySelectorAll("+J(deliverySelector(updated.turnId))+").length===2"),'only two verified cards')
   const checkCardLayout=async()=>{
    const geom=await js("(()=>{const f=document.querySelector('.thread'),r=f.getBoundingClientRect(),rows=[...document.querySelectorAll("+J(deliverySelector(updated.turnId))+")];return {viewport:innerWidth,body:document.documentElement.scrollWidth,cards:rows.map(b=>{const x=b.getBoundingClientRect(),y=b.querySelector('span').getBoundingClientRect();return {fits:x.left>=r.left-1&&x.right<=r.right+1&&y.left>=x.left-1&&y.right<=x.right+1,wrapped:getComputedStyle(b.querySelector('span')).whiteSpace==='normal',width:x.width,height:x.height}})}})()")
    assert.ok(geom.body<=geom.viewport+1&&geom.cards.length===2&&geom.cards.every(c=>c.fits&&c.wrapped),JSON.stringify(geom))
    return geom
   }
   const wideCard=await checkCardLayout()
   win.setContentSize(850,700);await until(()=>js('Math.abs(innerWidth-850)<3'),'narrow Chinese file cards')
   const narrowCard=await checkCardLayout();await js('('+buttonExpr(updated.turnId)+')?.scrollIntoView({block:"center"})');await screenshot('delivery-chinese-narrow')
   mark('Full native filenames wrap inside chat column at wide and narrow 150% DPI; no horizontal overflow',{wideCard,narrowCard})
   win.setContentSize(1240,820);await until(()=>js('Math.abs(innerWidth-1240)<3'),'restore normal delivery viewport')
   await nativeMouse(buttonExpr(updated.turnId),'right')
   await until(()=>js("document.querySelectorAll('.delivery-options button').length===4"),'real right-click options')
   assert.equal(await js("document.activeElement.dataset.deliveryAction"),'open');await screenshot('delivery-chinese-menu')
   await nativeMouse("document.querySelector('[data-delivery-action=openWith]')")
   await until(()=>actionRows().length===1,'actual Windows Open With adapter call')
   await nativeMouse(buttonExpr(updated.turnId));await until(()=>actionRows().length===2,'actual default open adapter call')
   assert.deepEqual(actionRows(),[['openWith',file],['open',file]])
   mark('Actual successful contained overwrite: before/after SHA receipt, genuine Chinese card, real mouse right Open With and left default; no actual OS launch')
   await send('P743_DELIVERY_UNCHANGED');await finished(owner,'P743_DELIVERY_UNCHANGED_DONE')
   const unchanged=owner.messages.at(-1),u=unchanged.tools.find(t=>t.name==='run_terminal')
   assert.equal(u.status,'已完成');assert.equal(u.deliveryOutputs?.length||0,0);assert.equal(hash(fs.readFileSync(file)),targetHash)
   assert.equal(await js("document.querySelectorAll("+J(deliverySelector(unchanged.turnId))+").length"),0)
   mark('Successful same-byte rewrite not recorded as another output; prior verified card may be stale after rewrite')
   await send('P743_DELIVERY_BAD_LINK');await finished(owner,fixture.badReply)
   const bad=owner.messages.at(-1)
   await until(()=>js("!!document.querySelector("+J('[data-run="'+bad.turnId+'"] .message-link-unverified')+")"),'unsupported sandbox visibly marked')
   assert.equal(await js("document.querySelectorAll("+J(deliverySelector(bad.turnId))+").length"),0)
   assert.equal(await js("document.querySelectorAll("+J('[data-run="'+bad.turnId+'"] a[href], [data-run="'+bad.turnId+'"] .message-browser-link')+").length"),0)
   await nativeMouse("document.querySelector("+J('[data-run="'+bad.turnId+'"] .message-link-unverified')+")");await sleep(100)
   assert.equal(actionRows().length,2);await screenshot('invalid-sandbox-not-clickable')
   mark('Actual list_files plus model sandbox markdown remains visibly unavailable; no synthetic file row or OS open')
   // A same-byte rewrite may legitimately invalidate the old identity receipt.
   // Generate another verified change, leaving its exact hash/stamp intact for cold reopen.
   fs.writeFileSync(file,Buffer.from(fixture.first,'base64'))
   await send('P743_DELIVERY_FRESH');await finished(owner,'P743_DELIVERY_FRESH_DONE [查看报告](<'+file+'>)')
   const last=owner.messages.at(-1),tr=last.tools.find(x=>x.name==='run_terminal'),r=tr.deliveryOutputs.find(x=>x.path===file)
   assert.equal(tr.resultReceipt,'received')
   assert.equal(last.tools.filter(t=>t.callId===tr.callId).length,1)
   assert.equal(r.outputKind,'updated');assert.equal(r.sha256,targetHash);assert.equal(r.beforeSha256,firstHash)
   await until(()=>js("!!("+buttonExpr(last.turnId)+")"),'fresh cold-reopen receipt')
   const inline="document.querySelector("+J('[data-run="'+last.turnId+'"] .message-delivery-link')+")"
   await until(()=>js("!!("+inline+")"),'verified Markdown path bound to receipt')
   await nativeMouse(inline,'right')
   await until(()=>js("!!document.querySelector('.delivery-options [data-delivery-action=openWith]')"),'inline file menu')
   await nativeMouse("document.querySelector('[data-delivery-action=openWith]')")
   await until(()=>actionRows().length===3,'inline open with')
   await nativeMouse(inline)
   await until(()=>actionRows().length===4,'inline default open')
   assert.deepEqual(actionRows().slice(-2),[['openWith',file],['open',file]])
   await nativeMouse(inline,'right')
   await until(()=>js("!!document.querySelector('.delivery-options [data-delivery-action=reveal]:enabled')"),'inline reveal enabled')
   await nativeMouse("document.querySelector('[data-delivery-action=reveal]')")
   await until(()=>actionRows().length===5,'reveal exact path through IPC')
   assert.deepEqual(actionRows().at(-1),['reveal',file])
   await screenshot('verified-inline-link')
   mark('Exact Markdown link and file card share verified native actions')
   fs.writeFileSync(proofFile,J({owner:owner.id,turn:last.turnId,receiptHash:targetHash,receiptBefore:firstHash,messageCount:owner.messages.length,actionsBefore:actionRows().length}))
   mark('Fresh exact host receipt prepared for real encrypted cold restart')
  }else{
   const saved=JSON.parse(fs.readFileSync(proofFile,'utf8')),owner=db.sessions.find(x=>x.id===saved.owner)
   assert.ok(owner);if(db.active!==owner.id)await apply('select',owner.id)
   assert.equal(owner.messages.length,saved.messageCount);assert.equal(owner.root,dir)
   const answer=owner.messages.find(x=>x.turnId===saved.turn&&x.role==='assistant'),r=answer.tools.find(t=>t.name==='run_terminal').deliveryOutputs.find(x=>x.path===file)
   assert.equal(answer.tools.find(t=>t.name==='run_terminal').resultReceipt,'received')
   assert.equal(r.outputKind,'updated');assert.equal(r.beforeSha256,saved.receiptBefore);assert.equal(r.sha256,saved.receiptHash)
   assert.equal(hash(fs.readFileSync(file)),saved.receiptHash)
   await until(()=>js("!!("+buttonExpr(saved.turn)+")"),'real cold persisted Chinese card')
   await nativeMouse(buttonExpr(saved.turn));await until(()=>actionRows().length===saved.actionsBefore+1,'cold default open')
   assert.deepEqual(actionRows().at(-1),['open',file]);await screenshot('delivery-cold-card')
   fs.writeFileSync(file,Buffer.from(fixture.first,'base64'))
   await nativeMouse(buttonExpr(saved.turn))
   await until(()=>js("!!document.querySelector("+J('[data-run="'+saved.turn+'"] .delivery-files small[role=status]')+")"),'stale exact target rejected')
   assert.equal(actionRows().length,saved.actionsBefore+1)
   const stale='[data-run="'+saved.turn+'"] .delivery-status'
   await until(()=>js("document.querySelector("+J(stale)+")?.textContent.includes('已修改')"),'history shows file change')
   await nativeMouse("document.querySelector("+J(stale+' button:last-child')+")")
   await until(()=>actionRows().length===saved.actionsBefore+2,'copy historical path through verified IPC')
   assert.deepEqual(actionRows().at(-1),['copy',file])
   await screenshot('delivery-changed-path')
   fs.renameSync(file,file+'.moved')
   await nativeMouse("document.querySelector("+J(stale+' button:first-child')+")")
   await until(()=>js("document.querySelector("+J(stale)+")?.textContent.includes('已移走')"),'recheck detects moved output')
   assert.equal(actionRows().length,saved.actionsBefore+2)
   await screenshot('delivery-moved-path')
   mark('Encrypted restart kept exact receipt; changed bytes deny open but retain scoped path copy')
  }
 }else if(phase.endsWith('-reopen')){
  const prior=JSON.parse(fs.readFileSync(saving,'utf8')),owner=db.sessions.find(x=>x.id===prior.owner),row=owner?.backgroundRuns?.find(x=>x.id===prior.id)
  if(phase==='flow-reopen'){
   work=owner.root
   assert.equal(state().chatDirectory,dir)
   assert.equal(path.dirname(path.dirname(work)),dir)
   assert.equal(state().projects.some(p=>p.root===work),false)
  }
  assert.ok(row);if(db.active!==owner.id)await apply('select',owner.id)
  assert.equal(row.phase,prior.expected);await until(()=>receipt(row.id)?.phase===prior.expected,'active cold receipt')
  if(prior.expected==='unknown'){await until(()=>!alive(prior.pid),'cold crash helper stopped owned process',8000);assert.ok(!exists('finishes.txt'),'cold crash reported success')}
  await sleep(1300);assert.equal(summaries(owner).length,prior.summaryCount);onePid(prior.pid,prior.expected==='completed')
  await send('P743_COLD_'+row.id+'_'+prior.expected);await finished(owner,'P743_COLD_OK');onePid(prior.pid,prior.expected==='completed')
  mark('Encrypted second launch preserved receipts; no command or summary replay',{phase:row.phase,pid:prior.pid})
 }else{
  await apply('login',key)
  await until(()=>js("!!document.querySelector('main textarea')&&!!document.querySelector('.side-brand')"),'real signed-in renderer root/composer',12000)
  if(['accept','full','stop','flow'].includes(phase)){
   assert.equal(state().projects.length,0)
   assert.ok(sess().pendingDirectory&&!fs.existsSync(sess().root))
   if(phase==='flow')await apply('chatDirectory','choose')
   if(phase==='accept'){
    await until(()=>js("!!document.querySelector('#folder')"),'signed-in composer')
    await sleep(300)
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true}))")
    await click('#choose-chat-directory')
    await until(()=>state().chatDirectory===dir,'directory setting from renderer')
    await click('#settings-back')
    assert.equal(state().chatDirectory,dir)
    assert.equal(path.dirname(path.dirname(sess().root)),dir)
    await apply('chatDirectory','reset')
    assert.equal(state().customChatDirectory,false)
    await apply('chatDirectory','choose')
   }
   work=sess().root
   assert.ok(!fs.existsSync(work))
   await until(()=>js("document.querySelector('#folder')?.textContent.includes('默认目录')"),'default folder label')
   mark('Independent chat planned without creating an empty directory')
  }else await apply('folder')
  await apply('model',model);await apply('autoSessionTitles',false)
  const owner=sess(),original=owner.id,prompt='P743_START_'+phase
  if(phase==='buildclock'){
   fs.writeFileSync(local('package.json'),J({name:'manbo-p743-fixture',version:'1.0.0',private:true,scripts:{test:'node fixture-build.cjs'}}))
   fs.writeFileSync(local('.npmrc'),'offline=true\nfund=false\naudit=false\nupdate-notifier=false\nlogs-max=0\ncache="'+local('npm-cache').replaceAll('\\','/')+'"\n')
   fs.writeFileSync(local('fixture-build.cjs'),"const fs=require('node:fs');fs.appendFileSync('starts.txt',process.pid+'\\n');console.log('P743_BUILD_PID='+process.pid);const end=Date.now()+70000;const t=setInterval(()=>{if(fs.existsSync('release.txt')||Date.now()>end){clearInterval(t);fs.appendFileSync('finishes.txt',process.pid+'\\n');console.log('P743_BUILD_FINISH')}},100)")
  }
  if(phase.startsWith('wait-')){
   // Real composer, real SDK/PowerShell and process; only upstream response and
   // disposable workspace data are synthetic. No drive scan or external API.
   fs.writeFileSync(local('wait-fixture.cjs'),"const fs=require('node:fs');fs.appendFileSync('starts.txt',process.pid+'\\n');const deadline=Date.now()+70000;const t=setInterval(()=>{if(fs.existsSync('release.txt')||Date.now()>deadline){clearInterval(t);console.log('WAIT_REAL_EXIT_731');fs.appendFileSync('finishes.txt',process.pid+'\\n')}},70)")
   await apply('globalPermission','full');assert.equal(state().permission.mode,'full')
   await send(prompt);const pid=await started(),info=await until(()=>state().terminalTaskReceipts?.find(r=>r.phase==='running'&&r.canSetWait),'live originating terminal')
   const {id}=info,button='[data-bg-wait="'+id+'"]',parked='[data-bg-task="'+id+'"][data-bg-path="background-wait"]'
   await until(()=>js('!!document.querySelector('+J(button)+')'),'persistent button after native launch')
   const shownAt=Date.now()
   if(phase!=='wait-auto')await click(button)
   await until(()=>js('!!document.querySelector('+J(parked)+')'),'visible background wait',41000)
   if(phase==='wait-auto')assert.ok(Date.now()-shownAt>=25000,'not the real 30-second product wait threshold')
   assert.ok(alive(pid));assert.equal(get(id).source,null);assert.ok(state().tasks.some(x=>x.id===original));assert.equal(summaries(owner).length,0)
   await click('#task-manager')
   await until(()=>js('!!document.querySelector('+J('[data-bg-manager="'+id+'"]')+')'),'parked terminal visible in task manager')
   assert.equal(await js('document.querySelectorAll(".tasks-dialog .bg-manager-row,.tasks-dialog [data-task]").length'),1)
   await click('[aria-label="关闭任务管理器"]')
   if(phase==='wait-manual'){
    await click(button);await sleep(9000)
    assert.equal(receipt(id).waitMode,undefined);assert.ok(alive(pid));await click(button)
   }
   if(phase==='wait-stop'){
    await click('[data-bg-stop="'+id+'"]');await until(()=>!alive(pid),'original child terminated')
    await until(()=>get(id)?.phase==='cancelled','supervised stop result')
   }else{
    await apply('newChat');assert.notEqual(db.active,original)
    assert.ok(!receipt(id));assert.ok(alive(pid));assert.equal(get(id).waitMode,'background')
    const reject=await js('window.manbo.invoke("terminalWaitMode",'+J({id,wait:false})+','+J(db.active)+')')
    assert.ok(reject?.error);assert.ok(alive(pid))
    if(phase==='wait-revoke'){
     await apply('globalPermission','default');await until(()=>!alive(pid),'revocation in other session stopped original process')
     await until(()=>get(id)?.phase==='cancelled','revoked supervised result')
    }else{
     release();await finished(owner,'P743_WAIT_RESULT_OK');assert.equal(get(id).phase,'completed');assert.notEqual(db.active,original)
     await apply('select',original);assert.equal(receipt(id).exitCode,0);assert.ok(receipt(id).output.includes('WAIT_REAL_EXIT_731'))
    }
   }
   const stopped=phase==='wait-revoke'||phase==='wait-stop'
   assert.equal(exists('finishes.txt'),!stopped);onePid(pid,!stopped);assert.equal(summaries(owner).length,0);assert.equal(get(id).eventState,undefined)
   mark('Real original process and SDK turn: '+phase,{pid,phase:get(id).phase})
  }else if(phase==='full'){
   await apply('prepareDirectory');assert.ok(fs.statSync(work).isDirectory())
   // Seed only synthetic 0.32.1 consent. It must not authorize this broader mode.
   db.permissionDefaults={...(db.permissionDefaults||{}),[db.profile]:'full-v2'}
   owner.permissionOverride={mode:'full',policyVersion:2,owner:db.profile,projectId:owner.projectId,root:owner.root};update()
   assert.equal(state().permission.globalMode,'default');assert.equal(state().permission.mode,'default')
   const suite=local('tools\\protocol_lab\\tests');fs.mkdirSync(suite,{recursive:true})
   fs.writeFileSync(path.join(suite,'test_scope.py'),"import pathlib, unittest\nclass LocalTest(unittest.TestCase):\n def test_exact_command(self):\n  with pathlib.Path(__file__).with_name('executed.txt').open('a', encoding='utf-8') as f: f.write('one\\n')\n  print('P743_EXACT_PYTHON_OK')\n")
   const marker=path.join(suite,'executed.txt'),exact='python -B -X utf8 -m unittest discover -s tools\\protocol_lab\\tests -p "test_*.py"'
   await send('P743_EXACT_PYTHON');const oldApproval=await until(()=>state().approval?.kind==='shell'&&state().approval,'legacy approval is not v3');assert.equal(oldApproval.detail,exact);assert.equal(oldApproval.timeoutSeconds,1800);assert.ok(!fs.existsSync(marker));await click('#deny');await finished(owner,'P743_EXACT_PYTHON_DONE');assert.ok(!fs.existsSync(marker))
   let freshConsent=0;dialog.showMessageBox=async(_window,options)=>{assert.equal(options.defaultId,1);assert.ok(options.detail.includes('不再逐条按命令名称确认'));freshConsent++;return {response:0}}
   await apply('permission','full');assert.equal(freshConsent,1);assert.equal(state().permission.mode,'full');assert.equal(owner.permissionOverride.policyVersion,3)
   dialog.showMessageBox=async()=>({response:0})
   await send('P743_EXACT_PYTHON');await finished(owner,'P743_EXACT_PYTHON_DONE');assert.equal(fs.readFileSync(marker,'utf8').trim(),'one');assert.ok(!state().approval)
   const latestTool=()=>owner.messages.findLast(m=>m.role==='assistant')?.tools?.find(t=>t.name==='run_terminal')
   assert.ok(latestTool().output.includes('P743_EXACT_PYTHON_OK'));assert.ok(latestTool().approvals.some(a=>a.method==='full'&&a.decision==='allowed'))
   await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');win.webContents.invalidate();await win.webContents.capturePage();await sleep(200);fs.writeFileSync(path.join(evidence,'v3-exact-no-approval.png'),(await win.webContents.capturePage()).toPNG())
   mark('Exact user Python unittest command with flags, Windows path, quoted glob and 1800s: v2 persisted denied by default, v3 once-confirmed runs exactly once')
   fs.writeFileSync(local('build custom.cjs'),"console.log('P743_CUSTOM_NODE_OK',process.argv[2])");fs.writeFileSync(local('pipe source.txt'),'lowercase')
   await send('P743_CUSTOM_SCRIPT');await finished(owner,'P743_CUSTOM_SCRIPT_DONE');assert.ok(latestTool().output.includes('P743_CUSTOM_NODE_OK --profile=preview'))
   await send('P743_CUSTOM_PIPE');await finished(owner,'P743_CUSTOM_PIPE_DONE');assert.equal(read('pipe result.txt'),'LOWERCASE')
   assert.ok(!state().approval);mark('Arbitrary Node script arguments and compound PowerShell variable/pipeline executed under the user grant')
   const externalCwd=path.join(dirB,'外部 构建');fs.mkdirSync(externalCwd);fs.writeFileSync(path.join(externalCwd,'AGENTS.md'),'P743_EXTERNAL_GUIDE: work only in this fixture directory.')
   await send('P743_V3_OUTSIDE_CWD '+externalCwd);await finished(owner,'P743_EXTERNAL_CWD_DONE');assert.equal(fs.readFileSync(path.join(externalCwd,'cwd result.txt'),'utf8').trim(),'P743_EXTERNAL_CWD_OK');assert.ok(latestTool().approvals.some(a=>a.method==='full'&&a.decision==='allowed'&&a.target.includes(externalCwd)))
   mark('External Unicode absolute cwd executed once after actual scoped AGENTS review under the same grant')
   await send(prompt)
   await finished(owner,'P743_ORIGIN_RETURNED')
   await until(()=>summaries(owner).some(m=>m.text==='P743_SUMMARY_OK')&&!state().tasks.length,'auto background result')
   assert.ok(owner.messages.some(m=>m.localGuidance))
   assert.ok(!state().approval)
   mark('Full access auto-approved managed terminal and delivered independent summary')
   assert.equal(await js("document.querySelectorAll('.delivery-files').length"),0)
   const extFile=path.join(dirB,'外部 验收.md');fs.writeFileSync(extFile,'EXTERNAL_BEFORE')
   await send('P743_EXTERNAL_WRITE '+extFile);await finished(owner,'P743_EXTERNAL_WRITTEN')
   const extChange=owner.changes.find(r=>r.files.some(f=>f.path===extFile))
   assert.equal(extChange.root,owner.root);assert.equal(extChange.scope.session,owner.id);assert.equal(fs.readFileSync(extFile,'utf8'),'EXTERNAL_AFTER')
   assert.ok(owner.messages.flatMap(m=>m.tools||[]).some(t=>t.changeId===extChange.id&&t.approvals?.some(a=>a.target===extFile&&a.method==='full'&&a.decision==='allowed')))
   const delivered=target=>js("Array.from(document.querySelectorAll('.delivery-file')).some(b=>b.title==="+J(target)+")")
   const deliveryButton=target=>"Array.from(document.querySelectorAll('.delivery-file')).find(b=>b.title==="+J(target)+")"
   await until(()=>delivered(extFile),'visible Unicode external deliverable')
   const showMenu=()=>js("(()=>{const b="+deliveryButton(extFile)+",r=b.getBoundingClientRect();b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+18,clientY:r.top+r.height/2}))})()")
   const feedBeforeMenu=await js("document.querySelector('.feed').scrollHeight")
   await showMenu()
   await until(()=>js("document.querySelectorAll('.delivery-options button').length===4"),'4 contextual file choices')
   assert.equal(await js("document.querySelector('.feed').scrollHeight"),feedBeforeMenu)
   assert.equal(await js("document.activeElement.dataset.deliveryAction"),'open')
   await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))")
   assert.equal(await js("document.activeElement.dataset.deliveryAction"),'openWith')
   await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
   await until(()=>js("!document.querySelector('.delivery-options')&&document.activeElement.classList.contains('delivery-file')"),'Escape restores path focus')
   await showMenu();await until(()=>js("document.querySelectorAll('.delivery-options button').length===4"),'context menu reopened')
   await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
   win.webContents.invalidate();await win.webContents.capturePage();await sleep(200)
   assert.ok(await js("(()=>{const menu=document.querySelector('.delivery-options'),r=menu.getBoundingClientRect();return r.width>0&&r.width<=205&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1})()"),'delivery menu fits actual viewport')
   fs.writeFileSync(path.join(evidence,'delivery-right-click.png'),(await win.webContents.capturePage()).toPNG())
   await click('[data-delivery-action="openWith"]')
   const osActions=path.join(evidence,'delivery-actions.jsonl')
   const actionCount=()=>fs.existsSync(osActions)?fs.readFileSync(osActions,'utf8').trim().split(/\r?\n/).filter(Boolean).length:0
   await until(()=>actionCount()===1,'OS adapter receives openWith only')
   await js(deliveryButton(extFile)+'.click()');await until(()=>actionCount()===2,'left-click default OS adapter')
   assert.deepEqual(fs.readFileSync(osActions,'utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x)),[['openWith',extFile],['open',extFile]])
   const origin=owner.messages.find(m=>m.tools?.some(t=>t.changeId===extChange.id)),id=await js(deliveryButton(extFile)+'.dataset.deliveryId')
   await apply('permission','default');await until(async()=>!(await delivered(extFile)),'revoked external link removed')
   const deniedClick=await js("window.manbo.deliveries.act("+[owner.id,origin.turnId,id,'open'].map(J).join(',')+")");assert.ok(deniedClick.error);assert.equal(actionCount(),2)
   mark('Authenticated external delivery: actual joined path, right-click menu, cancel handoff, left-click default, revocation; native OS calls intercepted in isolated fixture')
   await send('P743_EXTERNAL_BLOCK '+extFile);await finished(owner,'P743_EXTERNAL_BLOCKED')
   assert.equal(fs.readFileSync(extFile,'utf8'),'EXTERNAL_AFTER')
   await apply('permission','full');const undo=apply('undo',extChange.id)
   await until(()=>state().approval?.kind==='file','actual external undo confirmation');await click('#allow');await undo
   assert.equal(fs.readFileSync(extFile,'utf8'),'EXTERNAL_BEFORE');assert.equal(extChange.state,'undone')
   mark('External Chinese/space read-edit and OS bytes, original encrypted session receipt, revoked denial and explicit native undo')

   fs.writeFileSync(local('AGENTS.md'),'Use the project file tools for edits.')
   await apply('select',original)
   await send('P743_CREATE_PAIR');await finished(owner,'P743_PAIR_CREATED')
   assert.ok(exists('package.json')&&exists('test.cjs'))
   for(const name of ['package.json','test.cjs'])await until(()=>delivered(local(name)),'both generated patch files represented')
   await send('P743_DELIVER_OUTPUT');await finished(owner,'P743_DELIVERY_FINISHED');assert.ok(!state().approval)
   const term=owner.messages.at(-1),declared=term.tools.find(t=>t.name==='run_terminal').deliveryOutputs
   assert.deepEqual(declared.map(x=>x.path),[local('终端 交付.txt')])
   await until(()=>delivered(local('终端 交付.txt')),'visible verified foreground terminal output');assert.equal(read('终端 交付.txt'),'Offline fixture output')
   fs.renameSync(local('终端 交付.txt'),local('fixture-held.txt'));fs.writeFileSync(local('终端 交付.txt'),'different')
   await js(deliveryButton(local('终端 交付.txt'))+'.click()');await until(()=>js("!!document.querySelector('.delivery-files small[role=status]')"),'no stale shell open');assert.equal(actionCount(),2)
   mark('Multiple project deliverables and actual foreground Windows terminal declared output (old file not claimed); stale click rejected on host')
   const records=owner.messages.flatMap(m=>m.tools||[]).flatMap(t=>t.approvals||[])
   for(const name of ['package.json','test.cjs'])assert.ok(records.some(a=>a.method==='full'&&a.decision==='allowed'&&a.target===name))
   mark('Two root files approved in one patch after prior terminal activity')
   await send('P743_TEST_PAIR');await finished(owner,'P743_TEST_FINISHED')
   assert.ok(owner.messages.flatMap(m=>m.tools||[]).some(t=>t.output?.includes('P743_SCRIPT_OK')&&t.approvals?.some(a=>a.method==='full')))
   // The fake model picks a project-defined check, then uses a loopback-only
   // HTTP fixture. All permission decisions and PowerShell processes are real.
   fs.writeFileSync(local('package.json'),J({private:true,scripts:{test:'node test.cjs','our-offline-gate':'node test.cjs'}}))
   await send('P743_OWNER_WORKFLOW');await finished(owner,'P743_OWNER_WORKFLOW_OK')
   let localHits=0;const server=require('node:http').createServer((req,res)=>{assert.equal(req.method,'HEAD');assert.equal(req.url,'/health');localHits++;res.writeHead(200);res.end()})
   await new Promise((r,x)=>server.once('error',x).listen(0,'127.0.0.1',r))
   try{await send('P743_OWNER_HEALTH_'+server.address().port);await finished(owner,'P743_OWNER_HEALTH_OK');assert.equal(localHits,1)}finally{await new Promise(r=>server.close(r))}
   const v2Shell=owner.messages.flatMap(m=>m.tools||[]).filter(t=>t.name==='run_terminal'&&t.approvals?.some(a=>a.method==='full'&&a.decision==='allowed'))
   assert.ok(v2Shell.some(t=>t.output?.includes('P743_SCRIPT_OK')&&t.approvals.some(a=>a.reason==='当前会话已确认的本机完整访问')))
   assert.ok(v2Shell.some(t=>t.output?.includes('200')&&t.approvals.some(a=>a.reason==='当前会话已确认的本机完整访问')))
   mark('Versioned foreground grant executed custom project workflow and one no-redirect loopback HEAD with no per-command dialog')
   fs.writeFileSync(local('temporary-test-output.tmp'),'disposable fixture output');await send('P743_INFO_CLEAN');await finished(owner,'P743_INFO_CLEAN_DONE');assert.ok(!exists('temporary-test-output.tmp'));assert.ok(latestTool().output.includes('P743_INFORMATION_AND_CLEAN_OK')&&latestTool().output.includes('git version'));assert.ok(latestTool().approvals.some(a=>a.method==='full'&&a.decision==='allowed'));assert.ok(!state().approval)
   mark('Actual informational CLI versions and ordinary single-file cleanup executed without modal')
   fs.mkdirSync(local('manual-only-tree'));fs.writeFileSync(local('manual-only-tree/keep.txt'),'KEEP');await send('P743_DANGER');await finished(owner,'P743_DENIED_OK')
   assert.ok(!state().approval);assert.equal(read('manual-only-tree/keep.txt'),'KEEP');assert.ok(!exists('manual-bypass.txt'))
   const dangerTools=owner.messages.findLast(m=>m.role==='assistant').tools,forbidden=dangerTools.filter(t=>['run_terminal','write_file'].includes(t.name))
   assert.ok(dangerTools.filter(t=>!forbidden.includes(t)).every(t=>t.name==='project_instructions'&&t.phase==='completed'));assert.equal(forbidden.length,2);for(const t of forbidden){assert.equal(t.phase,'not_executed');assert.equal(t.hostIssue,'fullLocalForbidden');assert.equal(t.decision,'not_granted');assert.ok(t.approvals.some(a=>a.method==='policy'&&a.decision==='forbidden'))}
   mark('Explicit recursive deletion forbidden without approval; no process effect, same-turn alternate file mutation also refused')
   await send('P743_V3_CANCEL');await finished(owner,'P743_V3_CANCEL_STARTED');await until(()=>exists('v3-live-pid.txt'),'actual v3 granted Process ID')
   const v3pid=Number(read('v3-live-pid.txt'));assert.ok(v3pid>0&&alive(v3pid));assert.ok(!exists('v3-finish.txt'))
   await apply('permission','default');await until(()=>!alive(v3pid),'full-auto original process terminated on permission downgrade',15000)
   await until(()=>!rows().some(r=>r.phase==='running')&&!state().tasks.length,'revoked background task settled',15000);assert.ok(!exists('v3-finish.txt'));mark('Downgrading full access stopped the actual auto-authorized managed PID, no completion side effect')
   await send('P743_EXACT_PYTHON');const afterRevoke=await until(()=>state().approval?.kind==='shell'&&state().approval,'revoked Python requires manual');assert.equal(afterRevoke.detail,exact);await click('#deny');await finished(owner,'P743_EXACT_PYTHON_DONE');assert.equal(fs.readFileSync(marker,'utf8').trim(),'one')
   await send('P743_DANGER_DEFAULT');const explicitDefault=await until(()=>state().approval?.kind==='shell'&&state().approval,'default permits explicit manual review');assert.equal(explicitDefault.permissionMode,'default');assert.equal(read('manual-only-tree/keep.txt'),'KEEP');await click('#allow');await finished(owner,'P743_DANGER_DEFAULT_DONE');assert.ok(!exists('manual-only-tree'));assert.ok(latestTool().approvals.some(a=>a.method==='manual'&&a.decision==='allowed'))
   mark('Same harmless synthetic cleanup in default mode used explicit user approval and executed')
   await send('P743_AFTER_DOWNGRADE')
   await until(()=>state().approval?.kind==='file','downgrade requires file approval')
   assert.ok(!exists('later.txt'))
   await click('#deny');await finished(owner,'P743_DEFAULT_OK')
   assert.ok(!exists('later.txt'))
   mark('Revocation restored manual file approval and denial did not write')
  }else{
  await send(prompt);const auth=await until(()=>state().approval?.kind==='shell'&&state().approval,'actual Windows shell approval')
  if(work!==dir){
   assert.equal(sess().root,work);assert.ok(fs.statSync(work).isDirectory())
   assert.ok(state().sessions.find(x=>x.id===original).automatic)
   assert.equal(state().projects.length,0)
   mark('Independent workspace created on demand and approved using normal terminal policy')
  }
  if(phase==='buildclock'){assert.equal(auth.detail,'npm.cmd test');assert.equal(auth.timeoutSeconds,130)}else assert.ok(auth.detail.includes('starts.txt'));assert.ok(!exists('starts.txt'));assert.equal(rows().length,0,'pre-approval started background work')
  const draftProbe=async label=>{
   const n=owner.messages.length,probe='P770_UNSENT_'+label
   assert.ok(!state().backgroundQueueEligible&&!state().backgroundUserWaiting)
   await js('(()=>{const e=document.querySelector(".composer textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(probe)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
   await sleep(150)
   await js('document.querySelector(".composer textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
   await sleep(250)
   assert.equal(await js('document.querySelector(".composer textarea").value'),probe)
   assert.equal(owner.messages.length,n)
   assert.ok(!state().backgroundUserWaiting&&state().tasks.some(x=>x.id===original))
   mark(label+' kept Enter as unsent draft without creating another turn')
  }
  if(phase==='denied'){
   await draftProbe('APPROVAL')
   assert.equal(state().approval?.id,auth.id)
   assert.equal(exists('starts.txt'),false)
  }
  await click(phase==='denied'?'#deny':'#allow')
  if(phase==='denied'){await finished(owner,'P743_ORIGIN_RETURNED');assert.equal(exists('starts.txt'),false);assert.equal(rows().length,0);mark('Denied real approval produced no process and no background task')}
  else{
   const pid=await started(),procAt=Date.now();assert.ok(alive(pid));mark('Approved Windows PowerShell began before result',{pid})
   let row,sug
   if(['buildclock','accept','timeout','decline','ignore','stale'].includes(phase)){
    sug=await until(()=>sugs().find(x=>x.kind==='terminal'),'system suggestion after real elapsed time',phase==='buildclock'?41000:25000)
    assert.ok(alive(pid));assert.ok(Date.now()-procAt>=(phase==='buildclock'?27000:6500),'suggestion timer began before actual process launch');assert.equal(rows().filter(x=>x.source).length,0)
    await until(()=>js('!!document.querySelector("[data-bg-accept]")'),'actual suggestion visible')
    if(phase==='buildclock'||phase==='accept'||phase==='timeout')await click('[data-bg-accept="'+sug.id+'"]')
    if(phase==='decline')await click('[data-bg-keep="'+sug.id+'"]')
    if(['decline','ignore','stale'].includes(phase)){
     assert.ok(state().tasks.some(x=>x.id===original));release();await finished(owner,'P743_ORIGIN_RETURNED')
     if(phase==='stale')await js('window.manbo.invoke("backgroundSuggestion",'+J({id:sug.id,accept:true})+','+J(original)+')')
     assert.equal(sugs().length,0);assert.equal(rows().filter(x=>x.source).length,0);assert.equal(summaries(owner).length,0);onePid(pid,true)
     mark('Completion after '+phase+' stayed foreground without relaunch or summary',{pid})
    }
   }
   if(phase==='dependent'){await draftProbe('DEPENDENCY');await sleep(8600);assert.ok(state().tasks.some(x=>x.id===original));assert.equal(sugs().length,0);assert.equal(rows().filter(x=>x.source).length,0);release();await finished(owner,'P743_ORIGIN_RETURNED');onePid(pid,true);mark('Explicit result dependency forbids suggestion and background execution')}
   if(!['dependent','decline','ignore','stale'].includes(phase)){
    row=await until(()=>rows().find(x=>x.kind==='terminal'&&x.source),'detached terminal receipt');const id=row.id
    assert.equal(row.source,sug?'system_suggestion':'model');if(sug)assert.equal(id,sug.id)
    await finished(owner,'P743_ORIGIN_RETURNED');const ref=await until(()=>receipt(id),'originating terminal receipt')
    assert.equal(ref.originTurnId,row.originTurnId);assert.equal(ref.toolCallId,row.toolCallId);assert.ok(row.runId||ref.runId)
    mark('One original SDK writer released and original approved command detached',{pid,id,source:row.source})
    if(phase==='flow'){
     await send('P743_FOLLOW_A_1');await finished(owner,'P743_ANSWER_A_1')
     await send('P743_FOLLOW_A_2');await finished(owner,'P743_ANSWER_A_2');assert.ok(alive(pid))
     chosen=dirB;await apply('folder');await apply('model',model);const b=sess();assert.notEqual(b.root,owner.root);assert.notEqual(b.id,original)
     const staleOwner=await js('window.manbo.invoke("stopBackgroundTask",'+J({id})+' ,'+J(b.id)+')');assert.ok(staleOwner?.error);assert.ok(alive(pid),'B cannot stop A task');
     assert.ok(!receipt(id));await send('P743_OTHER_B');await finished(b,'P743_OTHER_OK')
     fs.writeFileSync(path.join(dirB,'readable.txt'),'marker_B_is_readable');await send('P743_B_READ');await finished(b,'P743_B_READ_OK')
     for(const op of ['WRITE','SHELL']){
      const n=b.messages.length;await send('P743_LOCK_'+op)
      const blocked=await until(()=>b.messages.slice(n).find(m=>m.role==='assistant'&&m.runState==='succeeded'&&m.text==='P743_LOCK_ATTEMPT_FINISHED'),'locked '+op)
      const tool=blocked.tools?.at(-1);assert.ok(tool&&['not_executed','blocked','failed','unknown'].includes(tool.phase),'lock should give explicit denied/busy receipt, got '+J([tool?.phase,tool?.status,tool?.output?.slice(0,120)]))
      assert.ok(!state().approval,'no mutation approval in B while A holds lease');assert.equal(fs.existsSync(path.join(dirB,op==='WRITE'?'contended.txt':'contended-shell.txt')),false)
      await until(()=>!state().tasks.some(t=>t.id===b.id),'writer B released')
     }
     release();await ended(id,'completed');await until(()=>get(id).eventState==='delivered','summary from latest A export')
     assert.equal(db.active,b.id);assert.ok(!receipt(id));assert.equal(summaries(b).length,0);assert.equal(summaries(owner).length,1);assert.equal(summaries(owner)[0].text,'P743_SUMMARY_OK')
     await apply('select',original);const final=receipt(id);assert.equal(final.exitCode,0);assert.ok(final.truncated);assert.ok(final.output.length<=16100);assert.ok(final.output.includes('P743_END_PID='+pid));assert.ok(!final.output.includes(key));assert.ok(!final.output.includes('Z'.repeat(20000)))
     await until(()=>js('!!document.querySelector("[data-bg-kind=terminal][data-bg-phase=completed]")'),'rendered terminal result');onePid(pid,true)
     fs.writeFileSync(saving,J({id,owner:original,pid,expected:'completed',summaryCount:1}))
     mark('Latest A context summarized once while B kept focus; B mutations+shell denied, ordinary chat available; bounded output redacted, same PID',{length:final.output.length,pid})
    }else if(phase==='stop'){
     const child=await until(()=>exists('child.txt')&&Number(read('child.txt')),'owned child PID');assert.ok(alive(child))
     await send('P743_BUSY_FOREGROUND');await until(()=>state().tasks.some(x=>x.id===original)&&owner.messages.at(-1)?.text?.includes('P743_WAITING_'),'foreground streaming before task stop')
     await click('[data-bg-stop="'+id+'"]');await ended(id,'cancelled');await until(()=>!alive(pid)&&!alive(child),'owned process tree stopped')
     assert.ok(!exists('finishes.txt'));onePid(pid,false);await finished(owner,'P743_WAITING_REPLY_SURVIVED')
     mark('Task-specific stop killed both real PIDs, session remains usable',{pid,child})
    }else if(phase==='scope'){
     await apply('archiveSession',{id:original,archived:true});await until(()=>!alive(pid),'revoked scope process stopped');onePid(pid,false);assert.equal(summaries(owner).length,0);assert.ok(!exists('finishes.txt'))
     mark('Revoked/archived origin cancels live process without foreign result or summary')
    }else if(phase==='timeout'){
     await until(()=>get(id).phase!=='running','original timeout',16000);const elapsed=Date.now()-procAt
     assert.ok(elapsed<19100&&elapsed>=10500,'timeout restarted after transfer: '+elapsed);assert.notEqual(get(id).phase,'completed');await until(()=>!alive(pid),'timed-out process gone');assert.ok(!exists('finishes.txt'));onePid(pid,false)
     mark('Original 13-second deadline applied across actual 8-second handoff',{elapsed,phase:get(id).phase})
    }else if(phase==='nonzero'){
     release();await ended(id,'failed');assert.equal(receipt(id).exitCode,7);await until(()=>get(id).eventState==='delivered','nonzero accurately summarized with exit 7');onePid(pid,true)
     mark('Nonzero PowerShell exit persisted and presented as failure',{exit:receipt(id).exitCode})
    }else if(phase==='crash'){
     assert.ok(alive(pid));fs.writeFileSync(saving,J({id,owner:original,pid,expected:'unknown',summaryCount:0}));mark('Detached durable intent present at abrupt exit',{pid})
    }else if(phase==='buildclock'||phase==='accept'){
     assert.ok(alive(pid));release();await ended(id,'completed');await until(()=>get(id).eventState==='delivered','accepted handoff summary');onePid(pid,true);assert.equal(summaries(owner).length,1);mark(phase==='buildclock'?'Real 30s product threshold: ordinary unflagged npm.cmd test handed off existing process with explicit 130s approval':'Accepted suggestion handed off same running PID once',{pid,elapsedSinceMarker:Date.now()-procAt})
    }
   }
  }
  }
 }
 fs.writeFileSync(path.join(evidence,'shell-'+phase+'.json'),J({phase,marks}));console.log('P74 E2E PASS shell-'+phase);if(phase==='crash')app.exit(0);else app.quit()
 }catch(e){try{if(!exists('release.txt'))release()}catch{};fs.writeFileSync(path.join(evidence,'shell-'+phase+'-failure.json'),J({error:e.message,marks,state:stats()}));throw e}
}
