// Offline integration through Chromium's real file input and the native
// encrypted attachment vault. Never access real credentials or gateway.
'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process')
const {dialog}=require('electron')
const MiB=1024*1024
const head='FORGE_REFERENCE_BODY_PRIVATE 真实分块'
const key='offline-fixture-key',model='fixture-doc-reference'
module.exports=async({win,db,store,action,update,state,app})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.match(path.resolve(store),/^D:\\/i,'all development data must be isolated on D:')
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['large-file-refs','large-file-refs-reopen'].includes(phase))
  const fixture=path.join(path.dirname(store),path.basename(store)+'-local-files')
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence')
  const workspace=path.join(path.dirname(store),path.basename(store)+'-project')
  fs.mkdirSync(evidence,{recursive:true})
  const names={small:'普通中文文档.txt',large:'本地 参考文件中文名.txt',sparse:'512MiB本地引用.txt',excess:'超过512MiB.txt',pdf:'大PDF文件.pdf'}
  const file=name=>path.join(fixture,names[name]||name)
  const report={phase,checks:[],captures:[],timings:{},network:'synthetic transport only',fileEntry:'CDP DOM.setFileInputFiles on real renderer input; no synthetic Blob except rejection test'}
  const pass=s=>{report.checks.push(s);console.log('LARGE REFS PASS '+s)}
  function write(){fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))}
  function sparse(filename,size,prefix=''){
    fs.closeSync(fs.openSync(filename,'wx'))
    const status=spawnSync('fsutil.exe',['sparse','setflag',filename],{windowsHide:true,encoding:'utf8'})
    assert.equal(status.status,0,'NTFS sparse fixture creation must succeed')
    fs.truncateSync(filename,size)
    if(prefix){
      const buffer=Buffer.from(prefix),fd=fs.openSync(filename,'r+')
      try{fs.writeSync(fd,buffer,0,buffer.length,0)}finally{fs.closeSync(fd)}
    }
    assert.equal(fs.statSync(filename).size,size)
  }
  global.fetch=async(url,opt={})=>{
    const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud')
    if(u.pathname==='/v1/models'){
      assert.equal(opt.headers.Authorization,'Bearer '+key)
      return Response.json({success:true,data:[{id:model}]})
    }
    throw Error('Unexpected main fixture endpoint: '+u.pathname)
  }
  dialog.showOpenDialog=async(_win,opt)=>{
    assert.ok(opt.properties.includes('openDirectory'),'only synthetic workspace picker')
    return {canceled:false,filePaths:[workspace]}
  }
  win.webContents.setBackgroundThrottling(false)
  const js=code=>win.webContents.executeJavaScript(code)
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const refs=()=>state().documentDraft||[],ids=()=>refs().map(x=>x.id),session=()=>db.sessions.find(s=>s.id===db.active)
  const uiAction=async(type,value)=>{await action(type,value);update()}
  const dc=(name,...args)=>js('window.manbo.documents['+JSON.stringify(name)+']('+args.map(x=>JSON.stringify(x)).join(',')+')')
  async function until(check,label,timeout=30000){
    const end=Date.now()+timeout
    while(Date.now()<end){if(await check())return;await wait(60)}
    throw Error('LARGE REFS timeout '+label+'; drafts='+refs().map(x=>x.name).join(','))
  }
  async function click(selector){
    await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')&&!document.querySelector('+JSON.stringify(selector)+').disabled'),'click '+selector)
    await js('document.querySelector('+JSON.stringify(selector)+').click()')
  }
  async function clear(){
    const result=await dc('draft',db.active,[])
    assert.ok(!result?.error,result?.error)
    await until(()=>!refs().length,'clear draft')
    await wait(180)
  }
  async function pick(paths,selector='#document-picker'){
    const q='document.querySelector('+JSON.stringify(selector)+')'
    await until(()=>js(q+'?.type==="file"&&!'+q+'.disabled'),'native input')
    const dbg=win.webContents.debugger
    assert.ok(!dbg.isAttached(),'test owns CDP session')
    dbg.attach('1.3')
    try{
      await dbg.sendCommand('DOM.enable')
      const {root}=await dbg.sendCommand('DOM.getDocument')
      const {nodeId}=await dbg.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector})
      assert.ok(nodeId,'actual document picker in DOM')
      // Chromium constructs native File objects and delivers the change
      // event to normal React intake, not through a direct import IPC.
      await dbg.sendCommand('DOM.setFileInputFiles',{files:paths,nodeId})
    }finally{dbg.detach()}
  }
  async function dropNative(paths){
    const pos=await js('(()=>{const r=document.querySelector(".composer").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()')
    const dbg=win.webContents.debugger
    assert.ok(!dbg.isAttached());dbg.attach('1.3')
    try{
      // Chrome's native drag protocol supplies actual host paths, unlike a
      // renderer-created blob. This covers the conversation drop surface too.
      const data={items:[],files:paths,dragOperationsMask:1}
      for(const type of ['dragEnter','dragOver','drop'])await dbg.sendCommand('Input.dispatchDragEvent',{type,...pos,data})
    }finally{dbg.detach()}
  }
  async function waitDraft(count){
    await until(()=>refs().length===count,'draft count '+count,45000)
    await until(()=>js('document.querySelectorAll(".mf-draft-documents .mf-doc-card").length==='+count+'&&!document.querySelector(".mf-document-note .spin")'),'renderer draft '+count)
    await wait(220)
  }
  const notice=()=>js('document.querySelector(".mf-document-note")?.innerText||""')
  async function screenshot(name){
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    win.webContents.invalidate();await wait(250);await win.webContents.capturePage();await wait(150)
    const image=await win.webContents.capturePage()
    assert.ok(!image.isEmpty())
    const size=image.getSize(),target=path.join(evidence,name+'.png')
    assert.ok(size.width>=600&&size.height>=400,'capture is the real BrowserWindow viewport')
    fs.writeFileSync(target,image.toPNG())
    report.captures.push({name,width:size.width,height:size.height,bytes:fs.statSync(target).size})
  }
  const previewSelector='dialog[aria-label="文件预览"]'
  const previewText=()=>js('document.querySelector('+JSON.stringify(previewSelector)+')?.innerText||""')
  async function openPreview(index){
    await click('[aria-label="查看文件 '+(index+1)+'"]')
    await until(()=>js('document.querySelector('+JSON.stringify(previewSelector)+')?.open'),'preview dialog')
  }
  async function closePreview(){await click('[aria-label="关闭文件预览"]');await until(()=>js('!document.querySelector('+JSON.stringify(previewSelector)+')'),'close preview')}
  function memory(){
    const p=process.memoryUsage()
    const metrics=app.getAppMetrics().filter(m=>m.type==='Browser'||m.type==='Tab'||m.type==='Renderer')
    return {heap:p.heapUsed,external:p.external,arrayBuffers:p.arrayBuffers,rss:p.rss,
      browserRendererRss:metrics.reduce((n,m)=>n+(m.memory?.workingSetSize||0)*1024,0)}
  }
  function privacy(){
    const st=JSON.stringify(state()),normalizedPath=fixture.replaceAll('\\','\\\\')
    assert.ok(!st.includes(normalizedPath),'renderer state must not contain absolute backing path')
    assert.ok(!st.includes(head),'renderer state has metadata only')
    const vault=path.join(store,'user-documents')
    let total=0
    for(const scope of fs.readdirSync(vault,{withFileTypes:true})){
      assert.ok(scope.isDirectory()&&/^[a-f0-9]{64}$/.test(scope.name))
      for(const rec of fs.readdirSync(path.join(vault,scope.name),{withFileTypes:true})){
        assert.ok(rec.isFile()&&/^[a-f0-9]{64}\.bin$/.test(rec.name))
        const loc=path.join(vault,scope.name,rec.name),bytes=fs.statSync(loc).size
        assert.ok(bytes<MiB,'must not persist large input copy in vault')
        total+=bytes
        const cipher=fs.readFileSync(loc).toString('utf8')
        assert.ok(!cipher.includes(fixture)&&!cipher.includes(head),'reference metadata encrypted')
      }
    }
    assert.ok(total<4*MiB,'bounded vault size')
    report.vaultCipherBytes=total
  }
  async function send(text,expected){
    await until(()=>js('!!document.querySelector("textarea")'),'composer')
    await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    const n=session().messages.length
    await click('#send');await until(()=>session().messages.length>n,'admit user turn')
    await until(()=>!state().busy&&!state().tasks.length,'settle user turn',90000)
    const answer=session().messages.at(-1)
    assert.equal(answer.runState,'succeeded',answer.error||answer.text)
    assert.equal(answer.text,expected)
    const checkpoint=JSON.stringify(session().native||{})
    assert.ok(!checkpoint.includes(head)&&!checkpoint.includes(fixture.replaceAll('\\','\\\\')),'checkpoint must omit private reference reads and path')
  }
  try{
    if(phase==='large-file-refs-reopen'){
      const saved=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
      assert.equal(db.active,saved.sessionId);assert.deepEqual(ids(),saved.ids)
      assert.equal(refs()[0].localReference,true)
      await until(()=>js('document.querySelectorAll(".mf-draft-documents .mf-doc-card").length===1'),'restart draft')
      await openPreview(0);await until(async()=>(await previewText()).includes(head),'restart reference preview')
      await screenshot('restart-preview');await closePreview();privacy()
      // The original mutable identity has changed since admission; stop reading.
      const fd=fs.openSync(file('large'),'r+')
      try{fs.writeSync(fd,Buffer.from('MUTATED_PRIVATE_DO_NOT_LEAK'),0,26,0)}finally{fs.closeSync(fd)}
      const mutated=await dc('chunk',saved.sessionId,saved.ids[0],0)
      assert.ok(mutated?.error,'modified source must be rejected')
      assert.ok(!JSON.stringify(mutated).includes('MUTATED_PRIVATE_DO_NOT_LEAK')&&!JSON.stringify(mutated).includes(fixture))
      const messageCount=session().messages.length
      await assert.rejects(action('send',{text:'FORGE_REFERENCE_STALE_MUST_NOT_SEND',documentIds:saved.ids,attachmentIds:[]}))
      assert.equal(session().messages.length,messageCount,'stale attachment failed before model admission')
      await openPreview(0);await until(async()=>(await previewText()).includes('不可用'),'changed-source warning')
      await screenshot('changed-source-warning');await closePreview()
      await clear();assert.ok(fs.existsSync(file('large')),'removal never deletes original')
      pass('cold reopen kept encrypted reference and explicit preview; modified source refused; original not deleted')
      return
    }
    assert.equal(db.key,'')
    fs.mkdirSync(fixture,{recursive:true});fs.mkdirSync(workspace,{recursive:true})
    fs.writeFileSync(file('small'),'普通中文文件内容：P75_SMALL_DOC_OK\n','utf8')
    // Actual UTF-8 text (>16MiB) built with bounded writes, and exact-limit
    // sparse fixtures (only the first text region is read/evaluated).
    const prefix=head+'\n'+('a'.repeat(63)+'\n').repeat(1024)+'\n'
    const fd=fs.openSync(file('large'),'wx')
    try{
      fs.writeSync(fd,prefix)
      const unit=Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz\r\n'.repeat(1024))
      let n=Buffer.byteLength(prefix);while(n<17*MiB){fs.writeSync(fd,unit);n+=unit.length}
    }finally{fs.closeSync(fd)}
    sparse(file('sparse'),512*MiB,prefix)
    sparse(file('excess'),512*MiB+1,prefix)
    sparse(file('pdf'),17*MiB,'%PDF-1.7\n% Large unsupported fixture; not a parseable PDF\n')
    fs.writeFileSync(file('损坏的小文档.pdf'),'This deliberately invalid PDF is an inert fixture.')
    fs.writeFileSync(file('原始图形.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><text x="4" y="14">SVG_MUST_NOT_RENDER_PRIVATE</text></svg>')
    fs.writeFileSync(file('未解析旧文档.doc'),'fixture legacy Word, not a parseable document')
    const twenty=Array.from({length:21},(_,i)=>file('未解析文件-'+String(i+1).padStart(2,'0')+'.bin'))
    for(const f of twenty)fs.writeFileSync(f,Buffer.from([1,0,2,3]))
    await uiAction('login',key);await uiAction('folder');await uiAction('model',model)
    const a=db.active,project=session().projectId
    await uiAction('renameProject',{id:project,name:'附件验收项目'})
    await pick([file('small'),file('large')]);await waitDraft(2)
    const small=refs().find(x=>x.name===names.small),large=refs().find(x=>x.name===names.large)
    assert.ok(small&&!small.localReference&&small.chars>0,'small extraction retained')
    assert.ok(large?.localReference&&large.rawBytes>16*MiB,'large UTF-8 admitted as reference')
    assert.equal(large.chars,0,'no eager extraction')
    const cards=await js('document.querySelector(".mf-draft-documents").innerText')
    assert.match(cards,/本地引用/);assert.match(cards,/按需读取/)
    report.largeSize=fs.statSync(file('large')).size
    await screenshot('desktop-draft')
    win.setSize(800,720);await wait(350)
    const narrow=await js('({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,sendVisible:document.querySelector("#send").getBoundingClientRect().right<=innerWidth})')
    assert.ok(!narrow.overflow&&narrow.sendVisible,'narrow viewport overflow')
    report.narrow=narrow;await screenshot('narrow-draft');win.setSize(1240,820);await wait(240)
    await openPreview(refs().findIndex(x=>x.id===small.id))
    await until(async()=>(await previewText()).includes('P75_SMALL_DOC_OK'),'small text')
    await screenshot('small-document-preview');await closePreview()
    await openPreview(refs().findIndex(x=>x.id===large.id))
    await until(async()=>(await previewText()).includes(head),'large first text')
    await screenshot('large-reference-preview')
    await click('[aria-label="下一段"]')
    await until(async()=>!(await previewText()).includes(head)&&(await previewText()).includes('aaaa'),'large second chunk')
    await screenshot('large-reference-next');await click('[aria-label="上一段"]')
    await until(async()=>(await previewText()).includes(head),'large previous chunk')
    await closePreview();privacy()
    pass('actual native file picker preserved Chinese names; small extraction; large scoped preview paging; desktop and narrow screenshots')
    // Renderer-supplied arbitrary file paths/pathless synthetic Blob cannot
    // confer native local-file provenance.
    const smuggled=await dc('import',a,{name:'smuggle.txt',path:file('large')})
    assert.ok(smuggled?.error,'renderer-chosen arbitrary path rejected')
    await clear()
    await dropNative([file('large')]);await waitDraft(1)
    assert.equal(refs()[0].localReference,true);assert.equal(refs()[0].name,names.large)
    await clear();pass('native Chromium drag of host file into composer accepted without input-arraybuffer import')
    await js('(()=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(17*1024*1024)],"not-local.txt",{type:"text/plain"}));const inp=document.querySelector("#document-picker");inp.files=dt.files;inp.dispatchEvent(new Event("change",{bubbles:true}));})()')
    await until(async()=>!!(await notice())&&!await js('!!document.querySelector(".mf-document-note .spin")'),'pathless large Blob rejection')
    assert.equal(refs().length,0);await screenshot('pathless-large-rejected')
    const before=memory(),peaks={...before}
    const timer=setInterval(()=>{const now=memory();for(const k of Object.keys(peaks))peaks[k]=Math.max(peaks[k],now[k])},50)
    const started=Date.now()
    try{await pick([file('sparse')]);await waitDraft(1)}finally{clearInterval(timer)}
    const after=memory()
    for(const k of Object.keys(peaks))peaks[k]=Math.max(peaks[k],after[k])
    report.timings.exact512MiB={elapsedMs:Date.now()-started,before,peak:peaks,after}
    assert.equal(refs()[0].rawBytes,512*MiB);assert.equal(refs()[0].localReference,true)
    assert.ok(peaks.external-before.external<64*MiB&&peaks.arrayBuffers-before.arrayBuffers<64*MiB,'main avoided a file-sized buffer')
    if(before.browserRendererRss>0)assert.ok(peaks.browserRendererRss-before.browserRendererRss<192*MiB,'renderer+main memory bounded')
    await screenshot('512MiB-draft');pass('exact 512MiB admitted from real native path; sampled memory bounded')
    await clear();await pick([file('excess')])
    await until(async()=>/512/.test(await notice())&&!await js('!!document.querySelector(".mf-document-note .spin")'),'oversize error')
    assert.equal(refs().length,0);await screenshot('over-limit-rejection')
    pass('512MiB + 1 byte declined')
    await pick([file('pdf')]);await waitDraft(1)
    assert.equal(refs()[0].kind,'pdf');assert.equal(refs()[0].localReference,true)
    assert.match(await js('document.querySelector(".mf-draft-documents").innerText'),/未解析/)
    await openPreview(0);await until(async()=>/不支持|无法|仅保留|暂不|未解析/.test(await previewText()),'PDF explicit limitation')
    await screenshot('unsupported-large-pdf');await closePreview();await clear()
    pass('oversized PDF retained only as reference, not falsely extracted')
    await pick([file('损坏的小文档.pdf')]);await waitDraft(1)
    assert.equal(refs()[0].kind,'pdf');assert.equal(refs()[0].localReference,true);assert.equal(refs()[0].chars,0)
    await openPreview(0);await until(async()=>/未解析|未提取/.test(await previewText()),'malformed PDF explicit limitation')
    await screenshot('damaged-small-pdf-reference');await closePreview();await clear()
    pass('malformed PDF picked from disk retained original local reference with clear limitation')
    await pick([file('原始图形.svg')],'#image-picker');await waitDraft(1)
    assert.equal(refs()[0].kind,'file');assert.equal(refs()[0].localReference,true);assert.equal((state().imageDraft||[]).length,0)
    await openPreview(0);await until(async()=>/未解析|未提取/.test(await previewText()),'unsupported SVG local reference')
    assert.ok(!(await previewText()).includes('SVG_MUST_NOT_RENDER_PRIVATE'),'SVG never executed/rendered or extracted')
    await screenshot('svg-local-reference');await closePreview();await clear()
    pass('unsupported SVG selected through native image input retained only as an unparsed document reference')
    await pick([file('未解析旧文档.doc')]);await waitDraft(1)
    assert.equal(refs()[0].kind,'doc');assert.equal(refs()[0].localReference,true);assert.equal(refs()[0].chars,0)
    assert.match(await js('document.querySelector(".mf-draft-documents").innerText'),/未解析/)
    await clear()
    const started20=Date.now();await pick(twenty.slice(0,20));await waitDraft(20)
    report.timings.twentyReferencesMs=Date.now()-started20
    assert.ok(refs().every(x=>x.kind==='file'&&x.localReference&&x.chars===0))
    await screenshot('twenty-reference-draft')
    win.setSize(800,720);await wait(260)
    const gridScroll=()=>js('document.querySelector(".composer-attachments").scrollTo({top:99999,behavior:"instant"})')
    const gridMetrics=()=>js('(()=>{const el=document.querySelector(".composer-attachments"),box=el.getBoundingClientRect(),last=Array.from(el.querySelectorAll(".mf-doc-card")).at(-1).getBoundingClientRect(),send=document.querySelector("#send").getBoundingClientRect();return {clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,scrollTop:el.scrollTop,lastTop:last.top,lastBottom:last.bottom,boxTop:box.top,boxBottom:box.bottom,sendTop:send.top,sendBottom:send.bottom,sendRight:send.right,width:innerWidth,height:innerHeight,lastVisible:last.top>=box.top-1&&last.bottom<=box.bottom+1,sendVisible:send.top>=0&&send.bottom<=innerHeight&&send.right<=innerWidth}})()')
    await gridScroll();await wait(160)
    report.twentyNarrow=await gridMetrics()
    await screenshot('twenty-reference-narrow-end')
    const grid=report.twentyNarrow
    assert.ok(grid.scrollHeight>grid.clientHeight&&grid.scrollTop>0&&grid.lastVisible&&grid.sendVisible,'20 attachments must scroll and leave send inside narrow viewport: '+JSON.stringify(grid))
    win.setSize(1240,820);await wait(240)
    await pick([twenty[20]])
    await until(async()=>/20/.test(await notice())&&!await js('!!document.querySelector(".mf-document-note .spin")'),'twenty-first rejected')
    assert.equal(refs().length,20);await clear()
    pass('malformed DOC and unknown binaries retained without extracted text; twenty native references accepted, twenty-first rejected')
    await pick([file('large')]);await waitDraft(1)
    const historic=refs()[0];await uiAction('projectNew',project);assert.notEqual(db.active,a)
    assert.equal(refs().length,0);assert.ok((await dc('chunk',db.active,historic.id,0))?.error)
    assert.ok((await dc('chunk',a,historic.id,0))?.error,'inactive session read denied')
    await uiAction('select',a);await waitDraft(1);assert.equal(refs()[0].id,historic.id)
    privacy();pass('same-project different session cannot read reference; switching back retained ref')
    if(process.env.FORGE_LARGE_REFS_UI_ONLY!=='1'){
      await send('FORGE_REFERENCE_ACCEPT','FORGE_REFERENCE_OK')
      assert.equal(refs().length,0)
      await send('FORGE_REFERENCE_FOLLOWUP','FORGE_REFERENCE_FOLLOWUP_OK')
      pass('actual worker/SDK model fixture used read_attached_document; next round had no original text/tool')
      await pick([file('large')]);await waitDraft(1)
    }else report.worker='Deferred: UI-only preflight'
    fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({sessionId:a,ids:ids()}))
  }catch(e){report.error=String(e.stack||e);throw e}
  finally{write();console.log('LARGE FILE REFS REPORT '+evidence);if(!report.error){console.log('LARGE FILE REFS ACCEPTANCE OK '+phase);app.quit()}}
}
