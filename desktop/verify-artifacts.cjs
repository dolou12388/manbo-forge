// Isolated development entry only. All model responses are the existing offline
// SDK transport; no production account, external URL, paid API or user file.
const assert=require('node:assert/strict')
const interactive=require('./verify-p772h-fixture.cjs')
const fs=require('node:fs'), path=require('node:path'),{pathToFileURL}=require('node:url')
const {dialog,shell,BrowserWindow,nativeImage}=require('electron')
module.exports=async h=>interactive.offscreen({win:h.win,js:q=>h.win.webContents.executeJavaScript(q)},()=>verify(h))
async function verify({win,db,store,action,update,state,app}){
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p72-artifacts','p72-artifacts-reopen'].includes(phase))
  assert.match(path.resolve(store),/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i)
  const evidence=store+'-evidence',root=store+'-workspace',secondRoot=store+'-second'
  fs.mkdirSync(evidence,{recursive:true});fs.mkdirSync(root,{recursive:true});fs.mkdirSync(secondRoot,{recursive:true})
  const key='offline-fixture-key',other='offline-fixture-key-B',model='fixture-retract-p70'
  let directory=root,chosen=null,saveAs=null,formatExports=0,picks=0,saves=0,network=0,external=0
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
    // High-DPI Windows may report an off-screen window's DIP client bounds
    // with a non-client inset. Calibrate the requested bounds to the factual
    // CSS viewport; do not relax the layout or pixel acceptance conditions.
    let targetW=w,targetH=h,actual
    for(let i=0;i<7;i++){
      win.setContentSize(targetW,targetH);await wait(180)
      actual=await js('({w:innerWidth,h:innerHeight})')
      if(Math.abs(actual.w-w)<=2&&Math.abs(actual.h-h)<=2)return
      targetW+=w-actual.w;targetH+=h-actual.h
    }
    throw Error('Unable to set truthful viewport '+j({w,h,actual,targetW,targetH}))
  }
  async function screenshot(name){
    const rect=await js('(()=>{const d=document.querySelector("#artifact-dock");const r=d.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,scroll:d.scrollWidth,client:d.clientWidth,dpr:devicePixelRatio}})()')
    assert.ok(rect.dpr>=1.45);assert.ok(rect.left>=-1&&rect.right<=rect.width+1&&rect.top>=-1&&rect.bottom<=rect.height+1&&rect.scroll<=rect.client+2,JSON.stringify(rect))
    // Hidden Win32 surfaces may return a correctly sized but *earlier* frame.
    // Capture from Chromium and reject frames not matching the live diff rows.
    const marks=await js('[...document.querySelectorAll("#artifact-diff [data-diff-kind]")].slice(0,2).map(e=>{const r=e.getBoundingClientRect(),rgb=getComputedStyle(e).backgroundColor.match(/\\d+/g).map(Number);return {x:r.left+5,y:r.top+r.height/2,rgb}})')
    assert.equal(marks.length,2);let good=false,bytes,observed
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    win.webContents.invalidate();await wait(200);await interactive.capture(win.webContents)
    for(let i=0;i<7&&!good;i++){
      win.webContents.invalidate();await wait(400)
      bytes=(await interactive.capture(win.webContents)).toPNG()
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
  const verifyLocalPage=()=>interactive.local({app,win,js,has,inner,value,choose,click,closeDock,openDock,until,wait,resize,act,evidence,pass})
  async function browserSetting(mode){
    await click('#interaction-shortcut');await click('#general-open')
    await choose('#browser-open-mode',mode);await until(()=>state().browserOpenMode===mode,'persisted browser settings action')
    await click('#settings-back');await until(async()=>!await has('dialog.preferences[open]'),'close preferences')
  }
  async function verifyReader(name){
    const text=()=>inner('#artifact-preview')
    if(name==='notes.md'){
      assert.ok(await has('.af-markdown h1'));assert.ok(await has('.af-markdown table'))
      assert.ok(!await has('.af-markdown a,.af-markdown img,.af-markdown script'))
      await click('#artifact-raw')
      await until(async()=>await has('.af-code')&&(await text()).includes('# Report 772'),'Markdown raw toggle')
      pass('Markdown table, inert remote links and raw toggle')
    }else if(name==='source.js'){
      assert.ok(await has('.af-token-keyword'));assert.ok(await has('.af-token-number'))
      assert.ok(await has('.af-code-line[data-line="1"]'))
      await click('.af-text-tools button')
      await until(()=>has('.af-code.af-text'),'code wrap toggle')
    }else if(['data.json','config.yaml','data.xml','local.toml'].includes(name)){
      await click('#artifact-tree')
      await until(()=>has('.af-tree details[open]'),'structured '+name)
      await click('.af-tree summary')
      await until(()=>has('.af-tree details:not([open])'),'collapsed '+name)
      await click('#artifact-raw');await until(()=>has('.af-code'),'return to source')
    }else if(name==='bad.json'||name==='unsafe.xml'){
      await click('#artifact-tree')
      await until(async()=>await has('.af-code')&&(await text()).includes('已显示原文'),'invalid configuration falls back to source')
      assert.ok(!await has('.af-tree'))
    }else if(name==='large.log'){
      assert.ok(await has('.af-segments'))
      await click('.af-segments button:last-child')
      await until(()=>has('.af-code-line[data-line="301"]'),'segment line continuity')
      await js('(()=>{const e=document.querySelector("#artifact-search");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"needle772");e.dispatchEvent(new Event("input",{bubbles:true}))})()')
      await until(async()=>await has('.af-code mark')&&(await text()).includes('1 / 2'),'first literal match')
      await click('[aria-label="下一处"]')
      await until(()=>has('.af-code-line[data-line="10002"] mark'),'match beyond 131072 characters')
      assert.equal(await inner('.af-code mark'),'needle772')
      await wait(450)
      const rect=await js('(()=>{const e=document.querySelector(".af-code mark"),r=e.getBoundingClientRect(),box=document.querySelector("#artifact-dock").getBoundingClientRect();return {x:Math.ceil(box.x),y:Math.ceil(box.y),width:Math.floor(box.width)-1,height:Math.floor(box.height)-1,shown:r.y>=box.y&&r.bottom<=box.bottom}})()')
      assert.ok(rect.shown);delete rect.shown
      const shot=await interactive.capture(win.webContents,rect)
      assert.ok(!shot.isEmpty())
      fs.writeFileSync(path.join(evidence,'04-segment-search.png'),shot.toPNG())
      await click('[aria-label="上一处"]')
      await until(()=>has('.af-code-line[data-line="1"] mark'),'previous match')
      pass('full-file query, segment navigation and exact line numbers past the old cutoff')
    }
  }
  async function verifyImage(name){
    const geometry=()=>js('(()=>{const img=document.querySelector(".af-image-frame img"),box=document.querySelector(".af-image-scroll"),r=img.getBoundingClientRect(),frame=img.parentNode.getBoundingClientRect();return {w:r.width,h:r.height,x:r.x-frame.x,y:r.y-frame.y,nw:img.naturalWidth,nh:img.naturalHeight,fit:box.scrollWidth<=box.clientWidth+1&&box.scrollHeight<=box.clientHeight+1,angle:img.style.transform}})()')
    await until(async()=>{const g=await geometry();return g.w>1&&g.h>1&&g.fit&&g.angle.includes('rotate(0deg)')},'initial image fit '+name)
    await choose('#artifact-image-zoom','200')
    const normal=await geometry()
    assert.ok(Math.abs(normal.w-normal.nw*2)<1&&Math.abs(normal.h-normal.nh*2)<1)
    await click('[aria-label="向右旋转"]')
    await until(async()=>{const g=await geometry();return Math.abs(g.w-normal.h)<1&&Math.abs(g.h-normal.w)<1&&Math.abs(g.x)<1&&Math.abs(g.y)<1},'rotated scroll bounds '+name)
    if(name==='shape.webp'){
      assert.equal((await geometry()).fit,false)
      await choose('#artifact-image-zoom','0')
      await until(async()=>{const g=await geometry();return g.fit&&g.angle.includes('rotate(90deg)')&&g.h>100},'portrait fit')
      await wait(350)
      const rect=await js('(()=>{const r=document.querySelector("#artifact-dock").getBoundingClientRect();return {x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width)-1,height:Math.floor(r.height)-1}})()')
      // A hidden Win32 surface can lag the DOM. Check the rotated sun and sky.
      const r=await js('(()=>{const {x,y,width,height}=document.querySelector(".af-image-frame img").getBoundingClientRect();return {x,y,width,height}})()')
      let verified
      for(let n=0;n<10&&!verified;n++){
        win.webContents.invalidate();await wait(400)
        const png=(await interactive.capture(win.webContents,rect)).toPNG()
        const img=nativeImage.createFromBuffer(png),{width,height}=img.getSize(),pixels=img.toBitmap()
        function matches(u,v,rgb){
          const x=Math.floor((r.x-rect.x+u*r.width)*width/rect.width)
          const y=Math.floor((r.y-rect.y+v*r.height)*height/rect.height)
          return rgb.every((c,i)=>Math.abs(pixels[4*(y*width+x)+2-i]-c)<20)
        }
        if(matches(.72,.75,[230,172,84])&&matches(.86,.2,[23,62,66]))verified=png
      }
      assert.ok(verified,'rotated WebP must be painted at verified coordinates')
      fs.writeFileSync(path.join(evidence,'06-rotated-webp.png'),verified)
    }
    await click('[aria-label="向左旋转"]')
    await until(async()=>(await geometry()).angle.includes('rotate(0deg)'),'inverse rotation')
    await click('[aria-label="向左旋转"]')
    await until(async()=>(await geometry()).angle.includes('rotate(270deg)'),'negative rotation')
    await click('.af-image-tools button:last-child')
    await until(async()=>{const g=await geometry();return g.fit&&g.angle.includes('rotate(0deg)')&&await value('#artifact-image-zoom')==='0'},'image reset')
    pass('Decoded, zoomed, rotated and reset '+name)
  }
  async function verifyReferenceFlow(){
    const name='review772.md',draft='# Review\nStatus: Draft',edited='# Review\nStatus: Reviewed'
    assert.equal((await send('P772_FLOW_SEED',1)).text,'P772_FLOW_READY')
    await openDock()
    const first=await find(name),v1=first.latestVersionId
    await choose('#artifact-file',first.id)
    const visible=async text=>(await inner('#artifact-preview')).includes(text)
    await until(()=>visible('Status: Draft'),'draft visible before referencing')
    await js('document.querySelector("textarea[aria-label=输入消息]").focus()')
    await fill('请将状态改为 Reviewed @review772')
    await js('(()=>{const e=document.querySelector("textarea[aria-label=输入消息]");e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("select",{bubbles:true}))})()')
    await until(()=>js('(()=>{const e=[...document.querySelectorAll(".prompt-option[data-prompt-option=file]")].find(b=>b.textContent.includes("review772.md"));if(!e)return false;e.click();return true})()'),'project reference picker')
    await until(async()=>(await inner('.reference-chip[data-reference-kind=file]')).includes(name),'file reference chip')
    const result=await send('P772_FLOW_EDIT 请将所引用文件的状态改为 Reviewed',1,async()=>{
      assert.equal(read(name),draft)
      assert.equal((await find(name)).latestVersionId,v1)
    })
    assert.equal(result.text,'P772_FLOW_UPDATED')
    const message=active().messages.at(-2)
    assert.ok(message.references.some(r=>r.kind==='file'&&r.detail===name))
    assert.ok(!await has('.reference-chip'));assert.equal(read(name),edited)
    const latest=await find(name),v2=latest.latestVersionId
    assert.equal(first.id,latest.id);assert.notEqual(v2,v1)
    assert.deepEqual(latest.versions.map(v=>v.id),[v2,v1])
    await until(async()=>await value('#artifact-version')===v2&&await visible('Status: Reviewed'),'open dock follows updated reference without reselection')
    const checks='[data-run="'+result.turnId+'"] .delivery-checks'
    if(!await has(checks+'[open]'))await click(checks+' summary')
    await until(async()=>(await inner(checks)).includes('预览已显示'),'dock rendering receipt for updated version')
    assert.ok((await inner(checks)).includes('待用户确认'))
    await click('#artifact-compare');await choose('#artifact-base',v1)
    await until(async()=>(await inner('#artifact-diff [data-diff-kind=remove]')).includes('Draft')&&(await inner('#artifact-diff [data-diff-kind=add]')).includes('Reviewed'),'changed lines across turns')
    await click('#artifact-compare');await choose('#artifact-version',v1)
    await until(()=>visible('Status: Draft'),'reference history still readable')
    saveAs=path.join(evidence,'review772-before.md')
    await click('#artifact-export');await until(()=>fs.existsSync(saveAs),'export referenced file prior version')
    assert.equal(fs.readFileSync(saveAs,'utf8'),draft);assert.equal(read(name),edited)
    saveAs=null
    await closeDock()
    pass('Project picker -> reviewed reference in SDK -> approved edit -> automatic version refresh -> diff -> original export')
  }
  async function verifyRejectedFiles(){
    // A synthetic blank 72 pt page generated once with PyMuPDF AES-256.
    // Only the encrypted document is retained. No password or runtime dependency.
    const encrypted=Buffer.from('JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjguNgoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFIvSW5mbzw8L1Byb2R1Y2VyPDQ2MzQzN0MxODFCMjkwQ0JGOEJBNjQ3MjcwRTUxRDQxNEEyNTM1ODc1MkY4M0Y3NDcxQkE1N0UwRDI1OUE5Nzc+Pj4+PgplbmRvYmoKCjIgMCBvYmoKPDwvVHlwZS9QYWdlcy9Db3VudCAxL0tpZHNbNCAwIFJdPj4KZW5kb2JqCgozIDAgb2JqCjw8Pj4KZW5kb2JqCgo0IDAgb2JqCjw8L1R5cGUvUGFnZS9NZWRpYUJveFswIDAgNzIgNzJdL1JvdGF0ZSAwL1Jlc291cmNlcyAzIDAgUi9QYXJlbnQgMiAwIFI+PgplbmRvYmoKCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDA0MiAwMDAwMCBuIAowMDAwMDAwMTcyIDAwMDAwIG4gCjAwMDAwMDAyMjQgMDAwMDAgbiAKMDAwMDAwMDI0NSAwMDAwMCBuIAoKdHJhaWxlcgo8PC9TaXplIDUvUm9vdCAxIDAgUi9JRFs8QzM4Q0MyQTQ1NUMzOTBDMzlDMTNDMkJFQzM5MDZBQzM+PDgzQjUzODQyMkZBMDI4Q0RENTg4OTQ1QUE0NDE3NTlCPl0vRW5jcnlwdDw8L0ZpbHRlci9TdGFuZGFyZC9SIDYvViA1L0xlbmd0aCAyNTYvUCAtNC9FbmNyeXB0TWV0YWRhdGEgdHJ1ZS9TdG1GL1N0ZENGL1N0ckYvU3RkQ0YvQ0Y8PC9TdGRDRjw8L0F1dGhFdmVudC9Eb2NPcGVuL0NGTS9BRVNWMy9MZW5ndGggMzI+Pj4+L088RDdBMTUzMkMwMjI1NUFFRTRGQUY4RkI2MzYyRDQxRkNFM0M4MENEM0JBMjVEMEQ1N0ExMkZFNEQwNDE2MDRCOTIxNTdDREVFOEUxMDU0ODI4RjYyQ0E3QkQ2M0E3QzdBPi9VPEJGRTFFRDk0RUFCM0ZFQ0E1RTUzQ0JDNzMwREVGMkE1REUwOERGRTIyQjY1NkJBMjg2MEYxN0YwRjcxQTRGNTYwNTg4NzIwNTE1RjhCQkIxN0VGRUFFMEQ3NzY3NDE1Rj4vT0U8NUUyNTA5QjhCOUNFMENFNkY0QkU0ODk1Q0Y1QzExRUMxMDMyQUJDMEM1QjRCRTBBNUUwMDAzQTEzMzVDNUQzMz4vVUU8MTU0REVCQzVCMjI0QkU5OTdCMTkxNzgwMzkyQTM5Mjc5MDc1MkUzNTAzQjk2NURBRTI4Qjk3Mjk5RERGQzlENT4vUGVybXM8NjQ5RDczMTU1MEFFQTA3ODZDRTUwOEVBNjYyRkU2QUI+Pj4+PgpzdGFydHhyZWYKMzM0CiUlRU9GCg==','base64')
    const before=saves
    for(const [name,bytes] of [
      ['broken.png',Buffer.from([137,80,78,71,13,10,26,10])],
      ['mismatch.jpg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
      ['broken.docx',Buffer.from([80,75,3,4,0])],
      ['protected.pdf',encrypted]
    ]){
      chosen=path.join(root,name);fs.writeFileSync(chosen,bytes)
      const picked=await artifact('pick',db.active)
      assert.ok(picked.selectedId,name)
      const item=await find(name),args=[db.active,item.id,item.latestVersionId]
      for(const op of ['preview','export']){
        const result=await artifact(op,...args)
        denied(result)
        assert.ok(!result.preview&&!result.error.includes(root))
        if(name==='protected.pdf')assert.match(result.error,/密码/)
      }
      assert.deepEqual(fs.readFileSync(chosen),bytes)
    }
    assert.equal(saves,before)
    chosen=path.join(root,'oversize.txt')
    fs.writeFileSync(chosen,Buffer.alloc(2*1024*1024+1,65))
    denied(await artifact('pick',db.active))
    assert.ok(!await find('oversize.txt'))
    pass('Truncated PNG and DOCX, disguised SVG, password-protected PDF and oversize text fail closed before export')
    chosen=path.join(root,'locked.txt')
    fs.writeFileSync(chosen,'Lock 772')
    const picked=await artifact('pick',db.active)
    const item=await find('locked.txt'),args=[db.active,picked.selectedId,item.latestVersionId]
    const helper=require('node:child_process').spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop';$file=[IO.File]::Open($env:MANBO_LOCK_FIXTURE,'Open','Read','None');try{[Console]::WriteLine('ready');[Console]::ReadLine()|Out-Null}finally{$file.Dispose()}"],
      {windowsHide:true,env:{SystemRoot:process.env.SystemRoot,MANBO_LOCK_FIXTURE:chosen}})
    let ready=false,failed=false
    helper.stdout.on('data',b=>{if(b.toString().includes('ready'))ready=true})
    helper.on('error',()=>{failed=true})
    try{
      await until(()=>failed||ready||helper.exitCode!==null,'exclusive Windows file handle')
      assert.ok(ready&&!failed)
      assert.throws(()=>fs.readFileSync(chosen))
      denied(await artifact('preview',...args))
      denied(await artifact('export',...args))
      denied(await artifact('pick',db.active))
      assert.equal(saves,before)
    }finally{helper.stdin.end('\n')}
    await until(()=>helper.exitCode===0,'released exclusive Windows file handle')
    assert.equal((await artifact('preview',...args)).preview.text,'Lock 772')
    chosen=null
    pass('Windows exclusive lock blocks pick, preview and export; the same unchanged version reads again after release')
  }
  async function verifyFormats(){
    const base=path.dirname(__dirname)
    const {pdfFixture,zipFixture,records}=await import(pathToFileURL(path.join(base,'desktop/attachments/document-fixtures.mjs')).href)
    const {syntheticPair}=await import(pathToFileURL(path.join(base,'scripts/p681-fixture-image.mjs')).href)
    const webp=await js(`(()=>{
      const c=document.createElement('canvas');c.width=720;c.height=480
      const g=c.getContext('2d');g.fillStyle='#173e42';g.fillRect(0,0,720,480)
      g.fillStyle='#e6ac54';g.beginPath();g.arc(540,134,78,0,Math.PI*2);g.fill()
      for(let i=0;i<3;i++){
        g.fillStyle=['#477b77','#89b6a0','#e5dfbf'][i]
        g.beginPath();g.moveTo(0,210+i*75);g.bezierCurveTo(200,90+i*90,430,440+i*40,720,190+i*90)
        g.lineTo(720,480);g.lineTo(0,480);g.fill()
      }
      return c.toDataURL('image/webp')
    })()`)
    assert.ok(webp.startsWith('data:image/webp;base64,'))
    interactive.assets(root,syntheticPair()[0])
    const rows=[
      ['notes.md','# Report 772\n\n|Name|Value|\n|---|---|\n|First|42|\n\n[local](file:///never) ![remote](https://blocked.invalid/image)','text','Report 772'],
      ['plain.txt','Text 772','text','Text 772'],
      ['run.log','Log 772','text','Log 772'],
      ['table.csv','id,item\n1,"CSV772, value"\n2,"two\nlines"','text','CSV772'],
      ['table.tsv','id\titem\n1\tTSV772','text','TSV772'],
      ['data.json','{"key":"JSON772"}','code','JSON772'],
      ['config.yaml','name: YAML772','code','YAML772'],
      ['data.xml','<root>XML772</root>','code','XML772'],
      ['local.toml','key = "TOML772"','code','TOML772'],
      ['large.log','needle772\n'+'long fixture row 772\n'.repeat(10000)+'needle772','text','needle772'],
      ['bad.json','{"invalid772":NaN}','code','invalid772'],
      ['unsafe.xml','<!DOCTYPE x [<!ENTITY ext SYSTEM "file:///never">]><x>&ext;</x>','code','DOCTYPE'],
      ['source.js','const example72 = 12;','code','example72'],
      [interactive.workbench,interactive.html,'html'],
      ['works.docx',zipFixture(records.docx().map(([k,v])=>[k,v.replace('</w:body>','<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 772</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body>')])),'document','Table cell'],
      ['sheet.xlsx',zipFixture(records.xlsx()),'document','Shared 中文'],
      ['deck.pptx',zipFixture(records.pptx()),'document','Slide A'],
      ['shape.png',syntheticPair()[0],'image'],
      ['shape.jpg',nativeImage.createFromBuffer(syntheticPair()[0]).toJPEG(90),'image'],
      ['shape.webp',Buffer.from(webp.split(',')[1],'base64'),'image'],
      ['two-pages.pdf',pdfFixture(),'pdf'],
    ]
    for(const [name,bytes,kind,sentinel] of rows){
      fs.writeFileSync(path.join(root,name),bytes);const before=picks
      chosen=path.join(root,name);await click('#artifact-pick')
      await until(()=>picks===before+1,'explicit native file picker '+name)
      await until(()=>find(name),'selected local file '+name)
      const rec=await find(name)
      await choose('#artifact-file',rec.id)
      if(kind!=='html')await until(()=>js('!!document.querySelector("#artifact-preview[data-artifact-kind='+kind+'],#artifact-preview [data-artifact-kind='+kind+']")'),'actual '+kind+' preview')
      if(sentinel)await until(async()=>(await inner('#artifact-preview')).includes(sentinel),'visible projected content '+name)
      if(kind==='image'||kind==='pdf')await until(()=>visibleImage(),'decoded surface '+name)
      if(kind==='image')await verifyImage(name)
      if(kind==='html')await verifyLocalPage()
      if(kind==='text'||kind==='code')await verifyReader(name)
      if(name==='table.csv'||name==='table.tsv'){
        assert.equal(await inner('.af-grid tbody tr:nth-child(2) td:last-child'),name==='table.csv'?'CSV772, value':'TSV772')
        if(name==='table.csv')assert.equal(await inner('.af-grid tbody tr:nth-child(3) td:last-child'),'two\nlines')
        await click('#artifact-raw');await until(()=>has('.af-code'),'delimited raw')
        await click('#artifact-grid');await until(()=>has('.af-grid td'),'delimited grid')
      }
      if(['works.docx','deck.pptx','sheet.xlsx'].includes(name)){
        if(name==='sheet.xlsx'){
          assert.ok((await inner('.af-grid')).includes('缓存值: 5'))
          await wait(350)
          const rect=await js('(()=>{const r=document.querySelector("#artifact-dock").getBoundingClientRect();return {x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width)-1,height:Math.floor(r.height)-1}})()')
          fs.writeFileSync(path.join(evidence,'05-sheet.png'),(await interactive.capture(win.webContents,rect)).toPNG())
        }
        await choose('#artifact-section','1')
        const expected=name==='works.docx'?'Second paragraph':name==='deck.pptx'?'Line B':'Second Sheet'
        await until(async()=>(await inner('#artifact-preview')).includes(expected),'second section '+name)
        assert.ok(!(await inner('#artifact-preview')).includes(sentinel))
        await click('.af-office-reader button:first-child')
        await until(async()=>(await inner('#artifact-preview')).includes(sentinel),'previous section '+name)
        pass('Section navigation '+name)
      }
      saveAs=path.join(evidence,'export-'+name)
      const exported=await artifact('export',db.active,rec.id,rec.latestVersionId)
      assert.ok(exported?.ok,name+' export failed: '+exported?.error)
      assert.deepEqual(fs.readFileSync(saveAs),Buffer.from(bytes))
      formatExports++
      saveAs=null
      if(kind==='pdf'){
        const first=await visibleImage()
        await choose('#artifact-zoom','150')
        await until(()=>js('document.querySelector(".af-pdf img").clientWidth>document.querySelector(".af-body").clientWidth'),'PDF zoom')
        await js('(()=>{const e=document.querySelector(".af-pdf-tools input");e.value="2";e.form.requestSubmit()})()')
        await until(async()=>{const next=await visibleImage();return next&&next!==first},'genuine different page raster')
        await click('#artifact-page-prev');await until(async()=>await visibleImage()===first,'correct cached first page')
        assert.equal(await value('#artifact-zoom'),'150')
        await choose('#artifact-zoom','100')
        await click('#artifact-page-next');await until(async()=>{const next=await visibleImage();return next&&next!==first},'PDF next')
        pass('PDF jump, zoom persistence and both page directions')
      }
    }
    chosen=null;const before=picks,size=(await list()).length;await click('#artifact-pick')
    await until(()=>picks===before+1,'cancel native chooser');await wait(200)
    assert.equal((await list()).length,size)
    pass('Rendered and byte-verified exports for '+formatExports+' selected files: '+rows.map(r=>r[0]).join(', '))
  }
  try{
    if(phase==='p72-artifacts-reopen'){
      const r=JSON.parse(fs.readFileSync(path.join(evidence,'checkpoint.json'),'utf8'))
      assert.equal(state().browserOpenMode,'system','system-browser preference survives cold restart');await browserSetting('embedded')
      assert.equal(db.active,r.owner);assert.equal(db.profile,r.profile);assert.equal(active().native?.data?.info?.id,r.native)
      assert.equal(state().tasks.length,0);assert.equal(picks+saves+network,0)
      await openDock()
      const log=active().messages.find(m=>m.role==='assistant'&&m.turnId===r.turn).runEvents
      assert.deepEqual(log,r.events)
      assert.equal(log.rows.filter(row=>row[0]==='allow').length,4)
      assert.equal(log.rows.filter(row=>row[0]==='received').length,3)
      assert.ok(!JSON.stringify(log).includes('a.txt'))
      assert.ok(!state().sessions.find(x=>x.id===db.active).messages.some(m=>m.runEvents))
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
      await send('P70_RETRACT_CHANGE',4)
      await openDock()
      const restored=await find('a.txt'),[newer,older]=restored.versions
      await choose('#artifact-file',restored.id);await choose('#artifact-version',older.id)
      let confirmations=0,mode='cancel'
      dialog.showMessageBox=async(_parent,opts)=>{
        assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0)
        assert.ok(opts.detail.includes(path.join(root,'a.txt')))
        confirmations++
        if(mode==='race')fs.writeFileSync(path.join(root,'a.txt'),'external')
        return {response:mode==='cancel'?0:1}
      }
      await click('#artifact-restore')
      await until(()=>confirmations===1,'cancel restore');assert.equal(read('a.txt'),'A2')
      mode='allow'
      await click('#artifact-restore')
      await until(()=>read('a.txt')==='A1','explicit snapshot restore')
      assert.equal(confirmations,2)
      await choose('#artifact-version',newer.id)
      await click('#artifact-restore')
      await until(()=>read('a.txt')==='A2','restore newer snapshot')
      mode='race'
      denied(await artifact('restore',db.active,restored.id,older.id))
      assert.equal(read('a.txt'),'external')
      denied(await artifact('restore',db.active,restored.id,older.id))
      assert.equal(confirmations,4);assert.equal(read('a.txt'),'external')
      pass('cancel, restore A1 and A2, block concurrent and untracked edits')
      await closeDock()
      const generatedHtml=await send('P772_DELIVERY_HTML',1)
      const reportName='交付 预览 (1).html',htmlItem=await find(reportName)
      assert.equal(generatedHtml.text,'P772_DELIVERY_HTML_OK')
      await interactive.card({generatedHtml,update,turn:generatedHtml.turnId,rec:htmlItem,name:reportName,win,js,has,inner,value,choose,click,closeDock,until,wait,root,pass,evidence,app,act,state})
      await verifyReferenceFlow()
      await verifyRejectedFiles()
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
    await closeDock()
    const historyLink='[data-delivery-version="'+prior.id+'"]'
    await until(()=>has(historyLink),'version-bound export card')
    await click(historyLink)
    const historyWindow=await verifyDetached('A1')
    assert.equal(read('a.txt'),'A2')
    historyWindow.close();await until(()=>secondary().length===0,'history window closed')
    await openDock()
    pass('export card reopens original A1 without replacing A2')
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
    fs.writeFileSync(path.join(evidence,'checkpoint.json'),j({owner,profile,native:active().native.data.info.id,item:rec.id,v1:prior.id,v2:latest.id,turn:generated.turnId,events:generated.runEvents}))
    assert.equal(saves,2+formatExports);assert.equal(network+external,0);assert.deepEqual(issues,[])
    assert.equal(state().browserOpenMode,'embedded','clean profile defaults to embedded');await browserSetting('system')
    report();console.log('P72 ARTIFACTS ACCEPTANCE OK');app.quit()
  }catch(error){report();console.error(error.stack);throw error}
}
