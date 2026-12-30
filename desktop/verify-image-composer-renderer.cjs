// UI-only fixture: production renderer and CSP with a no-network synthetic broker.
// The real vault, native worker and approval workflow are separately covered by P68.1 E2E.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_IMAGE_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-image-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated image fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const Sessions=['a','b'].map(id=>({id,title:'合成会话 '+id,model:'合成模型',messages:[],messageCount:0}))
const state={logged:true,revision:0,account:'UI fixture',active:'a',sessions:Sessions,projects:[],models:['合成模型'],agentProfiles:[],permission:{mode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
const refs={a:[],b:[]},pixels=new Map(),calls=[],actionLog=[],permissionOps=[],failedIds=new Set()
const docRefs={a:[],b:[]},docContents=new Map(),docOps=[],missingDocs=new Set()
let capability={status:'unknown',source:'unknown'},win,seq=0,network=0,errors=[],delayImport=false,delaySend=false,delayDoc=false
const wait=ms=>new Promise(r=>setTimeout(r,ms)),snap=()=>structuredClone({...state,revision:++state.revision,imageDraft:refs[state.active],documentDraft:docRefs[state.active],imageCapability:capability}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,v,owner)=>{
  if(type==='state')return {state:snap()};assert.equal(owner,state.active);actionLog.push({type,owner})
  if(type==='select'){state.active=v;update();return {state:snap()}}
  if(type==='permission'){
    assert.ok(['default','full','inherit'].includes(v));permissionOps.push({id:owner,value:v});state.permission={mode:'default',available:false,configAvailable:!Sessions.find(s=>s.id===owner).recoveryAvailable,globalMode:'default',overrideMode:v,configuredMode:v==='full'?'full':'default'};update();return {state:snap()}
  }
  calls.push({type,text:typeof v==='string'?v:v.text,count:v.attachmentIds?.length||0})
  if(type!=='send')throw Error('Unexpected non-chat destination')
  const target=Sessions.find(s=>s.id===owner),rr=[...refs[owner]],dd=[...docRefs[owner]]
  assert.deepEqual(dd.map(x=>x.id),v.documentIds||[])
  if(dd.length)calls.at(-1).documents=dd.map(x=>x.id)
  if(delaySend)await wait(350)
  assert.deepEqual(rr.map(x=>x.id),v.attachmentIds||[])
  const turnId='t'+(++seq);target.messages.push({role:'user',text:typeof v==='string'?v:v.text,turnId,attachments:rr,documents:dd},{role:'assistant',text:'合成回复',turnId,model:target.model});target.messageCount=target.messages.length
  refs[owner]=[];docRefs[owner]=[];update();return {state:snap()}
})
const imageOps=[],imageImports=[]
ipcMain.handle('image-ui-fixture',async(_,op,id,...v)=>{
  assert.ok(['a','b'].includes(id))
  if(op==='import'){
    const {bytes,mime}=v[0];assert.equal(mime,'image/png');assert.ok(bytes.byteLength>40);imageImports.push({id})
    if(delayImport)await wait(350)
    const key='sample'+(++seq);const r={id:key,kind:'image',width:64,height:36,mime,bytes:bytes.byteLength,displayName:'图片'}
    refs[id].push(r);pixels.set(key,Buffer.from(bytes));update()
  }else if(op==='draft'){refs[id]=v[0].map(key=>refs[id].find(r=>r.id===key));update()}
  else if(op==='preview'){imageOps.push({id,op,key:v[0],full:v[1]});if(failedIds.has(v[0]))return {error:'本地图片不可用'};return {mime:'image/png',bytes:new Uint8Array(pixels.get(v[0]))}}
  else if(op==='reuse'){const [turn,key]=v;const r=Sessions.find(s=>s.id===id).messages.find(m=>m.role==='user'&&m.turnId===turn)?.attachments.find(r=>r.id===key);assert.ok(r);refs[id].push(r);update()}
  else throw Error('Unknown image fixture operation')
  return {ok:true}
})
ipcMain.handle('document-ui-fixture',async(_,op,id,...v)=>{
  assert.ok(['a','b'].includes(id));docOps.push({id,op})
  if(op==='import'){
    const {name,bytes}=v[0];assert.deepEqual(Object.keys(v[0]).sort(),['bytes','name'])
    assert.ok(name.endsWith('.txt')||name.endsWith('.pdf')||name.endsWith('.xlsx'))
    assert.ok(bytes.byteLength>0)
    if(delayDoc)await wait(350)
    const key='doc'+(++seq),kind=name.endsWith('.pdf')?'pdf':name.endsWith('.xlsx')?'xlsx':'text'
    const body=kind==='pdf'?'':Buffer.from(bytes).toString()
    const sections=[{label:kind==='pdf'?'第 1 页':kind==='xlsx'?'工作表 1：示例':'正文',text:body}]
    const warnings=kind==='pdf'?['第 1 页未提取到文字，未执行 OCR。']:[]
    const metadata={id:key,name,kind,rawBytes:bytes.byteLength,chars:body.length,sectionCount:sections.length,warnings,truncated:false}
    docContents.set(key,{kind,sections,warnings,truncated:false});docRefs[id].push(metadata);update()
  }else if(op==='draft'){docRefs[id]=v[0].map(key=>docRefs[id].find(r=>r.id===key));update()}
  else if(op==='preview'){if(missingDocs.has(v[0]))return {error:'本地文件不可用'};return docContents.get(v[0])}
  else if(op==='reuse'){
    const [turn,key]=v,r=Sessions.find(s=>s.id===id).messages.find(m=>m.role==='user'&&m.turnId===turn)?.documents.find(d=>d.id===key)
    assert.ok(r);docRefs[id].push(r);update()
  }else throw Error('Unknown document fixture operation')
  return {ok:true}
})
const js=async code=>{try{return await win.webContents.executeJavaScript(code)}catch(e){throw Error('Renderer fixture action failed: '+(code.length>220?'(synthetic input payload omitted)':code.slice(0,180)),{cause:e})}}
const selector=s=>'document.querySelector('+JSON.stringify(s)+')'
const visible=s=>js('!!'+selector(s))
const until=async(fn,name)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await js(selector(s)+'.click()');await wait(25)}
const text=async v=>{await js('(()=>{const e=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')}
const key=async(selectorString,opts)=>{await js(selector(selectorString)+'.dispatchEvent(new KeyboardEvent("keydown",'+JSON.stringify({bubbles:true,cancelable:true,...opts})+'))')}
async function paste({bad=false,plainOnly=false}={}){
  await js('(async()=>{const dt=new DataTransfer();dt.setData("text/plain", "example clipboard text");'+(plainOnly?'':'const canvas=document.createElement("canvas");canvas.width=64;canvas.height=36;const g=canvas.getContext("2d");g.fillStyle="#347d79";g.fillRect(0,0,64,36);g.fillStyle="white";g.fillText(String(crypto.getRandomValues(new Uint8Array(1))[0]),8,24);const b=await new Promise(r=>canvas.toBlob(r));dt.items.add(new File('+(bad?'[]':'[b]')+', "sample.png", {type:"image/png"}));dt.setData("text/html","<img src=example.invalid>");')+'const e=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(e,"clipboardData",{value:dt});const handled=!document.querySelector("textarea").dispatchEvent(e);if(handled!=='+(!plainOnly)+')throw Error("Incorrect native paste handling")})()')
}
const first='[aria-label="待发送图片"] .mf-thumb',desk=()=>js('document.querySelector("textarea").value')
async function shot(name){win.webContents.invalidate();await wait(240);const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())}
const dropMode=process.env.MANBO_DROP_FIXTURE_MODE
const fileImportCount=()=>docOps.filter(x=>x.op==='import').length
const dropCounts=()=>({documents:fileImportCount(),images:imageImports.length})
async function dragFile(target,{name='drop.txt',image=false,plain=false,stage='all',usePoint=false}={}){
  // Use real Chromium DragEvent/DataTransfer objects, not direct broker or
  // component calls. Only synthetic file contents and image pixels enter.
  const options=JSON.stringify({target,name,image,plain,stage,usePoint})
  return js('(async()=>{const o='+options+'; const base=document.querySelector(o.target);if(!base)throw Error("drop target unavailable");const r=base.getBoundingClientRect();let x=Math.max(1,Math.min(innerWidth-2,r.left+r.width/2)),y=Math.max(1,Math.min(innerHeight-2,r.top+r.height/2));const t=o.usePoint?document.elementFromPoint(x,y):base;if(!t||!base.contains(t))throw Error("drop point obscured");let dt=window.__forgeFixtureTransfer;if(o.stage!=="finish"&&o.stage!=="leave"){dt=new DataTransfer();dt.setData("text/plain","synthetic-native-text");if(!o.plain&&o.name)for(const n of(Array.isArray(o.name)?o.name:[o.name]))dt.items.add(new File(["Synthetic local file"],n,{type:"text/plain"}));if(!o.plain&&o.image)for(let i=0;i<Number(o.image);i++){const c=document.createElement("canvas");c.width=64;c.height=36;const g=c.getContext("2d");g.fillStyle="#347d79";g.fillRect(0,0,64,36);const b=await new Promise(r=>c.toBlob(r));dt.items.add(new File([b],"synthetic-"+i+".png",{type:"image/png"}))}window.__forgeFixtureTransfer=dt}if(!dt)throw Error("fixture drag missing");const event=type=>{const e=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y});t.dispatchEvent(e);return e.defaultPrevented};const result={target:t.tagName};if(o.stage==="start"||o.stage==="all"){result.enter=event("dragenter");result.over=event("dragover")}if(o.stage==="finish"||o.stage==="all"){result.drop=event("drop");delete window.__forgeFixtureTransfer}if(o.stage==="leave"){result.leave=event("dragleave");delete window.__forgeFixtureTransfer}return result})()')
}
async function dropShot(name){
  await js('new Promise(r=>{setTimeout(r,500);requestAnimationFrame(()=>requestAnimationFrame(r))})')
  await shot(name+'-first');await wait(180);await shot(name)
}
async function baselineConversationDrop(){
  assert.equal(dropMode,'before')
  await text('合成测试草稿')
  const before=dropCounts(),welcome=await dragFile('.welcome')
  await wait(500);assert.deepEqual(dropCounts(),before,'baseline welcome has no ingest')
  await dropShot('before-welcome-drop')
  const inside=await dragFile('textarea');await until(()=>docRefs.a.length===1,'baseline composer import')
  assert.equal(fileImportCount(),before.documents+1)
  await dropShot('before-composer-drop')
  await click('#send');await until(()=>visible('.thread'),'baseline thread exists')
  await until(()=>docRefs.a.length===0,'baseline sent doc')
  const threaded=await dragFile('.thread')
  await wait(500);assert.equal(docRefs.a.length,0);assert.equal(fileImportCount(),before.documents+1)
  await dropShot('before-thread-drop')
  assert.ok(welcome.over&&welcome.drop&&threaded.over&&threaded.drop,'old global guard prevents navigation but does not import')
  assert.equal(network,0)
  fs.writeFileSync(path.join(out,'drop-before.json'),JSON.stringify({bundle:'pre-change production renderer',welcome,inside,threaded,documentImportCalls:fileImportCount(),imageImportCalls:imageImports.length,network,knownDefect:'Welcome and message thread do not admit files; only textarea/composer does.'},null,2))
  console.log('DROP BEFORE REPRODUCED: welcome and thread default protected but zero import; textarea adds exactly one document; zero network.')
}async function conversationDropAfter(){
  assert.equal(dropMode,'after')
  let navAttempts=0
  win.webContents.on('will-navigate',e=>{navAttempts++;e.preventDefault()})
  const checks=[]
  const pass=(name,detail={})=>{checks.push({name,...detail});console.log('DROP PASS '+name)}
  const waitIdle=()=>until(()=>js('!document.querySelector("[aria-label=添加文件]")?.disabled&&!document.querySelector("[aria-label=添加图片]")?.disabled'),'attachment ingestion idle')
  const record=async(target,options,expected,label)=>{
    const before=dropCounts(),oldCalls=calls.length
    const got=await dragFile(target,options)
    assert.ok(got.over&&got.drop,'file gesture navigation prevented: '+label)
    await until(()=>fileImportCount()===before.documents+expected.documents&&imageImports.length===before.images+expected.images,label)
    await waitIdle();await wait(100)
    assert.deepEqual(dropCounts(),{documents:before.documents+expected.documents,images:before.images+expected.images},label+' imports once per file')
    assert.equal(calls.length,oldCalls,label+' does not send')
    pass(label,got);return got
  }
  const blocked=async(target,label)=>{
    const before=dropCounts(),oldCalls=calls.length,got=await dragFile(target,{name:'blocked.txt',image:1})
    await wait(300);assert.deepEqual(dropCounts(),before,label+' no unauthorized import');assert.equal(calls.length,oldCalls)
    assert.ok(got.over&&got.drop,label+' prevents file navigation')
    pass(label,got)
  }
  const clearCurrent=async()=>{
    while(docRefs[state.active].length){const n=docRefs[state.active].length;await click('.mf-draft-documents [aria-label="移除文件 1"]');await until(()=>docRefs[state.active].length===n-1,'remove document');await waitIdle()}
    while(refs[state.active].length){const n=refs[state.active].length;await click('.mf-draft-images [aria-label="移除图 1"]');await until(()=>refs[state.active].length===n-1,'remove image');await waitIdle()}
    assert.ok(!(await visible('.mf-draft-documents .mf-doc-card'))&&!(await visible('.mf-draft-images .mf-draft-tile')))
  }
  const resize=async(width)=>{
    win.setContentSize(width,780);await until(()=>js('innerWidth==='+width),'responsive '+width)
    await js('window.dispatchEvent(new Event("resize"))')
    await until(()=>js('document.body.scrollWidth<=innerWidth+1'),'no horizontal overflow')
  }
  await resize(1240)
  state.permission={mode:'default',available:false,configAvailable:true,globalMode:'default',overrideMode:'inherit',configuredMode:'default'};update()
  assert.ok(!Sessions[0].root&&!Sessions[0].projectId,'rootless session fixture')
  await click('#permission');await until(()=>visible('#permission-full'),'rootless permission menu')
  assert.equal(await js('document.querySelectorAll(".permission-menu [role=menuitemradio]").length'),2,'only two permission choices')
  assert.equal(await js('document.querySelector("#permission-default").getAttribute("aria-checked")'),'true','current default selected')
  assert.equal(await js('!!document.querySelector("#permission-inherit")'),false,'no redundant inherit choice')
  assert.equal(await js('document.querySelector("#permission-full").disabled'),false,'rootless menu permits configuring Full')
  await click('#permission-full')
  await until(()=>visible('#permission.permission-configured'),'shows selected Full without effective grants')
  assert.equal(state.permission.mode,'default');assert.equal(state.permission.configuredMode,'full')
  assert.deepEqual(permissionOps,[{id:'a',value:'full'}])
  assert.ok(await js('!document.querySelector(".composer.composer-elevated")'))
  assert.match(await js('document.querySelector(".composer-hint").innerText'),/连接项目后生效/)
  await click('#permission');await until(()=>visible('.permission-menu'),'pending configured menu')
  assert.equal(await js('document.querySelector("#permission-full").getAttribute("aria-checked")'),'true','configured Full is selected')
  assert.match(await js('document.querySelector(".permission-menu").innerText'),/未连接项目.*实际使用默认权限/s)
  await dropShot('rootless-full-configured')
  await click('#permission');await until(async()=>!(await visible('.permission-menu')),'permission menu closed')
  Sessions[0].recoveryAvailable=true;state.permission.configAvailable=false;update()
  await until(()=>js('document.querySelector(".composer-hint")?.innerText.includes("恢复期间")'),'recovery default warning')
  await click('#permission');await until(()=>visible('#permission-full'),'recovery menu')
  assert.equal(await js('document.querySelector("#permission-full").disabled'),true,'recovery prevents full override')
  assert.equal(permissionOps.length,1,'blocked recovery selection cannot request permission')
  await dropShot('rootless-full-recovery-default')
  await click('#permission-default');await until(()=>js('!document.querySelector("#permission.permission-configured")'),'reset explicit default')
  assert.deepEqual(permissionOps,[{id:'a',value:'full'},{id:'a',value:'default'}])
  Sessions[0].recoveryAvailable=false;state.permission.configAvailable=false;update()
  await click('#permission');await until(()=>visible('#permission-full'),'unverifiable configuration menu')
  assert.equal(await js('document.querySelector("#permission-full").disabled'),true,'invalid config cannot be elevated')
  await click('#permission');await until(async()=>!(await visible('.permission-menu')),'permission menu reset')
  state.permission.configAvailable=true;update()
  pass('rootless Full can be configured via native menu, without effective workspace grants; recovery stays default')
  await text('请保留原输入')
  const starting=dropCounts()
  const enter=await dragFile('.welcome',{name:'welcome.txt',stage:'start',usePoint:true})
  assert.ok(enter.over,'welcome over handled')
  await until(()=>visible('.conversation-stage.mf-drop-active .mf-drop-overlay'),'whole conversation drag indicator')
  assert.ok(await js('(()=>{const s=document.querySelector(".conversation-stage").getBoundingClientRect(),o=document.querySelector(".mf-drop-overlay"),r=o.getBoundingClientRect();return r.left>=s.left&&r.right<=s.right&&Math.abs((r.left+r.right)-(s.left+s.right))<8&&getComputedStyle(o).pointerEvents==="none"})()'),'centered non-blocking overlay')
  assert.deepEqual(dropCounts(),starting,'no import before actual drop')
  await dropShot('after-welcome-hover')
  const released=await dragFile('.welcome',{stage:'finish',usePoint:true})
  assert.ok(released.drop);await until(()=>docRefs.a.length===1,'welcome doc admitted')
  await waitIdle();assert.equal(fileImportCount(),starting.documents+1);assert.equal(imageImports.length,starting.images);assert.equal(calls.length,0)
  await until(async()=>!(await visible('.composer.mf-dropping')),'drag visual feedback clears')
  assert.equal(await desk(),'请保留原输入')
  await dropShot('after-welcome-drop')
  pass('empty welcome area accepts a document only on release',{enter,released})
  await record('.feed',{name:null,image:1,usePoint:true},{documents:0,images:1},'conversation scroll-region single image')
  await record('textarea',{name:null,image:2},{documents:0,images:2},'textarea multiple images')
  await record('.composer',{name:['first.txt','second.txt'],image:1},{documents:2,images:1},'composer mixed files and image, exactly one intake per object')
  assert.equal(docRefs.a.length,3);assert.equal(refs.a.length,4);assert.equal(calls.length,0)
  assert.equal(await desk(),'请保留原输入')
  assert.ok(await js('document.querySelectorAll(".attachment-notice").length===1&&!document.querySelector(".mf-image-note,.mf-document-note")'),'one shared context notice; no redundant per-type explanation')
  assert.match(await js('document.querySelector(".attachment-route").innerText'),/提取文字.*30,000/)
  await dropShot('after-wide-mixed')
  const plainBefore=dropCounts(),plainInput=await dragFile('textarea',{plain:true}),plainFeed=await dragFile('.feed',{plain:true})
  assert.equal(plainInput.over,false);assert.equal(plainInput.drop,false);assert.equal(plainFeed.over,false);assert.equal(plainFeed.drop,false)
  assert.deepEqual(dropCounts(),plainBefore);assert.equal(await desk(),'请保留原输入')
  pass('native plain text drag is not intercepted; text draft untouched',{plainInput,plainFeed})
  // One intentional fake chat send builds real rendered message history.
  await click('#send');await until(()=>calls.length===1&&docRefs.a.length===0&&refs.a.length===0,'intentional seed send')
  Sessions[0].messages.push({role:'user',text:'合成滚动消息',turnId:'scroll-fixture'},{role:'assistant',text:Array.from({length:30},(_,i)=>'第 '+(i+1)+' 行合成测试文字，不访问真实文件。').join('\n\n'),model:Sessions[0].model,turnId:'scroll-fixture'})
  Sessions[0].messageCount=Sessions[0].messages.length;update()
  await until(()=>js('document.querySelector(".feed").scrollHeight>document.querySelector(".feed").clientHeight+200'),'long thread scroll')
  await js('document.querySelector(".answer:last-child .message-text p:nth-child(15)").scrollIntoView({block:"center"})')
  assert.ok(await js('document.querySelector(".feed").scrollTop>0'))
  await record('.answer:last-child .message-text p:nth-child(15)',{name:'thread.txt',image:1,usePoint:true},{documents:1,images:1},'scrolled nested assistant message accepts mixed attachments')
  await record('.feed',{name:'next.txt',usePoint:true},{documents:1,images:0},'later independent drag')
  await record('.composer',{name:'again.txt'},{documents:1,images:0},'second consecutive drag')
  assert.equal(docRefs.a.length,3);assert.equal(refs.a.length,1);assert.equal(calls.length,1)
  await clearCurrent()

  // Delayed import captures A, then an explicitly targeted fresh drag in B
  // may proceed without inheriting A's files.
  delayImport=true;delayDoc=true
  const priorA=dropCounts(),pair=await dragFile('.feed',{name:'for-A.txt',image:1})
  assert.ok(pair.drop)
  await until(()=>imageImports.length===priorA.images+1&&imageImports.at(-1)?.id==='a','A image import admitted')
  await click('[data-session-select="b"]');await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==="b"'),'B bound target')
  await text('B 的原文本')
  delayImport=false;delayDoc=false
  const priorB=docOps.filter(x=>x.id==='b'&&x.op==='import').length
  const inB=await dragFile('.welcome',{name:'for-B.txt',usePoint:true})
  assert.ok(inB.over&&inB.drop)
  await until(()=>docRefs.b.length===1,'new explicit drag in B')
  assert.equal(docOps.filter(x=>x.id==='b'&&x.op==='import').length,priorB+1)
  await until(()=>refs.a.length===1&&docRefs.a.some(d=>d.name==='for-A.txt'),'captured A mixed import completed')
  assert.deepEqual(docRefs.b.map(x=>x.name),['for-B.txt']);assert.equal(refs.b.length,0)
  assert.equal(await desk(),'B 的原文本')
  await click('[data-session-select="a"]');await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==="a"'),'return to A')
  assert.deepEqual(docRefs.a.map(x=>x.name),['for-A.txt']);assert.equal(refs.a.length,1);assert.equal(imageImports.length,priorA.images+1);assert.equal(fileImportCount(),priorA.documents+2);assert.equal(calls.length,1)
  pass('drop admitted in A never spills into B; explicit B gesture uses B only')
  await clearCurrent()
  // While an admitted drag is still processing, a rapid second gesture cannot
  // duplicate or bypass the same intake lock. It becomes available after settle.
  delayDoc=true
  const pendingStart=dropCounts();await dragFile('.feed',{name:'pending.txt'})
  await until(()=>fileImportCount()===pendingStart.documents+1,'pending import entered')
  await dragFile('.composer',{name:'overlap.txt'})
  await until(()=>docRefs.a.some(d=>d.name==='pending.txt'),'pending settled');await waitIdle();await wait(150)
  assert.deepEqual(docRefs.a.map(d=>d.name),['pending.txt']);assert.equal(fileImportCount(),pendingStart.documents+1)
  delayDoc=false;await record('.composer',{name:'after-pending.txt'},{documents:1,images:0},'new gesture after pending import')
  pass('overlapping drag does not duplicate; subsequent drag still admitted')
  await clearCurrent()

  // Native dialogs and non-chat surfaces remain navigation-blocked but never
  // become attachment destinations, even for direct queued events aimed at
  // the conversation while a modal is active.
  if(!(await visible('.side')))await click('.sidebar-toggle')
  await until(()=>visible('.side'),'wide sidebar visible')
  await blocked('.side','sidebar rejects file drags')
  await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:",",ctrlKey:true,bubbles:true,cancelable:true}))')
  await until(()=>visible('dialog.preferences[open]'),'settings shown')
  await blocked('dialog.preferences','settings dialog rejects file drags')
  await blocked('.feed','background chat blocked during settings')
  await click('#settings-back');await until(async()=>!(await visible('dialog.preferences[open]')),'settings closed')

  state.approval={id:'fixture-approval',sessionId:'a',runId:'approval-turn',kind:'terminal',command:'Echo synthetic',cwd:'synthetic',permissionMode:'default',risk:'Synthetic only'};state.awaiting=true;update()
  await until(()=>visible('.shade [role="dialog"]'),'approval modal')
  await blocked('.shade [role="dialog"]','approval dialog rejects file drags')
  await blocked('.feed','background chat blocked while approval pending')
  state.approval=null;state.awaiting=false;update();await until(async()=>!(await visible('.shade [role="dialog"]')),'approval dismissed')
  await record('.feed',{name:'preview.txt'},{documents:1,images:0},'valid content before view modal')
  await click('.mf-draft-documents [aria-label="查看文件 1"]');await until(()=>visible('dialog[aria-label="文件预览"][open]'),'document preview modal')
  await blocked('dialog[aria-label="文件预览"]','document preview rejects file drags')
  await blocked('.feed','background chat blocked during document preview')
  await click('[aria-label="关闭文件预览"]');await until(async()=>!(await visible('dialog[open]')),'preview closed')
  await record('.feed',{name:null,image:1},{documents:0,images:1},'valid image for preview')
  await click('.mf-thumb');await until(()=>visible('dialog[aria-label="图片预览"][open]'),'image preview modal')
  await blocked('dialog[aria-label="图片预览"]','image preview rejects file drags')
  await blocked('.feed','background blocked during image preview')
  await js('document.querySelector("dialog[open]").dispatchEvent(new Event("cancel",{cancelable:true}))');await until(async()=>!(await visible('dialog[open]')),'image preview closed')
  await clearCurrent()

  await resize(760);await until(()=>visible('.app.narrow.sidebar-collapsed'),'narrow sidebar collapsed')
  await record('.feed',{name:'narrow.txt',image:1,usePoint:true},{documents:1,images:1},'narrow viewport mixed drag')
  await click('.sidebar-toggle');await until(()=>visible('.rail-scrim'),'narrow sidebar overlay')
  await blocked('.rail-scrim','narrow scrim is not a drop target')
  await blocked('.feed','obscured narrow conversation rejects file drag')
  await click('.rail-scrim');await until(()=>visible('.app.narrow.sidebar-collapsed'),'narrow sidebar again closed')
  assert.ok(await js('(()=>{const e=document.querySelector("#send").getBoundingClientRect();return e.right<=innerWidth&&e.bottom<=innerHeight})()'))
  await dropShot('after-narrow-mixed')
  // Preserve safety and pricing information despite visual copy simplification.
  capability={status:'unsupported',source:'gateway'};update()
  await until(()=>js('document.querySelector("#send").disabled'),'unsupported visual model blocks mixed send')
  assert.match(await js('document.querySelector(".attachment-warning").innerText'),/不支持图片/)
  capability={status:'unknown',source:'unknown'};update()
  await until(()=>js('document.querySelector(".attachment-warning")?.innerText.includes("未知")'),'unknown visual limitation preserved')
  await text('/search do-not-send');await until(()=>js('document.querySelector("#send").disabled'),'file search blocked')
  assert.ok(await js('document.querySelector(".composer")?.innerText.includes("搜索")'))
  await text('保留关键警示')
  await click('#team-mode');await until(()=>visible('#team-quick-settings'),'quick team menu');await click('#team-quick-settings');await until(()=>visible('dialog.preferences[open] #auto-enable'),'collaboration options')
  await click('#auto-enable');await click('#settings-back')
  await until(()=>js('document.querySelector(".team-chip")?.innerText.includes("额外计费")'),'visible additional cost warning')
  assert.match(await js('document.querySelector(".attachment-route").innerText'),/仅主模型.*助手仅接收文字/)
  await dropShot('after-key-warnings')
  assert.equal(calls.length,1,'only seed intentionally sent');assert.equal(network,0);assert.equal(navAttempts,0)
  assert.equal(await js('location.protocol'),'file:')
  assert.deepEqual(errors,[])
  pass('key unsupported/unknown/search/fee warnings survive, no navigation or automatic send')
  fs.writeFileSync(path.join(out,'drop-after.json'),JSON.stringify({checks,counts:dropCounts(),intentionalSends:calls.length,network,navAttempts,viewportWidths:[760,1240],devicePixelRatio:await js('devicePixelRatio'),synthetic:true},null,2))
  console.log('CONVERSATION DROP AFTER ACCEPTANCE OK')
}async function teamQuickFixture(){
  const report={checks:[],viewportWidths:[760,1240]}
  const pass=(name)=>{report.checks.push(name);console.log('TEAM QUICK PASS '+name)}
  const chosen=()=>js('Array.from(document.querySelectorAll("#team-quick-off,#team-quick-auto,#team-quick-manual")).find(e=>e.getAttribute("aria-checked")==="true")?.id||""')
  const menu=()=>visible('#team-quick-off')
  async function press(sel){
    await until(()=>js('!!document.querySelector('+JSON.stringify(sel)+')&&!document.querySelector('+JSON.stringify(sel)+').disabled'),'enabled '+sel)
    await js('(()=>{const el=document.querySelector('+JSON.stringify(sel)+');el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0,pointerType:"mouse"}));el.click()})()')
    await wait(35)
  }
  const modeLabel=()=>js('document.querySelector("#team-mode").innerText')
  const option=(sel,v)=>js('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()')
  const fill=(sel,value)=>js('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
  const val=sel=>js('document.querySelector('+JSON.stringify(sel)+')?.value')
  const settings=()=>visible('dialog.preferences[open]')
  const noExternal=()=>{assert.equal(calls.length,0);assert.equal(network,0);assert.deepEqual(actionLog.filter(x=>x.type!=='select'),[],'quick choice and local detailed config issue no action IPC')}
  const showMenu=async()=>{if(!await menu())await press('#team-mode');await until(menu,'quick collaboration menu open');assert.equal(await settings(),false)}
  const closeMenu=async()=>{if(await menu())await press('#team-mode');await until(async()=>!await menu(),'quick collaboration menu closed')}
  const quick=async(id)=>{await showMenu();await press('#team-quick-'+id);await until(async()=>!await menu(),'quick mode selected');assert.equal(await settings(),false,'configured quick choice must not open settings');assert.equal(await visible('#team-config-go'),false,'configured mode must not prompt');noExternal()}
  const detail=async()=>{await showMenu();await press('#team-quick-settings');await until(settings,'explicit details button opens settings');assert.equal(await menu(),false);noExternal()}
  const done=async()=>{await press('#settings-back');await until(async()=>!await settings(),'settings closed')}
  const askConfiguration=async(id)=>{
    await showMenu();const previous=await modeLabel();await press('#team-quick-'+id)
    await until(()=>visible('#team-config-go'),'unconfigured mode asks before navigating')
    assert.equal(await settings(),false,'selecting unconfigured mode does not silently open settings')
    assert.equal(await modeLabel(),previous,'prompt does not change current mode')
    assert.ok(await visible('#team-config-cancel'));noExternal();return previous
  }
  const cancelConfig=async(previous)=>{
    await press('#team-config-cancel');await until(async()=>!await visible('#team-config-go'),'cancel configuration prompt')
    assert.equal(await modeLabel(),previous,'cancel preserves mode');assert.equal(await settings(),false);noExternal()
  }
  const enterConfig=async()=>{
    await press('#team-config-go');await until(settings,'only explicit go enters detailed configuration')
    assert.equal(await visible('#team-config-go'),false);noExternal()
  }
  const finishConfig=async()=>{
    if(await visible('#team-config-apply'))await press('#team-config-apply')
    if(await settings())await done()
    await until(async()=>!await settings(),'explicit configuration completed')
    assert.equal(await visible('#team-config-go'),false);noExternal()
  }
  const scrollFree=()=>js('document.documentElement.scrollWidth<=innerWidth+1')
  async function resize(width){win.setContentSize(width,780);await until(()=>js('innerWidth==='+width),'viewport '+width);await js('window.dispatchEvent(new Event("resize"))');await wait(120);if(width===760){await until(()=>visible('.app.narrow.sidebar-collapsed'),'narrow conversation visible')}}
  await resize(1240)
  await showMenu()
  assert.equal(await chosen(),'team-quick-off')
  assert.equal(await js('document.querySelectorAll("#team-quick-off,#team-quick-auto,#team-quick-manual").length'),3)
  assert.equal(await js('document.querySelector("#team-mode").getAttribute("aria-expanded")'),'true')
  await dropShot('team-quick-default-1240')
  const freshAuto=await askConfiguration('auto')
  await dropShot('team-quick-auto-unconfigured')
  await cancelConfig(freshAuto);assert.equal(freshAuto,'单 Agent')
  await askConfiguration('auto');await enterConfig()
  assert.equal(await js('document.querySelector("#auto-enable").checked'),true)
  assert.equal(await val('#auto-route'),'model')
  // Going to settings is not confirmation. Back out once without applying
  // and verify that the proposed defaults cannot admit a model request.
  await until(()=>visible('#team-config-apply'),'explicit default confirmation for auto')
  await done();await text('仅用于未确认配置的合成草稿')
  await until(()=>js('document.querySelector("#send").disabled'),'unconfirmed default is not dispatchable')
  assert.match(await js('document.querySelector(".team-config-needed").innerText'),/完成子代理配置/)
  await key('textarea',{key:'Enter'});noExternal()
  await text('');await detail()
  await until(()=>visible('#team-config-apply'),'unconfirmed defaults still need explicit confirmation')
  await finishConfig()
  await until(()=>js('document.querySelector("#team-mode").innerText==="自动子代理"'),'confirmed auto mode')
  assert.match(await js('document.querySelector(".team-chip").innerText'),/额外计费/)
  const freshManual=await askConfiguration('manual');assert.equal(freshManual,'自动子代理')
  await dropShot('team-quick-manual-unconfigured')
  await cancelConfig(freshManual)
  await askConfiguration('manual');await enterConfig()
  assert.equal(await js('document.querySelector("#team-enable").checked'),true)
  await until(()=>visible('#team-config-apply'),'fresh manual text is not preauthorized')
  await fill('textarea[aria-label="助手 1 分工"]','合成前端任务')
  await fill('textarea[aria-label="助手 2 分工"]','合成后端任务')
  await finishConfig()
  await until(()=>js('document.querySelector("#team-mode").innerText==="手动子代理"'),'configured manual mode')
  assert.match(await js('document.querySelector(".team-chip").innerText'),/额外计费/)
  pass('fresh auto/manual request confirmation; cancel leaves prior mode and no IPC; explicit go and configure allows selection')
  await quick('off');await until(async()=>!await visible('.team-chip'),'off no team chip')
  assert.equal(await modeLabel(),'单 Agent')
  await quick('auto');assert.equal(await modeLabel(),'自动子代理');await showMenu();assert.equal(await chosen(),'team-quick-auto');await closeMenu()
  await quick('manual');assert.equal(await modeLabel(),'手动子代理');await showMenu();assert.equal(await chosen(),'team-quick-manual');await closeMenu()
  await quick('off');noExternal()
  pass('configured off / auto / manual direct choices; checked state, costs and zero IPC, no settings or repeat confirmation')

  await showMenu()
  await key('#team-mode',{key:'Escape'})
  await until(async()=>!(await menu()),'Esc closes menu')
  await showMenu();await press('textarea');await until(async()=>!(await menu()),'outside click closes menu')
  await showMenu();await press('#model')
  await until(()=>visible('.models .menu'),'model menu opens')
  assert.equal(await menu(),false,'model closes quick menu')
  await press('#team-mode');await until(menu,'quick menu reopens from model')
  assert.equal(await visible('.models .menu'),false,'quick menu closes model menu')
  await press('#permission');await until(()=>visible('.permission-menu'),'permission menu opens')
  assert.equal(await menu(),false,'permission closes quick menu')
  await press('#team-mode');await until(menu,'quick menu reopens from permissions')
  assert.equal(await visible('.permission-menu'),false,'quick menu closes permission menu')
  await closeMenu();noExternal()
  pass('Escape, click outside and adjacent model/permission menus mutually exclusive')

  // Same-turn quick mode changes preserve detailed configuration, except
  // explicit peer opt-ins are cleared by switching away from auto as before.
  await quick('auto');await detail()
  assert.equal(await js('document.querySelector("#auto-enable").checked'),true)
  assert.equal(await val('#auto-route'),'model','no roster defaults to selected model')
  await option('#auto-limit','2');assert.equal(await val('#auto-limit'),'2');await done()
  await quick('manual');await detail()
  assert.equal(await js('document.querySelector("#team-enable").checked'),true)
  await fill('textarea[aria-label="助手 1 分工"]','合成前端任务');await fill('textarea[aria-label="助手 2 分工"]','合成后端任务');await done()
  await quick('off');await quick('auto')
  assert.match(await js('document.querySelector(".team-chip").innerText'),/2 名助手.*额外计费/)
  await detail();assert.equal(await val('#auto-limit'),'2');await done()
  await quick('manual');await detail()
  assert.equal(await val('textarea[aria-label="助手 1 分工"]'),'合成前端任务')
  assert.equal(await val('textarea[aria-label="助手 2 分工"]'),'合成后端任务')
  await fill('textarea[aria-label="助手 1 分工"]','')
  await done();await text('不应该提交的合成草稿')
  await until(()=>js('document.querySelector("#send").disabled'),'missing manual task blocks send')
  assert.match(await js('document.querySelector(".team-chip").innerText'),/配置|分工|任务/)
  await showMenu()
  const quickMissing=await js('document.querySelector("#team-quick-manual").closest("[role=menu]")?.innerText||""')
  assert.match(quickMissing,/子代理设置/,'quick menu retains the explicit configuration entry')
  assert.match(await js('document.querySelector(".team-config-needed").innerText'),/分工|配置/,'actionable missing-config notice outside menu')
  await dropShot('team-quick-missing-config')
  await press('#team-quick-settings');await until(settings,'repair through settings')
  assert.match(await js('document.querySelector(".ar-status").innerText'),/填写.*分工/)
  await fill('textarea[aria-label="助手 1 分工"]','合成前端任务');await done()
  await until(()=>js('!document.querySelector("#send").disabled'),'config repair makes next turn available')
  noExternal();pass('detailed settings opened only from dedicated entry; configuration retained through quick mode toggles; incomplete manual configuration blocks send')

  // An explicitly selected roster can become unavailable; do not silently
  // route it to some other model. The quick entry must preserve invalid state.
  await quick('auto');await detail();await option('#auto-route','roster')
  await until(()=>visible('.ar-status'),'empty roster invalid')
  assert.match(await js('document.querySelector(".ar-status").innerText'),/没有可派的成员/)
  await done();await until(()=>js('document.querySelector("#send").disabled'),'active missing roster still blocks send')
  await quick('off')
  const invalidAuto=await askConfiguration('auto');assert.equal(invalidAuto,'单 Agent')
  await cancelConfig(invalidAuto)
  await askConfiguration('auto');await enterConfig()
  assert.equal(await val('#auto-route'),'roster','invalid roster preserved instead of silent provider substitution')
  await option('#auto-route','model');await finishConfig()
  assert.ok(await js('!document.querySelector("#send").disabled'))
  noExternal();pass('missing auto roster is not silently substituted; valid detailed route can be restored')

  // Clearing an opt-in must also clear the consent to more expensive member
  // peer rounds, even while keeping the selected roster and assistant limit.
  state.agentProfiles=[{id:'fixture-front',name:'合成前端',model:'合成模型',capability:'UI检查',enabled:true},{id:'fixture-back',name:'合成后端',model:'合成模型',capability:'接口检查',enabled:true}];update()
  await detail();await option('#auto-route','roster');await option('#auto-limit','2')
  await until(()=>js('!document.querySelector("#peer-collaboration")?.disabled'),'two eligible synthetic peer members')
  await press('#peer-collaboration');await until(()=>js('document.querySelector("#peer-collaboration")?.checked'),'explicit peer opt-in')
  await done();assert.match(await js('document.querySelector(".team-chip").innerText'),/成员联调.*额外计费/)
  await quick('manual');await quick('auto');await detail()
  assert.equal(await val('#auto-route'),'roster');assert.equal(await val('#auto-limit'),'2')
  assert.equal(await js('document.querySelector("#peer-collaboration").checked'),false,'switching modes cannot carry hidden peer cost opt-in')
  await option('#auto-route','model');await done()
  noExternal();pass('switching away from auto clears the extra peer-billing opt-in while preserving roster and limit')
  await quick('manual');await press('[data-session-select="b"]');await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==="b"'),'B conversation')
  await until(async()=>!await visible('.team-chip'),'B fresh team defaults off');await showMenu();assert.equal(await chosen(),'team-quick-off')
  await press('#team-quick-auto');await until(()=>visible('.team-chip'),'B distinct auto selection from available account roster')
  assert.equal(await visible('#team-config-go'),false,'eligible roster allows direct auto without a prior conversation template')
  assert.match(await js('document.querySelector(".team-chip").innerText'),/额外计费/)
  await detail();assert.equal(await val('#auto-route'),'roster','available account roster selects capability routing');await done()
  await press('[data-session-select="a"]');await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==="a"'),'A conversation')
  await until(async()=>!await visible('.team-chip'),'return session resets next-turn opt-in')
  await showMenu();assert.equal(await chosen(),'team-quick-off');await closeMenu()
  assert.deepEqual(actionLog,[{type:'select',owner:'a'},{type:'select',owner:'b'}])
  pass('navigation resets next-turn team selection; no mode leaks between conversations')

  await quick('auto');await showMenu()
  state.busy='a';state.tasks=[{id:'a',runId:'fixture-running',title:'合成运行中'}];update()
  await until(()=>js('document.querySelector("#team-mode").disabled'),'running turn disables quick control')
  if(await menu()){
    assert.ok(await js('Array.from(document.querySelectorAll("#team-quick-off,#team-quick-auto,#team-quick-manual,#team-quick-settings")).every(e=>e.disabled)'),'open menu cannot switch during a task')
    await js('document.querySelector("#team-quick-off")?.click()')
  }
  await js('document.querySelector("#team-mode").click()')
  state.busy=null;state.tasks=[];update()
  await until(()=>js('!document.querySelector("#team-mode").disabled'),'quick mode enabled when idle')
  await showMenu();assert.equal(await chosen(),'team-quick-auto');await closeMenu()
  noExternal();pass('busy tasks cannot change quick mode even if menu was already open; selection retained')

  for(const width of [760,1240]){
    await resize(width);await showMenu()
    assert.ok(await js('(()=>{const m=document.querySelector("#team-quick-off").closest("[role=menu]"),r=m.getBoundingClientRect(),b=document.querySelector("#send").getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1})()'),'quick menu fits viewport '+width)
    assert.ok(await scrollFree(),'no horizontal overflow '+width)
    assert.ok(await js('devicePixelRatio>=1.45'))
    await dropShot('team-quick-'+width+'-dpi150');await closeMenu()
  }
  assert.deepEqual(errors,[]);noExternal()
  pass('760/1240 DIP at 150% DPI: menu visible and send reachable without overflow')
  fs.writeFileSync(path.join(out,'team-quick.json'),JSON.stringify({...report,ipc:actionLog,modelsSent:calls.length,network,devicePixelRatio:await js('devicePixelRatio')},null,2))
  console.log('TEAM QUICK COMPOSER ACCEPTANCE OK')
};(async()=>{
  // Synthetic preload exposes only these fixture-bound channels: no Node, no clipboard,
  // no arbitrary URL/file lookup, no access to a signed-in application.
  const fixturePreload=path.join(out,'ui-preload.cjs')
  fs.writeFileSync(fixturePreload,`const {contextBridge,ipcRenderer}=require('electron')
  contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)},images:Object.fromEntries(['import','preview','draft','reuse'].map(k=>[k,(...args)=>ipcRenderer.invoke('image-ui-fixture',k,...args)])),documents:Object.fromEntries(['import','preview','draft','reuse'].map(k=>[k,(...args)=>ipcRenderer.invoke('document-ui-fixture',k,...args)]))})`,{flag:'wx'})
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
  win=new BrowserWindow({show:false,width:940,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:fixturePreload}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>visible('textarea'),'composer')
  if(dropMode==='before'){await baselineConversationDrop();app.quit();return}
  if(dropMode==='after'){await conversationDropAfter();app.quit();return}
  if(dropMode==='team-quick'){await teamQuickFixture();app.quit();return}
  // Unsupported formats may be local references. Empty PNG bytes and
  // overlong document names still fail preflight before any broker call.
  await paste({plainOnly:true});await text('保留这个草稿');await paste({bad:true})
  await until(()=>visible('[aria-label="关闭图片提示"]'),'bad file local feedback')
  assert.equal(await desk(),'保留这个草稿');assert.equal(await js('document.querySelector("#send").disabled'),true)
  await click('[aria-label="关闭图片提示"]')
  // An import pending in A is never applied to B. Both navigation and the B input remain usable.
  delayImport=true;await paste();await click('[data-session-select="b"]');await text('独立草稿')
  await until(()=>refs.a.length===1,'A import resolves after navigation');assert.equal(refs.b.length,0)
  assert.equal(await desk(),'独立草稿');assert.equal(await visible(first),false)
  await click('[data-session-select="a"]');await until(()=>visible(first),'A image restored');assert.equal(await desk(),'保留这个草稿')
  delayImport=false;await paste();await until(()=>refs.a.length===2,'second image')
  assert.equal(await js('document.querySelector("#send").disabled'),false)
  assert.match(await js('document.querySelector(".attachment-warning").innerText'),/视觉能力未知/)
  assert.ok(await js('!document.querySelector(".attachment-notice button")'))
  capability={status:'unsupported',source:'gateway'};update()
  await until(()=>js('document.querySelector("#send").disabled'),'explicitly unsupported model is blocked')
  capability={status:'unknown',source:'unknown'};update()
  await until(async()=>!(await js('document.querySelector("#send").disabled')),'unknown visual model may send only on user action')
  const before=refs.a.map(x=>x.id);await key(first,{altKey:true,key:'ArrowRight'})
  await until(()=>refs.a[0].id===before[1],'keyboard reorder');await until(()=>visible('.mf-local-image.ready canvas'),'real thumbnail decode')
  await text('/search example');await key('textarea',{key:'Enter'});assert.equal(calls.length,0)
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await text('对照颜色');await key('textarea',{key:'Enter',isComposing:true});await key('textarea',{key:'Enter',shiftKey:true});assert.equal(calls.length,0)
  for(const size of [760,940,1240]){
    win.setContentSize(size,780);await until(()=>js('innerWidth==='+size),'viewport resize '+size)
    if(size===760){
      // Native hidden test windows coalesce resize notifications until a paint.
      await js('window.dispatchEvent(new Event("resize"))');await until(()=>visible('.app.narrow'),'React narrow viewport')
      if(await visible('.rail-scrim'))await click('.rail-scrim')
      await until(()=>visible('.app.narrow.sidebar-collapsed'),'close narrow sidebar')
      await until(()=>js('(()=>{const e=document.querySelector("button.mf-thumb"),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()'),'thumbnail hit target not obscured')
    }
    await wait(160)
    assert.ok(await js('document.body.scrollWidth<=innerWidth+1'),'width '+size)
    assert.ok(await js('(()=>{const e=document.querySelector("#send").getBoundingClientRect(),p=document.querySelector(".composer").getBoundingClientRect();return e.right<=p.right+1&&e.left>=p.left-1&&e.bottom<=innerHeight+1})()'),'submit accessible '+size)
    if(size===760||size===1240)await shot('composer-'+size+'-dpi150')
  }
  assert.ok(await js('devicePixelRatio>=1.45'))
  await click(first);await until(()=>visible('dialog[open] .mf-local-image.ready'),'full image');await js('document.querySelector("dialog").dispatchEvent(new Event("cancel",{cancelable:true}))')
  await until(async()=>!(await visible('dialog[open]')),'preview dismissed')
  // Send first draft, edit it while action result is delayed, then submit again quickly:
  // local guard must not issue a second request or erase the newer draft.
  delaySend=true;await click('#send');await text('未发送的新草稿');await key('textarea',{key:'Enter'});await until(()=>refs.a.length===0,'delayed admission');assert.equal(calls.length,1)
  assert.deepEqual(calls[0],{type:'send',text:'对照颜色',count:2});assert.equal(await desk(),'未发送的新草稿')
  await until(()=>visible('.history-images'), 'history row');assert.equal(await visible('.mf-history-grid canvas'),false)
  failedIds.add(before[0]);await click('.history-images > summary');await until(()=>visible('.mf-history-grid .mf-missing'),'missing historical image local placeholder')
  assert.match(await js('document.querySelector(".user").innerText'),/对照颜色/)
  await click('[aria-label="再次引用图 1"]');await until(()=>refs.a.length===1,'explicit reattach');assert.equal(calls.length,1)
  await key(first,{key:'Delete'});await until(()=>refs.a.length===0,'keyboard remove')
  await shot('history-and-new-draft')
  const failedTurn=Sessions[0].messages.at(-1);failedTurn.runState='failed';failedTurn.error='合成网关拒绝';update()
  await until(()=>visible('.mf-restore-text'),'failed image turn recovery')
  assert.equal(await js('document.querySelector(".mf-restore-text").disabled'),true)
  await click('.mf-restore-text');assert.equal(await desk(),'未发送的新草稿')
  // Simulate a fresh renderer with only persisted failed history, no transient text map.
  await win.reload();await until(()=>visible('.mf-restore-text'),'restored historical retry after reload')
  assert.equal(await js('document.querySelector(".mf-restore-text").disabled'),false)
  await click('.mf-restore-text');assert.equal(await desk(),'对照颜色');assert.equal(calls.length,1);assert.equal(refs.a.length,0)
  // P68.2 renderer: one mixed drop routes local bytes to separate bounded brokers.
  // The previous image-only regression has already used the same production UI.
  const firstDoc='.mf-draft-documents .mf-doc-preview',docPicker='#document-picker'
  const malicious='<img src="https://not-authorized.invalid/private"><a href="https://not-authorized.invalid/">LINK</a><script>throw 9</script>'
  const docTransfer=async({names=['sample.txt'],target='textarea',kind='paste',image=false,body=malicious}={})=>{
    await js('(async()=>{const dt=new DataTransfer();dt.setData("text/plain","private-path-must-not-overwrite");dt.setData("text/html","<img src=https://not-authorized.invalid>");for (const name of '+JSON.stringify(names)+')dt.items.add(new File(['+JSON.stringify(body)+'], name,{type:"application/octet-stream"}));'+(image?'const canvas=document.createElement("canvas");canvas.width=64;canvas.height=36;const g=canvas.getContext("2d");g.fillStyle="#347d79";g.fillRect(0,0,64,36);const b=await new Promise(r=>canvas.toBlob(r));dt.items.add(new File([b],"mixed.png",{type:"image/png"}));':'')+'const t=document.querySelector('+JSON.stringify(target)+');'+(kind==='picker'?'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"files").set.call(t,dt.files);t.dispatchEvent(new Event("change",{bubbles:true}));':'const e=new Event('+JSON.stringify(kind)+',{bubbles:true,cancelable:true});Object.defineProperty(e,'+JSON.stringify(kind==='paste'?'clipboardData':'dataTransfer')+',{value:dt});if(t.dispatchEvent(e))throw Error("not handled");')+'})()')
  }
  delaySend=false
  await text('已有草稿，不含私密文件路径')
  // Reject a whole invalid selection before importing partial valid items.
  await docTransfer({names:['one.txt','x'.repeat(161)+'.txt'],image:true})
  await until(()=>visible('[aria-label="关闭文件提示"]'),'invalid mixed input feedback')
  assert.equal(refs.a.length,0);assert.equal(docRefs.a.length,0);assert.match(await desk(),/已有草稿/)
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await click('[aria-label="关闭文件提示"]')
  // File picker imports bytes to the captured original session.
  delayDoc=true;await docTransfer({names:['迟到.txt'],kind:'picker',target:docPicker})
  await click('[data-session-select="b"]');await text('B 的独立文本')
  await until(()=>docRefs.a.length===1,'A document import after session switch')
  assert.equal(docRefs.b.length,0);assert.equal(await visible(firstDoc),false)
  assert.equal(await desk(),'B 的独立文本');await click('[data-session-select="a"]')
  await until(()=>visible(firstDoc),'A document restored');assert.match(await desk(),/已有草稿/)
  delayDoc=false;await click('.mf-draft-documents [aria-label="移除文件 1"]')
  await until(()=>docRefs.a.length===0,'document removal')
  await docTransfer({names:['扫描.pdf','表格.xlsx'],kind:'drop',target:'.composer',image:true})
  await until(()=>docRefs.a.length===2&&refs.a.length===1,'mixed file/image drop')
  assert.equal(await desk(),'已有草稿，不含私密文件路径')
  assert.equal(docOps.filter(x=>x.op==='preview').length,0,'cards never decrypt document automatically')
  await click(firstDoc);await until(()=>visible('dialog[aria-label="文件预览"] .mf-doc-warnings'),'empty PDF / no OCR warning')
  assert.match(await js('document.querySelector(".mf-doc-sections").innerText'),/未执行 OCR/)
  await key('dialog[aria-label="文件预览"]',{key:'Escape'})
  await js('document.querySelector("dialog").dispatchEvent(new Event("cancel",{cancelable:true}))')
  await until(async()=>!(await visible('dialog[open]')),'close PDF preview')
  await click('.mf-draft-documents [aria-label="查看文件 2"]')
  await until(()=>visible('dialog .mf-doc-sections pre'),'XLSX preview')
  assert.equal(await js('document.querySelector(".mf-doc-sections pre").textContent'),malicious)
  assert.ok(await js('!document.querySelector(".mf-doc-sections a,.mf-doc-sections img,.mf-doc-sections script")'))
  assert.match(await js('document.querySelector(".mf-doc-safety").innerText'),/30,000/)
  // A hidden window may hold the previous frame for one capture after dialog layout.
  await until(()=>js('(()=>{const d=document.querySelector("dialog[open]"),r=d.getBoundingClientRect();return d.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()'),'preview hit target visible')
  await win.webContents.capturePage();await wait(250)
  await shot('document-preview-safe-text');await click('[aria-label="关闭文件预览"]')
  await text('/search local-file');await key('textarea',{key:'Enter'});assert.equal(calls.length,1)
  assert.equal(await js('document.querySelector("#send").disabled'),true)
  await text('');capability={status:'unsupported',source:'gateway'};update()
  await until(()=>js('document.querySelector("#send").disabled'),'mixed attachment with known unsupported visual')
  capability={status:'unknown',source:'unknown'};update()
  await until(async()=>!(await js('document.querySelector("#send").disabled')),'mixed attachments with no text can send')
  for(const size of [760,940,1240]){
    win.setContentSize(size,780);await until(()=>js('innerWidth==='+size),'mixed viewport '+size)
    if(size===760){await js('window.dispatchEvent(new Event("resize"))');if(await visible('.rail-scrim'))await click('.rail-scrim')}
    await wait(160)
    assert.ok(await js('document.body.scrollWidth<=innerWidth+1'),'mixed width '+size)
    assert.ok(await js('(()=>{const e=document.querySelector("#send").getBoundingClientRect(),p=document.querySelector(".composer").getBoundingClientRect();return e.right<=p.right+1&&e.left>=p.left-1&&e.bottom<=innerHeight+1})()'),'mixed submit accessible '+size)
    if(size===760||size===1240)await shot('mixed-composer-'+size+'-dpi150')
  }
  const expectedDocs=docRefs.a.map(r=>r.id);await click('#send')
  await until(()=>docRefs.a.length===0&&refs.a.length===0,'mixed send accepted')
  assert.equal(calls.length,2);assert.equal(calls[1].count,1);assert.deepEqual(calls[1].documents,expectedDocs);assert.equal(calls[1].text,'')
  await until(()=>visible('details.history-documents'),'mixed historical attachment group')
  await click('details.history-documents summary');missingDocs.add(expectedDocs[0])
  await click('details.history-documents [aria-label="查看文件 1"]')
  await until(()=>js('document.querySelector(".mf-doc-sections")?.innerText.includes("本地文件不可用")'),'missing document retains history')
  await click('[aria-label="关闭文件预览"]')
  await click('details.history-documents [aria-label="再次引用文件 2"]')
  await until(()=>docRefs.a.length===1,'history document explicit reattach');assert.equal(calls.length,2)
  capability={status:'unsupported',source:'gateway'};update()
  await until(async()=>!(await js('document.querySelector("#send").disabled')),'file-only remains available for text model')
  await key('textarea',{key:'Enter',isComposing:true});await key('textarea',{key:'Enter',shiftKey:true});assert.equal(calls.length,2)
  await click('#send');await until(()=>docRefs.a.length===0,'file-only send')
  assert.equal(calls.length,3);assert.equal(calls[2].count,0);assert.equal(calls[2].text,'');assert.deepEqual(calls[2].documents,[expectedDocs[1]])
  assert.equal(network,0);assert.deepEqual(errors,[])
  console.log('P682 UI RENDERER OK: mixed file preflight, picker across sessions, plain text / hostile literal preview + missing scan OCR warning, mixed drop, narrow and wide layout, search blocked, file-only send including unsupported visual model, explicit history reference, zero network requests.')
  console.log('P681 UI RENDERER OK: isolated paste plain/files/error, cross-session delayed import, unknown visual capability explicitly sent, unsupported blocked, native image draw + dialog, keyboard move/remove, IME/shift enter, search blocked, 760/940/1240 at 150%, duplicate send lock, newer draft preservation, lazy missing history, reattach without send, failed turn text restore after reload without overwriting newer drafts; zero requests.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
