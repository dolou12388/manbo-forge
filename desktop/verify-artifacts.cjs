// Isolated development entry only. All model responses are the existing offline
// SDK transport; no production account, external URL, paid API or user file.
const assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path'),{pathToFileURL}=require('node:url')
const {dialog,shell,BrowserWindow,nativeImage}=require('electron')
module.exports=async({win,db,store,action,update,state,app})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p72-artifacts','p72-artifacts-reopen'].includes(phase))
  assert.match(path.resolve(store),/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i)
  const evidence=store+'-evidence',root=store+'-workspace',secondRoot=store+'-second'
  fs.mkdirSync(evidence,{recursive:true});fs.mkdirSync(root,{recursive:true});fs.mkdirSync(secondRoot,{recursive:true})
  const key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-retract-p70'
  let directory=root,chosen=null,saveAs=null,picks=0,saves=0,network=0,external=0
  const checks=[],shots=[],issues=[]
  const pass=t=>{checks.push(t);console.log('P72 PASS '+t)}
  const report=()=>{fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify({phase,checks,shots,picks,saves,network,external,issues},null,2))}
  global.fetch=async(url,opt)=>{
    const u=new URL(url),a=opt?.headers?.Authorization
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&[key,other].some(k=>a==='Bearer '+k))return Response.json({success:true,data:[model,'fixture-generic-p72'].map(id=>({id,input_modalities:['text'],context_length:32768,max_input_tokens:28672,max_output_tokens:4096}))})
    network++;throw Error('Unexpected main-process network request')
  }
  shell.openExternal=shell.openPath=async()=>{external++;throw Error('Unexpected OS open in isolated fixture')}
  dialog.showOpenDialog=async(_parent,opts)=>{
    if(opts.properties?.includes('openDirectory'))return {canceled:false,filePaths:[directory]}
    assert.ok(opts.properties?.includes('openFile'));picks++
    return chosen?{canceled:false,filePaths:[chosen]}:{canceled:true,filePaths:[]}
  }
  dialog.showSaveDialog=async()=>{saves++;return saveAs?{canceled:false,filePath:saveAs}:{canceled:true}}
  // Exercise the genuine detached webContents without stealing the owner's focus.
  app.on('browser-window-created',(_event,child)=>{if(child!==win)child.show=()=>{}})
  win.webContents.setBackgroundThrottling(false)
  win.webContents.on('render-process-gone',(_e,d)=>issues.push('renderer gone '+d.reason))
  win.webContents.on('console-message',d=>{if(d.level==='error'&&!String(d.message).includes('favicon'))issues.push(String(d.message).slice(0,180))})
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),j=JSON.stringify
  const js=code=>win.webContents.executeJavaScript(code)
  const el=s=>'document.querySelector('+j(s)+')'
  const has=s=>js('!!'+el(s)),value=s=>js(el(s)+'?.value'),inner=s=>js(el(s)+'?.innerText||""')
  const active=()=>db.sessions.find(s=>s.id===db.active)
  const act=async(type,v)=>{await action(type,v);update()}
  const artifact=(op,...args)=>js('window.manbo.artifacts['+j(op)+']('+args.map(x=>j(x)).join(',')+')')
  const list=async(s=db.active)=>{const r=await artifact('list',s);assert.ok(!r?.error,r?.error);assert.ok(Array.isArray(r.items));return r.items}
  const denied=r=>assert.ok(r?.error,'access denied for stale owner / artifact / version')
  const find=async name=>(await list()).find(x=>x.path===name||x.name===name)
  const secondary=()=>BrowserWindow.getAllWindows().filter(b=>b!==win&&!b.isDestroyed())
  const read=p=>fs.readFileSync(path.join(root,p),'utf8')
  async function until(f,label,ms=15000){
    const end=Date.now()+ms;while(Date.now()<end){if(await f())return;await wait(70)}
    const last=active()?.messages.at(-1)
    const diag=await js('({width:innerWidth,height:innerHeight,dock:document.querySelector("#artifact-dock")?.innerText.slice(0,380),focus:document.activeElement?.id,body:document.body.innerText.slice(-450)})').catch(()=>({}))
    throw Error('P72 timeout: '+label+' '+j({diag,busy:state().busy,approval:state().approval?.kind,answer:last?.runState,error:last?.error,issues}))
  }
  async function click(sel){
    await until(()=>js('(()=>{const e='+el(sel)+';if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel)
  }
  async function choose(sel,id){
    await until(()=>js('(()=>{const e='+el(sel)+';if(!e||e.disabled||![...e.options].some(o=>o.value==='+j(id)+'))return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+j(id)+');e.dispatchEvent(new Event("change",{bubbles:true}));return true})()'),'choose '+sel)
    await until(async()=>await value(sel)===id,'selected '+sel)
  }
  async function openDock(){
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+j(db.active)),'active renderer session');await wait(220)
    if(!await has('#artifact-dock'))await click('#artifact-toggle');await until(()=>has('#artifact-dock'),'open sidebar')
  }
  async function closeDock(){if(await has('#artifact-dock'))await click('#artifact-close');await until(async()=>!await has('#artifact-dock'),'close sidebar')}
  async function fill(txt){
    const sid=db.active
    await until(()=>js('(()=>{const e=document.querySelector(".composer textarea")||document.querySelector("textarea[aria-label]");if(!e||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+j(sid)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+j(txt)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'real composer input')
  }
  async function send(txt,nApproval,onFirstApproval,choice='#allow'){
    const s=active(),n=s.messages.length,seen=new Set()
    await fill(txt);await click('#send')
    await until(async()=>{
      const a=state().approval
      if(a&&!seen.has(a.id)){assert.equal(a.kind,'file');seen.add(a.id);if(seen.size===1&&onFirstApproval)await onFirstApproval();await click(choice)}
      return s.messages.length===n+2&&!state().tasks.some(t=>t.id===s.id)&&s.messages.at(-1).runState!=='running'
    },'finish actual SDK tool loop: '+txt,100000)
    assert.equal(s.messages.at(-1).runState,'succeeded',s.messages.at(-1).error)
    assert.equal(seen.size,nApproval);return s.messages.at(-1)
  }
  async function resize(w,h){
    win.setContentSize(w,h)
    // Windows may round by a device pixel when compositor scaling is 150%.
    await until(()=>js('Math.abs(innerWidth-'+w+')<=2&&Math.abs(innerHeight-'+h+')<=2'),'resize '+w+'x'+h)
  }
  async function screenshot(name){
    const rect=await js('(()=>{const d=document.querySelector("#artifact-dock");const r=d.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,scroll:d.scrollWidth,client:d.clientWidth,dpr:devicePixelRatio}})()')
    assert.ok(rect.dpr>=1.45);assert.ok(rect.left>=-1&&rect.right<=rect.width+1&&rect.top>=-1&&rect.bottom<=rect.height+1&&rect.scroll<=rect.client+2,JSON.stringify(rect))
    // Hidden Win32 surfaces may return a correctly sized but *earlier* frame.
    // Capture from Chromium and reject frames not matching the live diff rows.
    const marks=await js('[...document.querySelectorAll("#artifact-diff [data-diff-kind]")].slice(0,2).map(e=>{const r=e.getBoundingClientRect(),rgb=getComputedStyle(e).backgroundColor.match(/\\d+/g).map(Number);return {x:r.left+5,y:r.top+r.height/2,rgb}})')
    assert.equal(marks.length,2);let good=false,bytes,observed
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    win.webContents.invalidate();await wait(200);await win.webContents.capturePage()
    for(let i=0;i<7&&!good;i++){
      win.webContents.invalidate();await wait(400)
      bytes=(await win.webContents.capturePage()).toPNG()
      const img=nativeImage.createFromBuffer(bytes),{width,height}=img.getSize(),pixels=img.toBitmap()
      observed=marks.map(({x,y,rgb})=>{const p=4*(Math.floor(y*height/rect.height)*width+Math.floor(x*width/rect.width));return {x,y,rgb,actual:[pixels[p+2],pixels[p+1],pixels[p]],width,height}})
      good=observed.every(({actual,rgb})=>actual.every((v,k)=>Math.abs(v-rgb[k])<=8))
    }
    if(!good){fs.writeFileSync(path.join(evidence,name+'-NOT-VERIFIED.png'),bytes);console.error('fixture pixel mismatch',j(observed))}
    assert.ok(good,'captured PNG must contain both actual rendered diff surfaces at verified coordinates')
    fs.writeFileSync(path.join(evidence,name+'.png'),bytes);shots.push({name,...rect,diffPixelCheck:true})
  }
  const visibleImage=()=>js('(()=>{const e=document.querySelector("#artifact-preview img");return e&&e.complete&&e.naturalWidth>0?e.getAttribute("src"):null})()')
  async function keyboard(code){
    win.webContents.sendInputEvent({type:'keyDown',keyCode:code})
    win.webContents.sendInputEvent({type:'keyUp',keyCode:code});await wait(120)
  }
  async function verifyDetached(needle){
    await until(()=>secondary().length===1,'read-only preview window')
    const popup=secondary()[0],wc=popup.webContents
    const settings=wc.getLastWebPreferences()
    assert.equal(settings.sandbox,true);assert.equal(settings.contextIsolation,true);assert.equal(settings.nodeIntegration,false)
    assert.equal(settings.javascript,false);assert.ok(!settings.preload)
    await until(()=>!wc.isLoading()&&wc.getURL().startsWith('data:text/html'),'loaded static read-only window')
    const url=wc.getURL(),html=decodeURIComponent(url.slice(url.indexOf(',')+1));assert.ok(html.includes('<pre>'+needle+'</pre>'),'detached document contains historical bytes')
    return popup
  }
  async function verifyScope(owner,item,historical){
    denied(await artifact('preview',db.active,item.id,historical))
    denied(await artifact('preview',owner,item.id,historical))
    denied(await artifact('open',owner,item.id,historical))
    denied(await artifact('export',owner,item.id,historical))
    assert.equal(secondary().length,0)
  }
  async function verifyFormats(){
    const base=path.dirname(__dirname)
    const {pdfFixture,zipFixture,records}=await import(pathToFileURL(path.join(base,'desktop/attachments/document-fixtures.mjs')).href)
    const {syntheticPair}=await import(pathToFileURL(path.join(base,'scripts/p681-fixture-image.mjs')).href)
    const rows=[
      ['source.js','const example72 = 12;','code','example72'],
      ['report.html','<!doctype html><title>Offline</title><h1>Quarterly review</h1><p>Projection 72</p>','html','Projection 72'],
      ['works.docx',zipFixture(records.docx()),'document','Table cell'],
      ['sheet.xlsx',zipFixture(records.xlsx()),'document','Second Sheet'],
      ['deck.pptx',zipFixture(records.pptx()),'document','Slide A'],
      ['shape.png',syntheticPair()[0],'image'],
      ['two-pages.pdf',pdfFixture(),'pdf'],
    ]
    for(const [name,bytes,kind,sentinel] of rows){
      fs.writeFileSync(path.join(root,name),bytes);const before=picks
      chosen=path.join(root,name);await click('#artifact-pick')
      await until(()=>picks===before+1,'explicit native file picker '+name)
      await until(()=>find(name),'selected local file '+name)
      const rec=await find(name)
      await choose('#artifact-file',rec.id)
      await until(()=>js('!!document.querySelector("#artifact-preview[data-artifact-kind='+kind+'],#artifact-preview [data-artifact-kind='+kind+']")'),'actual '+kind+' preview')
      if(sentinel)await until(async()=>(await inner('#artifact-preview')).includes(sentinel),'visible projected content '+name)
      if(kind==='image'||kind==='pdf')await until(()=>visibleImage(),'decoded surface '+name)
      if(kind==='html')assert.ok(await js('!document.querySelector("#artifact-preview iframe,#artifact-preview object,#artifact-preview embed,#artifact-preview script")'))
      if(kind==='pdf'){
        const first=await visibleImage();await click('#artifact-page-next')
        await until(async()=>{const next=await visibleImage();return next&&next!==first},'genuine different page raster')
        await click('#artifact-page-prev');await until(async()=>await visibleImage()===first,'correct cached first page')
      }
    }
    chosen=null;const before=picks,size=(await list()).length;await click('#artifact-pick')
    await until(()=>picks===before+1,'cancel native chooser');await wait(200)
    assert.equal((await list()).length,size)
    pass('explicit project file picker renders code, inert HTML, Word, Excel, PowerPoint, decoded PNG and both genuinely different PDF page rasters; cancel imports nothing')
  }
  try{
    if(phase==='p72-artifacts-reopen'){
      const r=JSON.parse(fs.readFileSync(path.join(evidence,'checkpoint.json'),'utf8'))
      assert.equal(db.active,r.owner);assert.equal(db.profile,r.profile);assert.equal(active().native?.data?.info?.id,r.native)
      assert.equal(state().tasks.length,0);assert.equal(picks+saves+network,0)
      await openDock()
      const rec=await find('a.txt');assert.ok(rec);assert.equal(rec.id,r.item)
      assert.deepEqual(rec.versions.map(v=>v.id),[r.v2,r.v1]);assert.ok(!(await find('two-pages.pdf')))
      await choose('#artifact-file',rec.id);await choose('#artifact-version',r.v1)
      await until(async()=>(await inner('#artifact-preview')).includes('A1'),'retained original history and bytes')
      await click('#artifact-open');await verifyDetached('A1')
      pass('cold restart retains real encrypted SDK session and two approved historical versions; zero auto-open/import/export/model task')
      await closeDock()
      await click('[data-retract-turn="'+r.turn+'"]');await until(()=>has('#retract-confirm'),'explicit rollback preview')
      assert.equal(read('a.txt'),'A2')
      await click('#retract-confirm')
      await until(()=>active().messages.length===2&&read('a.txt')==='A0','reverted user turn')
      await until(()=>secondary().length===0,'close detached version whose receipt was withdrawn')
      await openDock();await until(()=>has('#artifact-empty'),'withdrawn items disappear')
      assert.ok(!(await find('a.txt'))&&!(await find('new.txt')));denied(await artifact('preview',db.active,r.item,r.v1))
      assert.equal(fs.existsSync(path.join(root,'new.txt')),false);assert.equal(read('c.txt'),'C0')
      await closeDock();const verified=await send('P70_RETRACT_VERIFY',0);assert.equal(verified.text,'P70_RETRACT_VERIFIED_PRECEDING_HISTORY')
      pass('explicit user retraction removes all generated versions and invalidates open/stale preview; native SDK next turn sees no withdrawn prompt/tools')
      assert.equal(external+network,0);assert.deepEqual(issues,[]);report();console.log('P72 ARTIFACTS REOPEN ACCEPTANCE OK');app.quit();return
    }
    assert.equal(db.key,'');for(const [n,v] of [['a.txt','A0'],['b.txt','B0'],['c.txt','C0']])fs.writeFileSync(path.join(root,n),v)
    await act('login',key);await act('folder');await act('model',model);await act('autoSessionTitles',false)
    const owner=db.active,project=active().projectId,profile=db.profile
    await resize(1240,800);await openDock();await until(()=>has('#artifact-empty'),'honest initial empty state')
    assert.equal((await list()).length,0);await closeDock()
    assert.equal((await send('P70_RETRACT_SEED',0)).text,'P70_RETRACT_PRIOR_ANSWER')
    await openDock();assert.ok(!await has('dialog#artifact-dock'),'inline dock alongside composer')
    const generated=await send('P70_RETRACT_CHANGE',4,async()=>{assert.equal(read('a.txt'),'A0');assert.equal((await list()).length,0)})
    assert.equal(generated.text,'P70_RETRACT_LATEST_ANSWER');assert.equal(read('a.txt'),'A2')
    await until(()=>has('#artifact-file'),'already-open dock refreshes automatically after approval');await until(()=>find('a.txt'),'actual write receipts')
    const rec=await find('a.txt');assert.equal(rec.versions.length,2)
    const [latest,prior]=rec.versions;assert.equal(prior.number,1);assert.equal(latest.number,2)
    assert.equal(prior.turnId,generated.turnId);assert.equal(latest.turnId,generated.turnId)
    assert.notEqual(prior.id,latest.id);assert.ok(await find('new.txt'));assert.ok(!(await find('b.txt')))
    pass('real composer -> native SDK loop -> four actual permission clicks -> two same-file versions, one created file; no unapproved or unrelated workspace files')
    await choose('#artifact-file',rec.id);await choose('#artifact-version',latest.id)
    await until(async()=>(await inner('#artifact-preview')).includes('A2'),'latest preview')
    await click('#artifact-compare');await choose('#artifact-base',prior.id)
    await until(()=>js('[...document.querySelectorAll("#artifact-diff [data-diff-kind=remove]")].some(e=>e.innerText.includes("A1"))&&[...document.querySelectorAll("#artifact-diff [data-diff-kind=add]")].some(e=>e.innerText.includes("A2"))'),'semantic line differences')
    await screenshot('01-version-diff-1240')
    await click('#artifact-compare');await choose('#artifact-version',prior.id)
    await until(async()=>(await inner('#artifact-preview')).includes('A1'),'earlier version preview')
    await click('#artifact-open');const oldPopup=await verifyDetached('A1')
    assert.equal(read('a.txt'),'A2');oldPopup.close();await until(()=>secondary().length===0,'explicit window close')
    saveAs=null;await click('#artifact-export');await until(()=>saves===1,'cancel Save As')
    saveAs=path.join(evidence,'historical.txt');await click('#artifact-export')
    await until(()=>fs.existsSync(saveAs),'export historical version');assert.deepEqual(fs.readFileSync(saveAs),Buffer.from('A1'));assert.equal(read('a.txt'),'A2')
    pass('visible old/new diff, immutable read-only detached original and explicit cancel/save of exact v1 bytes without changing workspace A2')
    await verifyFormats()
    await resize(760,560);await closeDock();await openDock()
    await until(()=>js('document.querySelector("#artifact-dock").contains(document.activeElement)'),'keyboard focus inside compact drawer')
    await keyboard('Tab');assert.ok(await js('document.querySelector("#artifact-dock").contains(document.activeElement)'))
    await choose('#artifact-file',rec.id);await choose('#artifact-version',latest.id);await click('#artifact-compare');await choose('#artifact-base',prior.id)
    await until(()=>has('#artifact-diff [data-diff-kind=add]'),'compact rendered diff');await screenshot('02-compact-760')
    await keyboard('Escape');await until(async()=>!await has('#artifact-dock')&&await js('document.activeElement.id==="artifact-toggle"'),'Escape returns focus to opener')
    await resize(1240,800);await openDock();await choose('#artifact-file',rec.id);await choose('#artifact-version',prior.id)
    await click('#artifact-open');await verifyDetached('A1')
    pass('150% DPI wide and compact panel fit; real keyboard Tab/Escape stays within compact panel and returns focus')
    await act('projectNew',project);await until(()=>secondary().length===0,'session transition retires detached preview')
    await verifyScope(owner,rec,prior.id);assert.equal((await list()).length,0)
    await act('model','fixture-generic-p72');const refused=await send('P3_DENY',1,null,'#deny');assert.equal(refused.text,'P3_DENIED_OK');assert.ok(refused.tools.some(t=>t.decision==='denied'));assert.equal((await list()).length,0);assert.ok(!fs.existsSync(path.join(root,'denied.txt')))
    pass('explicitly denied native tool request creates neither a file nor a version')
    directory=secondRoot;await act('folder');await verifyScope(owner,rec,prior.id);assert.equal((await list()).length,0)
    await act('logout');await act('login',other);directory=root;await act('folder')
    await verifyScope(owner,rec,prior.id);assert.equal((await list()).length,0)
    await act('logout');await act('login',key);await act('select',owner)
    assert.equal((await find('a.txt')).latestVersionId,latest.id);assert.ok(!(await find('two-pages.pdf')))
    pass('same-project second chat, separate project and different account reject stale handles and cannot open/export other versions; explicitly picked items expire on switch')
    const encrypted=fs.readFileSync(path.join(store,'sessions.dat'))
    for(const privateValue of [key,'P70_RETRACT_LATEST_ANSWER','P70_RETRACT_PRIVATE_NEW'])assert.ok(!encrypted.includes(Buffer.from(privateValue)))
    fs.writeFileSync(path.join(evidence,'checkpoint.json'),j({owner,profile,native:active().native.data.info.id,item:rec.id,v1:prior.id,v2:latest.id,turn:generated.turnId}))
    assert.equal(saves,2);assert.equal(network+external,0);assert.deepEqual(issues,[])
    report();console.log('P72 ARTIFACTS ACCEPTANCE OK');app.quit()
  }catch(error){report();console.error(error.stack);throw error}
}
