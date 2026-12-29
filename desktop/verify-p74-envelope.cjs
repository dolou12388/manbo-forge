// Isolated Electron + native SDK integration; strict fake ManboAPI only, no actual network or account.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{dialog,shell,nativeImage}=require('electron'),{pathToFileURL}=require('node:url')
module.exports=async({win,db,store,action,update,state,app,studioNoticeRecords})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE.slice('p74-e2e-envelope-'.length),model='fixture-p74-background',J=JSON.stringify,dir=store+'-workspace',ev=store+'-evidence',start=Date.now(),events=[],marks=[],calls=[],illegal=[],rosters=[],rotations=[]
 assert.match(store,/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i);for(const p of [dir,ev])fs.mkdirSync(p,{recursive:true})
 const {realisticPng,chromiumEncoded}=await import(pathToFileURL(path.join(__dirname,'verify-p74-envelope-fixture.mjs'))),{inspectImage}=await import(pathToFileURL(path.join(__dirname,'attachments/image-format.mjs'))),{validatePngStream}=await import(pathToFileURL(path.join(__dirname,'attachments/png-stream.mjs')))
 const rgb=realisticPng(),otherPng=realisticPng(90),knownURL='https://fixture.invalid/private/image.png?never-fetch'
 const A='mba_'+('71'.repeat(26)),B='mba_'+('72'.repeat(26)),key='offline-fixture-key',device=phase.includes('device')||phase==='old',long=phase==='long-device'||phase==='old',duration=long?76000:400
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=x=>win.webContents.executeJavaScript(x),s=()=>db.sessions.find(x=>x.id===db.active),apply=async(t,v)=>{await action(t,v);update()},rows=()=>state().backgroundTasks||[]
 const stamp=(name,o={})=>events.push({name,ms:Date.now()-start,...o}),mark=(name,o={})=>{marks.push({name,ms:Date.now()-start,...o});console.log('P74 ENVELOPE PASS '+name)}
 const report=()=>({phase,events,marks,calls:calls.map(({at,credential,finish,responseBytes,aborted})=>({at,credential,finish,responseBytes,aborted})),illicitAttempts:illegal.length,rosters,rotations,notifications:studioNoticeRecords?.map(({phase,taskId,sessionId})=>({phase,taskId,sessionId}))})
 async function until(f,why,limit=40000){const end=Date.now()+limit;while(Date.now()<end){const x=await f();if(x)return x;await wait(70)}throw Error(why+' '+J({rows:rows(),calls:calls.map(x=>[x.at,x.aborted,x.finish]),events,account:!!db.account,last:s()?.messages.at(-1)?.error}).slice(0,1700))}
 const click=sel=>until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel,12000)
 const snap=async name=>fs.writeFileSync(path.join(ev,name+'.png'),(await win.webContents.capturePage()).toPNG())
 let original=rgb,sourceMime='image/png',started=false
 if(phase.startsWith('jpeg')){sourceMime='image/jpeg';original=await chromiumEncoded(win,sourceMime)}
 if(phase.startsWith('webp')){sourceMime='image/webp';original=await chromiumEncoded(win,sourceMime)}
 assert.deepEqual([inspectImage(original,sourceMime).width,inspectImage(original,sourceMime).height],[1024,1024])
 const raw=original.toString('base64'),response=()=>{
  const item={url:knownURL,b64_json:raw},base={created:1700000000}
  if(phase.startsWith('object'))return {...base,data:item}
  if(phase.startsWith('split'))return {...base,data:[{url:knownURL},{b64_json:raw}]}
  if(phase.startsWith('duplicate'))return {...base,data:[item,{url:knownURL,b64_json:raw}]}
  if(phase.startsWith('conflict'))return {...base,data:[item,{url:knownURL,b64_json:otherPng.toString('base64')}]}
  if(phase.startsWith('url-only'))return {...base,data:[{url:knownURL}]}
  if(phase.startsWith('malformed'))return {...base,data:[item,{b64_json:{nested:'invalid'}}]}
  if(phase.startsWith('bad-magic'))return {...base,data:[{b64_json:Buffer.from('Not a PNG, JPEG or WebP!').toString('base64')}]}
  if(phase.startsWith('too-many'))return {...base,data:Array.from({length:9},()=>({url:knownURL,b64_json:otherPng.toString('base64')}))}
  if(phase.startsWith('limit'))return {...base,data:Array.from({length:3},()=>item)}
  return {...base,data:[item]}
 }
 const expectedFailure=/^(old|conflict|url-only|malformed|bad-magic|too-many|limit)/.test(phase)
 global.fetch=async(input,o={})=>{
  const u=new URL(input?.url||input),auth=new Headers(o.headers).get('authorization')
  if(u.origin!=='https://api.manbo.cloud'){illegal.push('foreign-origin');throw Error('fixture disallows returned URLs and all unapproved origins')}
  if(u.pathname==='/api/agent/device'){assert.ok(device);assert.equal(auth,null);return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})}
  if(u.pathname==='/api/agent/exchange'){assert.ok(device);assert.equal(JSON.parse(o.body).device,'D'.repeat(52));return Response.json({access_token:A,refresh_token:'F'.repeat(52),expires_in:long?680:1800,user_id:128,username:'Offline envelope'})}
  if(u.pathname==='/api/agent/refresh'){assert.ok(device&&long);assert.equal(JSON.parse(o.body).refresh,'F'.repeat(52));assert.equal(rotations.length,0);rotations.push({ms:Date.now()-start});stamp('same-device-refresh-A-to-B');return Response.json({access_token:B,refresh_token:'G'.repeat(52),expires_in:1800,user_id:128,username:'Offline envelope'})}
  if(u.pathname==='/api/pricing'){assert.equal(auth,null);return Response.json({success:true,data:[{model_name:'gpt-image-2',supported_endpoint_types:['image-generation']}],supported_endpoint:{'image-generation':{method:'POST',path:'/v1/images/generations'}}})}
  assert.ok((device?[A,B]:[key]).includes(String(auth).slice(7)))
  if(u.pathname==='/v1/models'){rosters.push(auth==='Bearer '+A?'A':auth==='Bearer '+B?'B':'key');return Response.json({data:[{id:model},{id:'gpt-image-2'}]},{headers:device?{'X-Manbo-Forge-Image-Scopes':'images.generate','X-Manbo-Forge-Image-Models':'gpt-image-2'}:{}})}
  if(u.pathname!=='/v1/images/generations'||o.method!=='POST'){illegal.push('unexpected-route');throw Error('fixture disallows other network calls')}
  assert.equal(o.redirect,'error');assert.equal(calls.length,0);assert.equal(auth,'Bearer '+(device?A:key));const body=JSON.parse(o.body);assert.equal(body.prompt,'P74_IMAGE_ENVELOPE_'+phase.toUpperCase().replaceAll('-','_'));assert.equal(body.n,1);assert.equal(body.output_format,'png');assert.equal(body.response_format,'b64_json')
  const c={at:Date.now()-start,credential:device?'A':'key',aborted:false};calls.push(c);stamp('single-provider-POST')
  await new Promise((resolve,reject)=>{let timer;const done=()=>{o.signal?.removeEventListener('abort',abort);resolve()},abort=()=>{c.aborted=true;clearTimeout(timer);o.signal?.removeEventListener('abort',abort);reject(Error('fixture paid image canceled'))};if(o.signal?.aborted)abort();else{o.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(done,duration)}})
  c.finish=Date.now()-start;const json=Buffer.from(JSON.stringify(response()));c.responseBytes=json.length;stamp('actual-response-delivered',{bytes:json.length})
  return new Response(new ReadableStream({start(controller){for(let i=0;i<json.length;i+=32768)controller.enqueue(json.subarray(i,i+32768));controller.close()}}),{headers:{'content-type':'application/json; charset=utf-8','content-length':String(json.length)}})
 }
 shell.openExternal=async url=>{if(url!=='https://manbo.cloud/api/agent/authorize'){illegal.push('external-shell');throw Error('disallowed external navigation')}}
 let exported
 dialog.showMessageBox=async()=>({response:0});dialog.showOpenDialog=async()=>({filePaths:[dir],canceled:false});dialog.showSaveDialog=async()=>{exported=path.join(dir,'exported.png');return {filePath:exported,canceled:false}}
 async function send(prompt){const id=db.active,n=s().messages.length;await until(()=>js('(()=>{const e=document.querySelector(".composer textarea");if(!e||e.disabled||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(id)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(prompt)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'composer ready');await click('#send');await until(()=>s().messages.slice(n).some(m=>m.role==='user'&&m.text===prompt),'new message '+prompt)}
 const reply=(owner,text)=>until(()=>owner.messages.some(m=>m.role==='assistant'&&m.text===text&&m.runState==='succeeded')&&!state().tasks.some(r=>r.id===owner.id),'finished '+text)
 const checkStored=async(owner,row)=>{
  const version=owner.studioImages[0];assert.equal(version.turnId,row.originTurnId);assert.equal(version.callId,row.toolCallId)
  const result=require('./media-store.mjs').mediaBytes(db,version),parsed=inspectImage(result,'image/png');await validatePngStream(parsed);assert.deepEqual([parsed.width,parsed.height],[1024,1024])
  if(sourceMime==='image/png')assert.deepEqual(result,original)
  const selector='.studio-chat-image img'
  await until(()=>js('(()=>{const f=document.querySelector(".studio-chat-image");if(!f)return false;f.scrollIntoView({block:"center"});return true})()'),'original image card')
  await until(()=>js('document.querySelector('+J(selector)+')?.naturalWidth===1024&&document.querySelector('+J(selector)+')?.naturalHeight===1024'),'actual 1024 PNG rendered')
  if(sourceMime!=='image/png'&&!phase.endsWith('-reopen')){
   const sampled=await js(`(async()=>{const src=new Image();src.src=${J('data:'+sourceMime+';base64,'+raw)};await src.decode();const actual=document.querySelector('.studio-chat-image img');function sample(i){const c=document.createElement('canvas');c.width=1024;c.height=1024;const x=c.getContext('2d');x.drawImage(i,0,0);return [[11,11],[530,530],[976,976],[256,256],[511,511]].map(([a,b])=>Array.from(x.getImageData(a,b,1,1).data))}return [sample(src),sample(actual)]})()`)
   assert.deepEqual(sampled[1],sampled[0],'normalized PNG changed source pixels');assert.ok(new Set(sampled[1].map(x=>x.join(','))).size>=3,'image should not be a placeholder')
  }
  await click('[data-studio-export]');await until(()=>exported&&fs.existsSync(exported),'actual export');assert.deepEqual(fs.readFileSync(exported),result)
  mark('Decoded image preserved 1024 dimensions, rendered in original card and exported exact saved PNG bytes',{sourceMime,storedBytes:result.length})
  await snap(phase)
  return version
 }
 try{
  if(phase.endsWith('-reopen')){
   const prev=JSON.parse(fs.readFileSync(path.join(ev,'receipt.json'),'utf8')),owner=s();assert.equal(db.active,prev.sid);assert.equal(owner.native.data.info.id,prev.native);assert.equal(owner.studioImages.length,1);assert.equal(owner.studioImages[0].versionId,prev.version)
   assert.equal(owner.backgroundRuns.find(x=>x.id===prev.id)?.eventState,'delivered');assert.equal(calls.length,0);assert.equal(illegal.length,0);if(device)assert.equal(db.key,B);assert.equal(owner.messages.filter(x=>x.backgroundEventId).length,1);assert.equal(studioNoticeRecords?.length||0,0)
   if(fs.existsSync(path.join(dir,'exported.png')))exported=path.join(dir,'exported-cold.png')
   const stored=require('./media-store.mjs').mediaBytes(db,owner.studioImages[0]);await until(()=>js('(()=>{const f=document.querySelector(".studio-chat-image");if(!f)return false;f.scrollIntoView({block:"center"});return !!f})()'),'cold original card');await until(()=>js('document.querySelector(".studio-chat-image img")?.naturalWidth===1024'),'cold original PNG rendered')
   assert.deepEqual(stored,fs.readFileSync(path.join(dir,'exported.png')));mark('Restart retained original image bytes, native session and single completion event; no new POST or notice')
  }else{
   if(device)await apply('browser');else await apply('login',key)
   await apply('autoSessionTitles',false);await apply('folder');await apply('model',model);await apply('imageStudioEnabled',true);await apply('imageStudioRefresh');await apply('imageStudioPreference','gpt-image-2');const owner=s(),sid=owner.id
   await send('P74_IMAGE_ENVELOPE_'+phase.toUpperCase().replaceAll('-','_'));await until(()=>state().approval?.kind==='image_studio','actual payment consent');assert.equal(calls.length,0);await click('#allow');await until(()=>calls.length===1,'admitted original image');const row=await until(()=>rows().find(r=>r.phase==='running'&&r.source==='model'),'detached original image');await reply(owner,'P74_ORIGIN_RETURN');const native=owner.native.data.info.id
   if(long){
    await send('P74_ENVELOPE_PRE_REFRESH');await reply(owner,'P74_ENVELOPE_PRE_OK')
    await until(()=>rotations.length===1&&db.key===B,'normal automatic device refresh',70000);await wait(400);assert.equal(calls[0].aborted,false)
    await apply('refresh');await apply('imageStudioRefresh');assert.ok(rosters.includes('B'));await send('P74_ENVELOPE_POST_REFRESH');await reply(owner,'P74_ENVELOPE_POST_OK');assert.equal(rows().find(x=>x.id===row.id)?.phase,'running');stamp('native followups done, original request still A running after automatic rotation')
   }
   if(expectedFailure){
    const bad=await until(()=>rows().find(r=>r.id===row.id&&['unknown','failed'].includes(r.phase)),'expected safe failure',130000)
    assert.equal(calls.length,1);assert.ok(!calls[0].aborted);assert.ok(calls[0].finish-calls[0].at>=duration);assert.equal(illegal.length,0)
    assert.equal((owner.studioImages||[]).length,0);assert.ok(!owner.messages.some(m=>m.backgroundEventId));assert.ok(!bad.detail?.includes(knownURL));assert.ok(!J(owner.messages).includes(knownURL));assert.ok(!J(state().studioTaskReceipts).includes(knownURL))
    const code=owner.backgroundRuns.find(x=>x.id===row.id).reasonCode
    if(phase==='old')assert.equal(code,'response-image-contract')
    if(phase.startsWith('url-only'))assert.equal(code,'response-url-only')
    if(phase.startsWith('bad-magic'))assert.equal(code,'response-png')
    if(phase.startsWith('conflict')||phase.startsWith('too-many'))assert.equal(code,'response-image-contract')
    if(phase.startsWith('malformed'))assert.equal(code,'response-base64')
    if(phase.startsWith('limit'))assert.equal(code,'response-limit')
    assert.ok(code?.startsWith('response-'),'typed bounded response failure '+code)
    await send('P74_CHECK_TERMINAL_'+row.id+'_'+row.originTurnId+'_'+bad.phase);await reply(owner,'P74_TERMINAL_STATUS_OK');assert.equal(calls.length,1)
    mark('Unsafe response rejected, one approved POST, no image/summary/URL GET; explicit bounded error',{code,rawBytes:calls[0].responseBytes})
   }else{
    await until(()=>rows().find(r=>r.id===row.id)?.eventState==='delivered','image settled and single native summary',130000)
    assert.equal(owner.studioImages.length,1);assert.equal(owner.messages.filter(m=>m.backgroundEventId&&m.text==='P74_SUMMARY_COMPLETED').length,1);assert.equal(owner.native.data.info.id,native)
    assert.equal(calls.length,1);assert.ok(!calls[0].aborted);assert.equal(illegal.length,0);assert.ok(!J(owner.messages).includes(knownURL));assert.ok(calls[0].finish-calls[0].at>=duration)
    if(long){assert.ok(calls[0].responseBytes>=3200000&&calls[0].responseBytes<=3250000,'realistic 3.23 MB response');assert.ok(rotations[0].ms<calls[0].finish)}
    const v=await checkStored(owner,row);fs.writeFileSync(path.join(ev,'receipt.json'),J({sid,native,version:v.versionId,id:row.id}));mark('Companion URL/shape accepted using only inner image payload, exact one POST/no URL GET',{rawResponseBytes:calls[0].responseBytes,durationMs:calls[0].finish-calls[0].at})
   }
  }
  fs.writeFileSync(path.join(ev,'envelope-'+phase+'.json'),J(report()));console.log('P74 E2E PASS envelope-'+phase);app.quit()
 }catch(e){console.error(e.stack);fs.writeFileSync(path.join(ev,'envelope-'+phase+'-failed.json'),J({...report(),error:e.message}));throw e}
}
