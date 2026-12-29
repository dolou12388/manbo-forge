// Standalone isolated Electron/SDK integration fixture. Never import user files or
// speak to a real provider. UI actions use the production preload and React composer.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto')
const {shell,dialog}=require('electron')
const sha=b=>createHash('sha256').update(b).digest('hex')
module.exports=async({win,db,store,action,update,state,app})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const phase=process.env.MANBO_V6_TEST_PHASE
  assert.ok(['p681','p681-reopen'].includes(phase))
  const key='offline-fixture-key',account='mba_'+('71'.repeat(26))
  const model='fixture-vision-p681-main',other='fixture-vision-p681-helper',rejected='fixture-vision-p681-reject',unsupported='fixture-vision-p681-textonly'
  const issued={access_token:account,refresh_token:'72'.repeat(26),expires_in:1800,user_id:71,username:'fixture-71'}
  const root=path.join(path.dirname(store),path.basename(store)+'-workspace')
  const modelRequests=[],external=[]
  const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
  shell.openExternal=async u=>{external.push(u);assert.equal(u,'https://manbo.cloud/api/agent/authorize')}
  dialog.showOpenDialog=async(_win,opts)=>{assert.ok(opts.properties.includes('openDirectory'));return {filePaths:[root]}}
  global.fetch=async(url,opt)=>{
    const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(opt.redirect,'error')
    const auth=opt.headers.Authorization
    if(u.pathname==='/v1/models'){
      assert.ok(auth==='Bearer '+key||auth==='Bearer '+account)
      return Response.json({success:true,data:[{id:model},{id:other,input_modalities:['text','image']},{id:rejected,input_modalities:['text','image']},{id:unsupported,input_modalities:['text']},{id:'fixture-doc-reference',input_modalities:['text']}]})
    }
    if(u.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(u.pathname==='/api/agent/exchange')return Response.json(issued)
    if(u.pathname==='/api/agent/revoke')return Response.json({revoked:true})
    if(u.pathname==='/v1/chat/completions'){
      const body=JSON.parse(opt.body);assert.equal(body.stream,false,'only title uses main fetch');assert.ok(!/data:image\/|image_url|[A-Za-z0-9+/]{140}/.test(JSON.stringify(body)),'title material is textual')
      modelRequests.push('title');return Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"合成界面检查"}'}}]})
    }
    throw Error('Unexpected offline main endpoint')
  }
  win.webContents.setBackgroundThrottling(false)
  const js=code=>win.webContents.executeJavaScript(code)
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const session=()=>db.sessions.find(s=>s.id===db.active), answer=()=>session()?.messages?.at(-1)
  const report={phase,checks:[],network:'intercepted-only'}
  const pass=s=>{report.checks.push(s);console.log('P681 PASS '+s)}
  const writeReport=()=>fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))
  async function until(check,label,limit=75000){
    const end=Date.now()+limit
    while(Date.now()<end){if(await check())return;await wait(80)}
    throw Error('P681 timeout: '+label+'; run='+answer()?.runState+'; pending='+!!state().approval+'; notice='+String(answer()?.error||'').slice(0,100))
  }
  async function ui(selector){await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+') && !document.querySelector('+JSON.stringify(selector)+').disabled'), 'click '+selector);await js('document.querySelector('+JSON.stringify(selector)+').click()')}
  async function textValue(text){await until(()=>js('!!document.querySelector("textarea")'),'has composer');await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()')}
  async function call(name,...args){return js('window.manbo.images['+JSON.stringify(name)+']('+args.map(a=>JSON.stringify(a)).join(',')+')')}
  async function ok(r){assert.ok(!r?.error,r?.error||'image action failed');return r}
  const draft=()=>state().imageDraft||[]
  const docDraft=()=>state().documentDraft||[]
  const dc=async(name,...args)=>js('window.manbo.documents['+JSON.stringify(name)+']('+args.map(a=>JSON.stringify(a)).join(',')+')')
  const ids=()=>draft().map(x=>x.id)
  async function submitText(text){
    const count=session().messages.length
    await textValue(text);await ui('#send')
    await until(()=>session().messages.length>count,'sender admitted')
  }
  async function settled(text){
    await until(()=>!state().busy&&!state().tasks?.length,'end turn')
    assert.equal(answer()?.runState,'succeeded',answer()?.error||'turn did not succeed');assert.equal(answer()?.text,text)
    assert.ok(session().native?.data?.messages?.length,'native checkpoint')
    assert.ok(!/data:image\/(?:png|jpeg|webp);base64,/.test(JSON.stringify(session().native)),'no inline native payload')
  }
  const apply=async(type,v)=>{await action(type,v);update()}
  const fresh=async(m=model)=>{await apply('newChat');await apply('model',m);await until(()=>js('!!document.querySelector("textarea")'),'composer available');return db.active}
  async function drops(kind,arr,target=".composer"){
    if(kind==='drop')await until(()=>js('!!document.querySelector('+JSON.stringify(target)+')&&document.querySelector(".conversation-stage")?.dataset.dropSession==='+JSON.stringify(db.active)),'active conversation drop surface')
    const data=arr.map(b=>b.toString('base64'))
    const code='(()=>{const dt=new DataTransfer();for(const b of '+JSON.stringify(data)+'){dt.items.add(new File([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],"reference.png",{type:"image/png"}))}; const inp=document.querySelector("#image-picker"); const cmp=document.querySelector('+JSON.stringify(target)+');const txt=document.querySelector("textarea");'
      +(kind==='picker'?'inp.files=dt.files;inp.dispatchEvent(new Event("change",{bubbles:true}));':kind==='paste'?'const ev=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(ev,"clipboardData",{value:dt});txt.dispatchEvent(ev);':'cmp.dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true,cancelable:true}));')+'})()'
    await js(code)
  }
  async function bytesFor(id){const v=await call('preview',db.active,id,true);assert.ok(!v?.error,v?.error);return Buffer.from(Object.values(v.bytes))}
  function privacy(){
    const st=JSON.stringify(state())
    assert.ok(!st.includes('data:image/')&&!st.includes(account)&&!st.includes(key),'renderer state only has redacted references')
    const src=JSON.stringify(session().native||{})
    assert.ok(!src.includes('WIRE-PIXEL-CONTENT')&&!src.includes('image_url')&&!src.includes('data:image/'),'no image in runtime checkpoint')
    const record=fs.readFileSync(path.join(store,'sessions.dat'));assert.ok(!record.includes(Buffer.from('P681_EDIT'))&&!record.includes(Buffer.from(key)),'encrypted sessions')
  }
  if(phase==='p681-reopen'&&process.env.MANBO_P681_LARGE_IMAGE_FIXTURE==='1'){
    const rec=JSON.parse(fs.readFileSync(path.join(evidence,'large-image-resume.json'),'utf8'))
    assert.equal(db.active,rec.session)
    assert.deepEqual(docDraft().map(r=>r.id),[rec.id]);assert.equal(draft().length,0)
    assert.ok(session().messages.some(m=>m.role==='user'&&m.documents?.some(r=>r.id===rec.id)))
    const p=await ok(await dc('preview',db.active,rec.id))
    assert.equal(p.sections.length,0)
    const serialized=JSON.stringify(session().native)
    assert.ok(!serialized.includes('localPath')&&!serialized.includes('中文 路径')&&!serialized.includes('data:image/'))
    assert.ok(!JSON.stringify(state()).includes('中文 路径'),'raw selected path absent from renderer')
    await ok(await dc('draft',db.active,[]))
    await submitText('FORGE_REFERENCE_FOLLOWUP');await settled('FORGE_REFERENCE_FOLLOWUP_OK')
    const file=path.join(root,'中文 路径','测试图片.png')
    assert.equal(sha(fs.readFileSync(file)),rec.checksum)
    fs.unlinkSync(file) // only the fixture we generated and identified
    console.log('P681 LARGE IMAGE REOPEN ACCEPTANCE OK');app.quit();return
  }
  if(phase==='p681-reopen'){
    const rec=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
    // Main must restore the encrypted profile, history and pending attachments before this probe.
    assert.equal(db.active,rec.id);assert.deepEqual(ids(),rec.pending)
    const hist=session().messages.find(m=>m.turnId===rec.turn&&m.role==='user')
    assert.deepEqual(hist?.attachments?.map(i=>i.id),rec.hist);privacy()
    assert.equal(sha(await bytesFor(rec.hist[0])),rec.hash)
    assert.ok(!state().tasks.length&&!state().busy)
    await ok(await call('draft',db.active,[]));await submitText('P681_REOPEN text only after cold restart');await settled('P681_TEXT_ONLY_OK')
    pass('encrypted history and draft recover; next text turn has no old files at provider')
    writeReport();console.log('P681 REOPEN ACCEPTANCE OK');app.quit();return
  }
  assert.equal(db.key,'','new isolated identity')
  fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,'view.txt'),'P681_SOURCE_BLUE\n')
  await apply('login',key);await apply('folder');await apply('model',model)
  await apply('renameProject',{id:session().projectId,name:'界面验收示例'});await apply('autoSessionTitles',true)
  assert.equal(state().autoSessionTitles,true,'explicitly exercise title privacy when enabled')
  // No file/paste operations touch the OS clipboard or user-selected directories.
  const mod=await import(require('node:url').pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
  const pair=mod.syntheticPair()
  await until(()=>js('!!document.querySelector("#image-picker")'),'image picker')
  // Disk-backed paths use Chromium's native File loader. No typing into or
  // opening the system file picker; these are disposable fixtures only.
  async function diskNames(pixels){
    const dir=path.join(root,'回归 图片 🦊');fs.mkdirSync(dir,{recursive:true})
    const dbg=win.webContents.debugger;dbg.attach('1.3')
    const hashes=[]
    try{
      const doc=await dbg.sendCommand('DOM.getDocument')
      const {nodeId}=await dbg.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#image-picker'})
      assert.ok(nodeId)
      for(const [name,method] of [['control.png','picker'],['验收图.png','picker'],['预算 表 🦊.PNG','drop']]){
        const file=path.join(dir,name);fs.writeFileSync(file,pixels)
        assert.equal(sha(fs.readFileSync(file)),sha(pixels))
        if(method==='picker'){
          await dbg.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]})
        }else{
          const pos=await js('(()=>{const e=document.querySelector("textarea");const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
          for(const type of ['dragEnter','dragOver','drop'])await dbg.sendCommand('Input.dispatchDragEvent',{type,...pos,data:{items:[],files:[file],dragOperationsMask:1}})
        }
        await until(()=>draft().length===1,'disk '+method+' import '+name,10000)
        await until(()=>js('!!document.querySelector(".mf-draft-images .mf-local-image.ready canvas")'),'disk thumbnail '+name,10000)
        hashes.push(sha(await bytesFor(ids()[0])))
        await ok(await call('draft',db.active,[]))
        await until(()=>js('!document.querySelector(".mf-draft-images .mf-thumb")'),'clear disk fixture')
        pass('same PNG from disk: '+method+' '+name+' in Chinese path, draft + pixel preview verified')
      }
      assert.equal(new Set(hashes).size,1,'file names/paths do not change normalized pixels')
      const file=path.join(dir,'确实已坏.png'),damaged=Buffer.from(pixels);damaged[damaged.length-1]^=1;fs.writeFileSync(file,damaged)
      await dbg.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]})
      await until(()=>js('document.body.innerText.includes("损坏")'),'genuine CRC failure is visible',10000)
      assert.equal(draft().length,0);pass('corrupt Chinese-named file stays rejected')
      const wrong=path.join(dir,'扩展名错了.jpg');fs.writeFileSync(wrong,pixels)
      await dbg.sendCommand('DOM.setFileInputFiles',{nodeId,files:[wrong]})
      await until(()=>js('document.body.innerText.includes("图片标为 JPEG，文件头为 PNG")'),'explicit type mismatch instead of generic corruption',10000)
      assert.equal(draft().length,0);pass('incorrect extension produces distinct actionable rejection')
    }finally{dbg.detach()}
  }
  if(process.env.MANBO_P681_LARGE_IMAGE_FIXTURE==='1'){
    const {deflateSync,crc32}=require('node:zlib'),{nativeImage}=require('electron')
    // Synthetic, genuinely decodable uncompressed RGB PNG (not an appended/padded
    // file pretending to be an image). Decimal MB and binary MiB are distinct.
    function makeLargePng(width,height){
      const row=Buffer.alloc(1+width*3)
      for(let x=0;x<width;x++){row[1+3*x]=x%256;row[2+3*x]=((x>>3)+99)%256;row[3+3*x]=137}
      const raw=Buffer.alloc(row.length*height)
      for(let i=0;i<height;i++)row.copy(raw,i*row.length)
      const chunk=(kind,data)=>{
        const k=Buffer.from(kind),n=Buffer.alloc(4),c=Buffer.alloc(4)
        n.writeUInt32BE(data.length);c.writeUInt32BE(crc32(Buffer.concat([k,data])))
        return Buffer.concat([n,k,data,c])
      }
      const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2
      const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw,{level:0})),chunk('IEND',Buffer.alloc(0))])
      assert.deepEqual(nativeImage.createFromBuffer(png).getSize(),{width,height},'independent native decoder validates actual dimensions')
      return png
    }
    const dbg=win.webContents.debugger;dbg.attach('1.3')
    try{
      const doc=await dbg.sendCommand('DOM.getDocument')
      const {nodeId}=await dbg.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#image-picker'})
      const paths=[['ascii','sample.png'],['中文 路径','测试图片.png']]
      // Without a physical selected file (clipboard), oversized bytes must
      // never get written into a temporary file or sent as a document.
      await js('(()=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(20*1024*1024+1)],"粘贴图片.png",{type:"image/png"}));const ev=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(ev,"clipboardData",{value:dt});document.querySelector("textarea").dispatchEvent(ev)})()')
      await until(()=>js('document.body.innerText.includes("超过单张 20 MiB，无法直接作为视觉输入")'),'oversize clipboard reports native file requirement',15000)
      assert.equal(docDraft().length,0);assert.equal(draft().length,0)
      await ui('.mf-document-note.warn button')
      await until(()=>js('!document.querySelector(".mf-document-note.warn")'),'clipboard message dismissed')
      let keep=null
      for(const [width,height,shouldPass] of [[2800,2400,true],[3200,2400,false]]){
        const pixels=makeLargePng(width,height)
        assert.ok(pixels.length>20000000&&(pixels.length<=20*1024*1024)===shouldPass)
        const checksum=sha(pixels),previews=[]
        for(const [dirname,basename] of paths){
          const dir=path.join(root,dirname);fs.mkdirSync(dir,{recursive:true})
          const file=path.join(dir,basename);fs.writeFileSync(file,pixels)
          const retain=!shouldPass&&dirname==='中文 路径'
          try{
            assert.equal(sha(fs.readFileSync(file)),checksum)
            for(const method of ['picker','drop']){
              if(await js('!!document.querySelector(".mf-image-note.warn button")')){
                await ui('.mf-image-note.warn button')
                await until(()=>js('!document.querySelector(".mf-image-note.warn")'),'previous error cleared')
              }
              assert.equal(await js('document.body.innerText.includes("超过单张 20 MiB")'),false)
              if(method==='picker')await dbg.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]})
              else{
                const pos=await js('(()=>{const r=document.querySelector("textarea").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
                for(const type of ['dragEnter','dragOver','drop'])await dbg.sendCommand('Input.dispatchDragEvent',{type,...pos,data:{items:[],files:[file],dragOperationsMask:1}})
              }
              if(shouldPass){
                await until(()=>draft().length===1,'large '+method+' imported '+basename,45000)
                await until(()=>js('!!document.querySelector(".mf-draft-images .mf-local-image.ready canvas")'),'large thumbnail '+basename,20000)
                const ref=draft()[0]
                assert.equal(ref.rawBytes,pixels.length);assert.ok(Math.max(ref.width,ref.height)<=2048)
                const preview=await bytesFor(ref.id);previews.push(sha(preview))
                await ok(await call('draft',db.active,[]))
                await until(()=>js('!document.querySelector(".mf-draft-images .mf-thumb")'),'large draft cleared')
              }else{
                await until(()=>docDraft().length===1,'large image native reference '+method+' '+basename,45000)
                assert.equal(draft().length,0)
                const ref=docDraft()[0];assert.equal(ref.name,basename);assert.equal(ref.rawBytes,pixels.length)
                assert.equal(ref.kind,'file');assert.equal(ref.localReference,true);assert.equal(ref.chars,0)
                await until(()=>js('document.body.innerText.includes("未作为视觉输入")'),'distinct native reference card')
                const p=await ok(await dc('preview',db.active,ref.id))
                assert.equal(p.sections.length,0);assert.ok(p.warnings.some(w=>w.includes('未验证图像内容、未解码或上传')))
                assert.ok(!JSON.stringify(state()).includes('中文 路径'),'filename/size only in renderer, not selected path')
                if(retain&&method==='drop'){keep={session:db.active,id:ref.id,checksum};}
                else{await ok(await dc('draft',db.active,[]));await until(()=>js('!document.querySelector(".mf-draft-documents .mf-doc-card")'),'reference cleared')}
                assert.equal(await js('document.body.innerText.includes("图片格式损坏")'),false)
              }
              console.log('P681 LARGE '+method+' '+(dirname==='ascii'?'ASCII':'Unicode')+' '+pixels.length+' B '+width+'x'+height+' sha256='+checksum+' -> '+(shouldPass?'thumbnail and normalized bytes OK':'metadata-only native reference (not visual input)'))
            }
          }finally{if(!retain||!keep)fs.unlinkSync(file)}
        }
        if(shouldPass)assert.equal(new Set(previews).size,1,'same original bytes, identical normalized preview')
      }
      assert.ok(keep&&docDraft().length===1)
      await apply('model','fixture-doc-reference')
      await submitText('FORGE_LARGE_IMAGE_REFERENCE_ACCEPT')
      await settled('FORGE_LARGE_IMAGE_REFERENCE_OK')
      const hist=session().messages.find(m=>m.role==='user'&&m.documents?.some(r=>r.id===keep.id))
      assert.ok(hist&&!hist.attachments?.length);assert.ok(!JSON.stringify(session().native).includes('localPath'))
      const owner=db.active;await fresh('fixture-doc-reference')
      assert.ok((await dc('preview',db.active,keep.id)).error,'native reference inaccessible from another chat')
      await apply('select',owner)
      await ok(await dc('reuse',db.active,hist.turnId,keep.id))
      assert.deepEqual(docDraft().map(r=>r.id),[keep.id])
      fs.writeFileSync(path.join(evidence,'large-image-resume.json'),JSON.stringify(keep))
      console.log('P681 PASS actual SDK metadata-only image reference, history reuse, no cross-chat leakage')
    }finally{dbg.detach()}
    console.log('P681 LARGE IMAGE ACCEPTANCE OK');app.quit();return
  }

  await diskNames(pair[0])

  const a=db.active
  await drops('paste',[pair[0]]);await until(()=>draft().length===1,'paste')
  await drops('picker',[pair[1]]);await until(()=>draft().length===2,'picker')
  await textValue('截图布局与配色')
  // Confirm IME Enter neither sends an image nor clears the draft.
  await js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true,cancelable:true}))')
  assert.equal(session().messages.length,0)
  assert.equal(state().imageCapability.status,'unknown')
  const before=ids()
  await apply('model',unsupported)
  await until(()=>state().imageCapability?.status==='unsupported','authorization metadata text-only')
  await assert.rejects(action('send',{text:'P681_UNSUPPORTED',attachmentIds:before}))
  assert.deepEqual(ids(),before);assert.ok(!state().busy)
  await apply('model',model)
  assert.equal(state().imageCapability.status,'unknown')
  // Unknown + explicit normal send attempts the real selected model once.
  assert.equal(await js('typeof window.manbo.images.capability'),'undefined','no manual capability grant exposed')
  await assert.rejects(action('send',{text:'/search do-not-contact',attachmentIds:before}))
  assert.deepEqual(ids(),before)
  await until(()=>js('!!document.querySelector(\'[aria-label="查看图 1"]\')'),'thumbnail')
  await until(()=>js('document.querySelectorAll(".mf-draft-images .mf-local-image.ready canvas").length===2'),'both thumbnails actually rendered')
  await ui('[aria-label="查看图 1"]')
  await until(()=>js('!!document.querySelector(\'dialog[aria-label="图片预览"],[role="dialog"][aria-label="图片预览"]\')'),'full preview')
  await until(()=>js('!!document.querySelector("dialog .mf-local-image.ready canvas")'),'full image drawn')
  // CDP delivers genuine browser key events even in a hidden test window.
  // A synthetic DOM KeyboardEvent alone does not trigger HTML dialog defaults.
  win.webContents.debugger.attach('1.3')
  try{for(const type of ['keyDown','keyUp'])await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27})}
  finally{win.webContents.debugger.detach()}
  await until(()=>js('!document.querySelector(\'dialog[aria-label="图片预览"],[role="dialog"][aria-label="图片预览"]\')'),'close preview')
  await ui('[aria-label="将图 1 后移"]');await until(()=>ids()[0]===before[1],'reorder')
  const ordered=ids(),hashes=await Promise.all(ordered.map(async id=>sha(await bytesFor(id))))
  assert.notEqual(hashes[0],hashes[1]);assert.deepEqual(ordered,[before[1],before[0]])
  pass('synthetic paste and file picker, ordered distinct images, preview, Esc, IME, unknown model direct send and known text-only blocking')
  const snap=async(name)=>{await wait(200);const out=await win.webContents.capturePage();assert.ok(!out.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),out.toPNG())}
  await snap('composer-2-images')
  win.setSize(800,720);await wait(200);await snap('composer-narrow')
  report.narrow=await js('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,overflow:document.documentElement.scrollWidth>innerWidth,sendVisible:document.querySelector("#send").getBoundingClientRect().right<=innerWidth})')
  assert.ok(!report.narrow.overflow&&report.narrow.sendVisible);win.setSize(1240,820)
  await until(()=>!state().busy,'before send')
  await submitText('P681_EDIT Check the synthetic project and make the indicated local change. WIRE:'+hashes.join(','))
  await until(()=>!!state().approval,'explicit edit approval')
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P681_SOURCE_BLUE\n','no write before approval')
  const intent=answer().turnId
  await textValue('运行中起草的新需求')
  const queued=mod.syntheticPair()[0];await drops('paste',[queued]);await until(()=>draft().length===1,'new draft attachment during first task')
  const newDraft=ids()
  const b=await fresh()
  assert.notEqual(b,a);assert.equal(draft().length,0)
  const blocked=await call('preview',b,ordered[0],true);assert.ok(blocked.error,'cross-session preview refused')
  await drops('drop',[pair[0]],'.welcome');await until(()=>draft().length===1,'B welcome drop accepted while A waits')
  const bDraft=ids()
  await apply('select',a);await until(()=>!!state().approval,'pending approval restored')
  await ui('#allow');await settled('P681_EDIT_VERIFIED')
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P681_EDITED_GOLD\n')
  const user=session().messages.find(m=>m.turnId===intent&&m.role==='user')
  assert.deepEqual(user?.attachments?.map(x=>x.id),ordered)
  assert.equal(answer().tools.filter(t=>t.name==='read_file'&&t.phase==='completed').length,1)
  assert.equal(answer().tools.filter(t=>t.name==='edit_file'&&t.phase==='completed').length,1)
  privacy();assert.deepEqual(ids(),newDraft)
  await until(()=>js('document.querySelector("textarea")?.value==="运行中起草的新需求"'),'old completion preserved new text and new image')
  await ok(await call('draft',a,[]))
  pass('real SDK hash/order across read/edit tool rounds; approval precedes mutation; welcome drop and background task isolated')
  await submitText('P681_TEXTNEXT do not send images again');await settled('P681_TEXT_ONLY_OK')
  await apply('select',b);assert.deepEqual(ids(),bDraft)
  await textValue('');await ui('#send');await until(()=>session().messages.length>0,'image-only turn');await settled('P681_IMAGE_ONLY_OK')
  assert.equal(session().messages[0].attachments.length,1)
  await apply('select',a)
  // Only in the newly created synthetic profile: temporarily move one thumbnail,
  // verify the actual history fallback, and restore it without deleting any object.
  const vaultDir=path.resolve(store,'user-images')
  assert.equal(fs.realpathSync.native(vaultDir),vaultDir)
  const matches=fs.readdirSync(vaultDir,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^[a-f0-9]{64}$/.test(e.name))
    .map(e=>path.join(vaultDir,e.name,ordered[0],'thumb.bin')).filter(p=>fs.existsSync(p))
  assert.equal(matches.length,1);const thumb=matches[0],hold=thumb+'.p681-fixture-hold'
  assert.ok(thumb.startsWith(vaultDir+path.sep)&&!fs.existsSync(hold))
  fs.renameSync(thumb,hold)
  try{await ui('.history-images > summary');await until(()=>js('!!document.querySelector(".history-images .mf-missing")'),'missing thumbnail placeholder')
    assert.ok(await js('document.body.innerText.includes("P681_TEXTNEXT")'),'nearby plain text still readable')
    await ui('.history-images > summary')
  }finally{fs.renameSync(hold,thumb)}
  await ui('.history-images > summary');await ui('[aria-label="再次引用图 1"]');await until(()=>draft().some(i=>i.id===ordered[0]),'explicit reuse')
  await apply('model',rejected);assert.equal(state().imageCapability.status,'supported')
  await submitText('P681_REJECT do not silently fall back');await until(()=>!state().busy,'rejected turn ends')
  assert.equal(answer().runState,'failed');assert.deepEqual(ids(),[ordered[0]],'draft available for retry')
  await apply('model',model)
  await submitText('P681_CANCEL synthetic pending edit');await until(()=>!!state().approval,'cancel test pending approval')
  await apply('stopTask',{id:a,runId:answer().turnId});await until(()=>!state().busy,'cancelled task settled')
  assert.equal(answer().runState,'interrupted');assert.deepEqual(ids(),[ordered[0]])
  assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P681_EDITED_GOLD\n')
  await submitText('P681_DENY synthetic pending edit');await until(()=>!!state().approval,'deny test pending approval')
  await ui('#deny');await settled('P681_DENY_OK');assert.equal(fs.readFileSync(path.join(root,'view.txt'),'utf8'),'P681_EDITED_GOLD\n')
  pass('next text excludes old images; explicit history reuse; gateway refusal/cancel preserve draft; rejected edit did not run')
  const stage=async type=>{
    if(!ids().includes(ordered[0]))await ok(await call('reuse',a,intent,ordered[0]));await until(()=>ids().includes(ordered[0]),'team attachment')
    const extra=type==='autoSend'?{model:other,limit:1}:{tasks:[{model:other,task:'Review the fixture text'},{model:other,task:'Review the local contract'}]}
    const tag=type==='autoSend'?'P681_AUTO':'P681_MANUAL'
    await apply(type,{text:tag,attachmentIds:[ordered[0]],...extra});await settled(tag+'_OK')
    assert.ok(answer().team.length>=1&&answer().team.every(i=>i.result==='P681_HELPER_TEXT_ONLY'),'every helper acknowledged a text-only request')
  }
  await stage('autoSend');await stage('teamSend')
  pass('automatic and manual helper flows use actual SDK read-only member requests without original images')
  await ok(await call('reuse',a,intent,ordered[1]));const pending=ids()
  await apply('logout');await apply('browser');assert.equal(db.profile,'user-71');assert.equal(external.length,1)
  await apply('model',model);assert.equal(state().imageCapability.status,'unknown','unknown model may be tried directly')
  const cross=await call('preview',db.active,ordered[0],true);assert.ok(cross.error,'foreign account cannot resolve old id')
  await drops('drop',[pair[1]],'.welcome');await until(()=>draft().length===1,'signed-in account welcome drop')
  await textValue('');await ui('#send');await until(()=>session().messages.length>0,'account turn admitted');await settled('P681_IMAGE_ONLY_OK')
  pass('account device auth and API-key separate synthetic identities use true SDK image sends')
  await apply('logout');await apply('login',key);await apply('select',a);assert.deepEqual(ids(),pending)
  privacy()
  fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({id:a,turn:intent,hist:ordered,pending,hash:hashes[0]}))
  // Only synthetic fixture screenshots and bounded outcomes are persisted.
  report.titleCalls=modelRequests.length;assert.equal(report.titleCalls,0,'enabled auto titles must not request image turns')
  pass('missing history thumbnail keeps conversation readable; explicitly enabled titles made no image-turn request');writeReport();console.log('P681 IMAGE ACCEPTANCE OK');app.quit()
}
