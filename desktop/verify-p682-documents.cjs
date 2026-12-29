// Real Electron UI + actual OpenCode SDK with *only* synthetic inputs and an
// isolated encrypted profile. Every model/gateway request is a test fixture.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto')
const {shell,dialog}=require('electron')
const sha=b=>createHash('sha256').update(b).digest('hex')
module.exports=async({win,db,store,action,update,state,app})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.match(path.resolve(store),/^D:\\/i,'all development data must reside on the test drive')
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p682','p682-reopen'].includes(phase))
  const key='offline-fixture-key',account='mba_'+('71'.repeat(26))
  const model='fixture-doc-p682-main',other='fixture-doc-p682-helper',rejected='fixture-doc-p682-reject',textOnly='fixture-doc-p682-textonly'
  const issued={access_token:account,refresh_token:'72'.repeat(26),expires_in:1800,user_id:71,username:'fixture-71'}
  const root=path.join(path.dirname(store),path.basename(store)+'-workspace'),rootB=root+'-second'
  let choose=root
  const titles=[],external=[]
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
  shell.openExternal=async u=>{external.push(u);assert.equal(u,'https://manbo.cloud/api/agent/authorize')}
  dialog.showOpenDialog=async(_win,opts)=>{assert.ok(opts.properties.includes('openDirectory'));return {filePaths:[choose]}}
  global.fetch=async(url,opt)=>{
    const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(opt.redirect,'error')
    const auth=opt.headers.Authorization
    if(u.pathname==='/v1/models'){
      assert.ok(auth==='Bearer '+key||auth==='Bearer '+account)
      return Response.json({success:true,data:[{id:model},{id:other,input_modalities:['text','image']},{id:rejected,input_modalities:['text','image']},{id:textOnly,input_modalities:['text']}]})
    }
    if(u.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(u.pathname==='/api/agent/exchange')return Response.json(issued)
    if(u.pathname==='/api/agent/revoke')return Response.json({revoked:true})
    if(u.pathname==='/v1/chat/completions'){
      const body=JSON.parse(opt.body),serialized=JSON.stringify(body)
      assert.equal(body.stream,false,'only title calls main fetch')
      assert.ok(!/data:image\/|image_url|P682_(?:MD|CODE|JSON|CSV|TXT)_PRIVATE|P682_DOCX_|P682_PDF_|P682_SHEET_|P682_SLIDE_|P682_BUDGET_START|JVBERi0x|UEsDBB[A-Za-z0-9+/]{30}/.test(serialized),'title receives no original attachment')
      titles.push('title');return Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"Synthetic document work"}'}}]})
    }
    throw Error('Unexpected offline main endpoint')
  }
  win.webContents.setBackgroundThrottling(false)
  const js=async code=>{try{return await win.webContents.executeJavaScript(code)}catch(e){throw Error('renderer action failed: '+(code.length>220?'(fixture content omitted)':code.slice(0,160)),{cause:e})}},wait=ms=>new Promise(r=>setTimeout(r,ms))
  const session=()=>db.sessions.find(s=>s.id===db.active),answer=()=>session()?.messages?.at(-1)
  const dd=()=>state().documentDraft||[],di=()=>dd().map(x=>x.id),ii=()=>(state().imageDraft||[]).map(x=>x.id)
  const report={phase,checks:[],network:'intercepted-only',titleCalls:0}
  const pass=s=>{report.checks.push(s);console.log('P682 PASS '+s)}
  const write=()=>fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
  async function until(check,label,limit=75000){
    const end=Date.now()+limit
    while(Date.now()<end){if(await check())return;await wait(80)}
    throw Error('P682 timeout: '+label+'; state='+answer()?.runState+'; pending='+!!state().approval+'; notice='+String(answer()?.error||'').slice(0,120))
  }
  async function ui(selector){await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+') && !document.querySelector('+JSON.stringify(selector)+').disabled'),'click '+selector);await js('document.querySelector('+JSON.stringify(selector)+').click()')}
  const actionUI=async(type,v)=>{await action(type,v);update()}
  function ok(r){assert.ok(!r?.error,r?.error||'attachment action failed');return r}
  async function call(group,name,...args){return js('window.manbo['+JSON.stringify(group)+']['+JSON.stringify(name)+']('+args.map(a=>JSON.stringify(a)).join(',')+')')}
  const dc=(name,...args)=>call('documents',name,...args),ic=(name,...args)=>call('images',name,...args)
  async function importDoc(f,s=db.active){return js('window.manbo.documents.import('+JSON.stringify(s)+',{name:'+JSON.stringify(f.name)+',bytes:Uint8Array.from(atob('+JSON.stringify(f.bytes.toString('base64'))+'),c=>c.charCodeAt(0))})')}
  async function drops(kind,files,target=".composer"){
    if(kind==='drop')await until(()=>js('!!document.querySelector('+JSON.stringify(target)+')&&document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(db.active)),'active conversation drop surface')
    const rows=files.map(f=>({name:f.name,mime:f.mime||'',data:f.bytes.toString('base64')}))
    const code='(()=>{const dt=new DataTransfer();for(const row of '+JSON.stringify(rows)+'){dt.items.add(new File([Uint8Array.from(atob(row.data),c=>c.charCodeAt(0))],row.name,{type:row.mime}))};const inp=document.querySelector("#document-picker"),cmp=document.querySelector('+JSON.stringify(target)+'),txt=document.querySelector("textarea");'+
      (kind==='picker'?'inp.files=dt.files;inp.dispatchEvent(new Event("change",{bubbles:true}));':kind==='paste'?'const ev=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(ev,"clipboardData",{value:dt});txt.dispatchEvent(ev);':'cmp.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));')+'})()'
    await js(code)
  }
  async function textValue(text){await until(()=>js('!!document.querySelector("textarea")'),'composer');await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()')}
  async function submit(text){const n=session().messages.length;await textValue(text);await ui('#send');await until(()=>session().messages.length>n,'admit sender')}
  const marker=/P682_(?:MD|CODE|JSON|CSV|TXT)_PRIVATE|P682_DOCX_PARAGRAPH|P682_DOCX_TABLE|P682_PDF_TEXT_PAGE|P682_SHEET_(?:SHARED|INLINE|SECOND)|P682_SLIDE_(?:FIRST|SECOND)|P682_BUDGET_START|P682_BUDGET_END/
  function privacy(){
    const st=JSON.stringify(state()),native=JSON.stringify(session()?.native||{})
    assert.ok(!marker.test(st)&&!st.includes('data:image/')&&!st.includes(account)&&!st.includes(key),'renderer state has metadata only')
    assert.ok(!marker.test(native)&&!native.includes('image_url')&&!native.includes('data:image/'),'native snapshots omit raw attachment content')
    const encrypted=fs.readFileSync(path.join(store,'sessions.dat'))
    assert.ok(!encrypted.includes(Buffer.from(key))&&!marker.test(encrypted.toString('utf8')),'session state encrypted')
    const vault=path.join(store,'user-documents')
    if(fs.existsSync(vault)){
      for(const d of fs.readdirSync(vault,{withFileTypes:true})){
        assert.ok(d.isDirectory()&&/^[a-f0-9]{64}$/.test(d.name),'only scoped directories in document vault')
        for(const f of fs.readdirSync(path.join(vault,d.name),{withFileTypes:true})){
          assert.ok(f.isFile()&&/^[a-f0-9]{64}\.bin$/.test(f.name),'no raw/plaintext or temporary persisted document')
          const bytes=fs.readFileSync(path.join(vault,d.name,f.name))
          assert.ok(!marker.test(bytes.toString('utf8'))&&!bytes.subarray(0,4).equals(Buffer.from('%PDF'))&&!bytes.subarray(0,4).equals(Buffer.from([80,75,3,4])),'vault only encrypted extracts')
        }
      }
    }
  }
  async function settled(result){await until(()=>!state().busy&&!state().tasks?.length,'end task');assert.equal(answer()?.runState,'succeeded',answer()?.error||'turn did not succeed');assert.equal(answer()?.text,result);assert.ok(session().native?.data?.messages?.length);privacy()}
  const snap=async name=>{await js('new Promise(r=>{setTimeout(r,500);requestAnimationFrame(()=>requestAnimationFrame(r))})');win.webContents.invalidate();await wait(300);await win.webContents.capturePage();await wait(250);const image=await win.webContents.capturePage();assert.ok(!image.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG())}
  async function bytesFor(id){const v=ok(await ic('preview',db.active,id,true));return Buffer.from(Object.values(v.bytes))}
  async function preview(id,expected){const v=ok(await dc('preview',db.active,id));const content=JSON.stringify(v);assert.match(content,expected);assert.ok(!/data:application\/|JVBERi0x|UEsDBB[A-Za-z0-9+/]{30}/.test(content),'only structured preview');return v}
  async function clear(){await ok(await dc('draft',db.active,[]));await ok(await ic('draft',db.active,[]));await until(()=>!di().length&&!ii().length,'draft empty')}
  if(phase==='p682-reopen'){
    const rec=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    assert.equal(db.active,rec.id);assert.deepEqual(di(),rec.docs);assert.deepEqual(ii(),rec.images)
    const hist=session().messages.find(m=>m.role==='user'&&m.turnId===rec.turn)
    assert.deepEqual(hist?.documents?.map(i=>i.id),rec.historyDoc);assert.deepEqual(hist?.attachments?.map(i=>i.id),rec.historyImage)
    await preview(rec.historyDoc[0],/P682_MD_PRIVATE/);assert.equal(sha(await bytesFor(rec.historyImage[0])),rec.imageHash)
    privacy();await clear();await submit('P682_REOPEN no old document or image');await settled('P682_TEXT_ONLY_OK')
    pass('cold restart restored encrypted history and both draft types; text-only followup has no original attachments')
    write();console.log('P682 REOPEN ACCEPTANCE OK');app.quit();return
  }

  assert.equal(db.key,'')
  fs.mkdirSync(root,{recursive:true});fs.mkdirSync(rootB,{recursive:true});fs.writeFileSync(path.join(root,'view.txt'),'P682_SOURCE_BLUE\n')
  const {syntheticDocuments}=await import(require('node:url').pathToFileURL(path.join(path.dirname(__dirname),'scripts/p682-fixture-documents.mjs')).href)
  const {syntheticPair}=await import(require('node:url').pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
  const files=syntheticDocuments(),[md,code,json,csv,pdf,docx,xlsx,pptx,ext,macro,large,note]=files
  const picture={name:'reference.png',mime:'image/png',bytes:syntheticPair()[0]}
  await actionUI('login',key);await actionUI('folder');await actionUI('model',model)
  await actionUI('renameProject',{id:session().projectId,name:'合成验收项目'})
  await actionUI('autoSessionTitles',true)
  const a=db.active,project=session().projectId
  await until(()=>js('!!document.querySelector("#document-picker")'),'document picker')
  await drops('picker',[md,code]);await until(()=>di().length===2,'text picker')
  await drops('paste',[json]);await until(()=>di().length===3,'JSON pasted')
  await drops('drop',[csv,note],'.welcome');await until(()=>di().length===5,'two docs dropped into welcome')
  assert.deepEqual(dd().map(r=>r.name),[md,code,json,csv,note].map(f=>f.name))
  await ui('[aria-label="查看文件 1"]')
  await until(()=>js('!!document.querySelector(\'dialog[aria-label="文件预览"]\')&&document.querySelector(\'dialog[aria-label="文件预览"]\').innerText.includes("P682_MD_PRIVATE")'),'actual document preview renders text')
  await snap('document-preview');await ui('[aria-label="关闭文件预览"]')
  await actionUI('model',textOnly);assert.equal(state().imageCapability.status,'unsupported')
  await submit('P682_TEXT_FORMATS');await settled('P682_TEXT_FORMATS_OK')
  assert.equal(di().length,0)
  pass('MD, code, JSON, CSV, plain text; picker/paste/drop, local preview and real text-only model requests')
  await actionUI('model',model)

  await drops('picker',[docx,pdf,xlsx,pptx]);await until(()=>di().length===4,'Office/PDF imported')
  assert.deepEqual(dd().map(x=>x.kind),['docx','pdf','xlsx','pptx'])
  assert.deepEqual(dd().map(x=>x.name),[docx.name,pdf.name,xlsx.name,pptx.name])
  await preview(di()[0],/P682_DOCX_TABLE/);const scan=await preview(di()[1],/P682_PDF_TEXT_PAGE/)
  const scanText=JSON.stringify(scan);assert.match(scanText,/第\s*1\s*页|Page\s*1/i);assert.match(scanText,/第\s*2\s*页|Page\s*2/i);assert.match(scanText,/OCR|扫描|无可提取文本/)
  const sheet=await preview(di()[2],/P682_SHEET_SECOND/);assert.match(JSON.stringify(sheet),/1\+2/)
  await preview(di()[3],/P682_SLIDE_SECOND/)
  await textValue('文档摘要')
  await snap('documents-office')
  // Ensure four document cards remain usable in a small window.
  win.setSize(800,720);await wait(200);await snap('documents-narrow')
  report.narrow=await js('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,overflow:document.documentElement.scrollWidth>innerWidth,sendVisible:document.querySelector("#send").getBoundingClientRect().right<=innerWidth})')
  assert.ok(!report.narrow.overflow&&report.narrow.sendVisible);win.setSize(1240,820)
  await submit('P682_BINARY_FORMATS');await settled('P682_BINARY_FORMATS_OK')
  pass('DOCX paragraph/table, two-sheet XLSX formula cached value, PPTX slides, real PDF page-text and scanned page warning with original text ordered on actual model wire')

  // Never open a document via a shell or fetch relationship targets. Macro ZIP
  // has a fake inert marker (no executable bytecode); must be refused.
  const extRes=await importDoc(ext)
  if(!extRes?.error){await until(()=>di().length===1,'safe external relationship import');const view=ok(await dc('preview',a,di()[0]));assert.ok(!JSON.stringify(view).includes('P682_EXTERNAL_UNSAFE'),'relationship target not extracted');await clear()}
  const macroRes=await importDoc(macro);assert.ok(macroRes?.error,'disguised macro project must be rejected')
  const invalid=await importDoc({name:'bad.pdf',bytes:Buffer.from('not a pdf')});assert.ok(invalid?.error)
  assert.equal(di().length,0)
  assert.ok((await js('window.manbo.documents.import('+JSON.stringify(a)+',{name:"too-big.md",bytes:new Uint8Array(16*1024*1024+1)})')).error,'raw item cap before parsing')
  assert.ok((await importDoc({name:'../outside.txt',bytes:Buffer.from('fixture')})).error,'only filename, never traversal')
  await drops('picker',[md,code,json,csv,note,docx]);await until(()=>di().length===6,'exact six documents')
  await until(()=>js('!document.querySelector(\'[aria-label="添加文件"]\').disabled'),'six-document import finished');for(let i=6;i<20;i++)ok(await importDoc({name:'count-'+i+'.txt',bytes:Buffer.from('count fixture')}));await until(()=>di().length===20,'twenty documents');const over=await importDoc(pdf);assert.match(over?.error||'',/20 个附件/,'twenty-first attachment refused');assert.equal(di().length,20)
  await clear()
  await drops('picker',[large]);await until(()=>di().length===1,'bounded long input')
  await preview(di()[0],/P682_BUDGET_START/);await submit('P682_BUDGET');await settled('P682_BUDGET_OK')
  pass('malformed and disguised-macro files refused, external targets not consumed, twenty-attachment limit and exact bounded text extraction with truncation warning')

  await drops('drop',[md,picture],'.feed');await until(()=>di().length===1&&ii().length===1,'mixed drag into conversation feed')
  const histDoc=di(),histImage=ii(),imageHash=sha(await bytesFor(histImage[0]))
  await textValue('混合附件任务')
  await until(()=>js('!!document.querySelector(".mf-draft-documents .mf-doc-card")&&!!document.querySelector(".mf-draft-images .mf-local-image.ready canvas")&&document.querySelector("textarea")?.value==="混合附件任务"'),'mixed composer DOM ready')
  await snap('mixed-composer')
  // Known text-only model refuses mixed attachments without dropping either.
  await actionUI('model',textOnly)
  await assert.rejects(action('send',{text:'P682_BLOCK',documentIds:histDoc,attachmentIds:histImage}))
  assert.deepEqual(di(),histDoc);assert.deepEqual(ii(),histImage)
  await actionUI('model',model);assert.equal(state().imageCapability.status,'unknown')
  await js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true,cancelable:true}))')
  assert.deepEqual(di(),histDoc);assert.deepEqual(ii(),histImage)
  await submit('P682_EDIT update the synthetic file. IMG:'+imageHash)
  await until(()=>!!state().approval,'edit approval')
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P682_SOURCE_BLUE\n')
  const turn=answer().turnId
  await textValue('审批期间的新草稿')
  await drops('paste',[note,picture]);await until(()=>di().length===1&&ii().length===1,'draft after task admission')
  const pending=di(),pendingImage=ii()
  await actionUI('projectNew',project);const same=db.active;assert.notEqual(same,a)
  assert.equal(di().length,0);assert.ok((await dc('preview',same,histDoc[0])).error,'same-project cross-session preview denied')
  assert.ok((await dc('reuse',same,turn,histDoc[0])).error,'same-project cross-session reuse denied')
  choose=rootB;await actionUI('folder');const b=db.active
  assert.notEqual(session().projectId,project)
  assert.ok((await dc('preview',b,histDoc[0])).error,'cross-project document preview denied')
  await drops('drop',[note],'.welcome');await until(()=>di().length===1,'other project welcome attachment');const bDraft=di()
  await actionUI('select',a);await until(()=>!!state().approval,'approval remains pending')
  await ui('#allow');await settled('P682_EDIT_OK')
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P682_EDITED_GOLD\n')
  assert.equal(answer().tools.filter(t=>t.name==='read_file'&&t.phase==='completed').length,1)
  assert.equal(answer().tools.filter(t=>t.name==='edit_file'&&t.phase==='completed').length,1)
  const hist=session().messages.find(m=>m.role==='user'&&m.turnId===turn)
  assert.deepEqual(hist.documents.map(x=>x.id),histDoc);assert.deepEqual(hist.attachments.map(x=>x.id),histImage)
  assert.deepEqual(di(),pending);assert.deepEqual(ii(),pendingImage)
  await until(()=>js('document.querySelector("textarea")?.value==="审批期间的新草稿"'),'new text preserved')
  await clear();await submit('P682_TEXTNEXT these are not new attachments');await settled('P682_TEXT_ONLY_OK')
  pass('whole conversation feed drop; actual SDK carries mixed doc+image on every read/edit continuation; write awaited explicit approval; unrelated session/project/drafts isolated; no prior original attachment in followup')
  await actionUI('select',b);assert.deepEqual(di(),bDraft);await actionUI('model',model);await textValue('');await ui('#send');await until(()=>session().messages.length>0,'document-only turn');await settled('P682_DOCUMENT_ONLY_OK')
  await actionUI('select',a)

  // Explicit history reuse through visible document UI, then image via public
  // bridge. Do not silently replay original content from any earlier turn.
  await until(()=>js('document.body.innerText.includes("P682_TEXTNEXT")&&document.querySelectorAll("details.history-documents").length>0'),'A history documents restored')
  const toggleLastHistory=()=>js('Array.from(document.querySelectorAll("details.history-documents")).at(-1).querySelector("summary").click()')
  await toggleLastHistory()
  await until(()=>js('!!Array.from(document.querySelectorAll("details.history-documents")).at(-1)?.querySelector(".mf-doc-preview")'),'history card expanded')
  const vaultDir=path.resolve(store,'user-documents')
  assert.equal(fs.realpathSync.native(vaultDir),vaultDir)
  const matches=fs.readdirSync(vaultDir,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^[a-f0-9]{64}$/.test(d.name)).map(d=>path.join(vaultDir,d.name,histDoc[0]+'.bin')).filter(f=>fs.existsSync(f))
  assert.equal(matches.length,1);const saved=matches[0],held=saved+'.fixture-hold'
  assert.ok(saved.startsWith(vaultDir+path.sep)&&!fs.existsSync(held));fs.renameSync(saved,held)
  try{
    await js('Array.from(document.querySelectorAll("details.history-documents")).at(-1).querySelector(\'[aria-label="查看文件 1"]\').click()')
    await until(()=>js('document.querySelector(\'dialog[aria-label="文件预览"]\')?.innerText.includes("本地文件不可用")'),'missing local document placeholder')
    assert.ok(await js('document.body.innerText.includes("P682_TEXTNEXT")'),'history text still present')
    await ui('[aria-label="关闭文件预览"]')
  }finally{fs.renameSync(held,saved)}
  await ui('[aria-label="再次引用文件 1"]');await until(()=>di().includes(histDoc[0]),'explicit document reuse')
  ok(await ic('reuse',a,turn,histImage[0]));assert.deepEqual(ii(),histImage)
  assert.deepEqual(di(),histDoc)
  await actionUI('model',rejected);await submit('P682_REJECT mixed gateway failure');await until(()=>!state().busy,'gateway failure')
  assert.equal(answer().runState,'failed');assert.deepEqual(di(),histDoc);assert.deepEqual(ii(),histImage)
  await actionUI('model',model);await submit('P682_CANCEL pending synthetic edit. IMG:'+imageHash)
  await until(()=>!!state().approval,'cancel pending edit')
  await actionUI('stopTask',{id:a,runId:answer().turnId});await until(()=>!state().busy,'cancel task')
  assert.equal(answer().runState,'interrupted');assert.deepEqual(di(),histDoc);assert.deepEqual(ii(),histImage)
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P682_EDITED_GOLD\n')
  await submit('P682_DENY pending synthetic edit. IMG:'+imageHash);await until(()=>!!state().approval,'denial pending edit')
  await ui('#deny');await settled('P682_DENY_OK')
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P682_EDITED_GOLD\n')
  pass('history references explicitly selected; gateway failure/cancel restored both types; denied write did not run')

  for(const type of ['autoSend','teamSend']){
    await clear();ok(await dc('reuse',a,turn,histDoc[0]));ok(await ic('reuse',a,turn,histImage[0]))
    const extra=type==='autoSend'?{model:other,limit:1}:{tasks:[{model:other,task:'Review public fixture text'},{model:other,task:'Review fixture contract'}]}
    const tag=type==='autoSend'?'P682_AUTO':'P682_MANUAL'
    await actionUI(type,{text:tag,documentIds:histDoc,attachmentIds:histImage,...extra});await settled(tag+'_OK')
    assert.ok(answer().team.length>=1&&answer().team.every(i=>i.result==='P682_HELPER_PRIVATE_CONTEXT_OMITTED'))
  }
  assert.equal(titles.length,0,'autotitles enabled, document and image turns made no title request')
  pass('manual and autonomous model collaboration restricted to text-only public instructions; private source not sent to helpers or title model')

  await clear();ok(await dc('reuse',a,turn,histDoc[0]));ok(await ic('reuse',a,turn,histImage[0]))
  const resumeDocs=di(),resumeImages=ii()
  await actionUI('logout');await actionUI('browser');assert.equal(db.profile,'user-71');assert.equal(external.length,1)
  await actionUI('model',model)
  assert.ok((await dc('preview',db.active,histDoc[0])).error,'account cannot access API-key record')
  assert.ok((await dc('reuse',db.active,turn,histDoc[0])).error)
  await drops('drop',[note],'.welcome');await until(()=>di().length===1,'account doc-only welcome drop')
  await textValue('');await ui('#send');await until(()=>session().messages.length>0,'account document-only turn');await settled('P682_DOCUMENT_ONLY_OK')
  await actionUI('logout');await actionUI('login',key);await actionUI('select',a);assert.deepEqual(di(),resumeDocs);assert.deepEqual(ii(),resumeImages)
  privacy();report.titleCalls=titles.length;assert.equal(report.titleCalls,0)
  pass('fake device-account and API-key flows share no data; drafts retained on switching back')
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({id:a,turn,docs:resumeDocs,images:resumeImages,historyDoc:histDoc,historyImage:histImage,imageHash}))
  write();console.log('P682 DOCUMENT ACCEPTANCE OK');app.quit()
}
