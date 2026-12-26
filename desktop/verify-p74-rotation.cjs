// Device refresh integration: no actual key or account, no outbound network or paid model traffic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{dialog,shell}=require('electron'),{pathToFileURL}=require('node:url')
module.exports=async({win,db,store,action,update,state,app,studioNoticeRecords})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE.slice('p74-e2e-rotate-'.length),fixture='fixture-p74-background',identity=128,started=Date.now(),evidence=store+'-evidence',dir=store+'-workspace'
 assert.match(store,/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i)
 for(const p of [evidence,dir])fs.mkdirSync(p,{recursive:true})
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=c=>win.webContents.executeJavaScript(c),apply=async(t,v)=>{await action(t,v);update()},s=()=>db.sessions.find(x=>x.id===db.active),J=JSON.stringify
 const events=[],marks=[],posts=[],accountRefresh=[],modelReads=[],revoke=[],notes=()=>state().backgroundTasks||[]
 const synth=n=>'mba_'+String(n).repeat(26),A=synth(71),B=synth(72),RT1='F'.repeat(52),RT2='G'.repeat(52)
 let issued=false,rotated=false,writeFaults=0,png=(await import(pathToFileURL(path.join(__dirname,'../scripts/p681-fixture-image.mjs')))).syntheticPair()[0],owner
 const stamp=(name,extra={})=>events.push({name,ms:Date.now()-started,...extra}),mark=(name,extra={})=>{marks.push({name,ms:Date.now()-started,...extra});console.log('P74 ROTATION PASS '+name)}
 function report(){return {phase,marks,events,posts:posts.map(({key,ms,aborted,finished})=>({key,ms,aborted,finished})),accountRefresh,modelReads,revoke,fixtureNotifications:studioNoticeRecords?.map(r=>({phase:r.phase,taskId:r.taskId,sessionId:r.sessionId}))}}
 async function until(fn,why,ms=50000){const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await wait(60)}throw Error(why+' '+J({logged:!!db.key,posts:posts.map(x=>({aborted:x.aborted,finished:x.finished})),events,rows:notes(),tasks:state().tasks.map(r=>r.id),last:owner?.messages.at(-1)?.error}).slice(0,2500))}
 const click=sel=>until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel,12000)
 global.fetch=async(input,o={})=>{
  const url=new URL(input?.url||input);assert.equal(url.origin,'https://api.manbo.cloud')
  const auth=new Headers(o.headers).get('authorization')
  if(url.pathname==='/api/agent/device'){assert.equal(auth,null);stamp('device-start');return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})}
  if(url.pathname==='/api/agent/exchange'){assert.equal(JSON.parse(o.body).device,'D'.repeat(52));assert.equal(issued,false);issued=true;stamp('device-exchange');return Response.json({access_token:A,refresh_token:RT1,expires_in:665,user_id:identity,username:'Offline rotation fixture'})}
  if(url.pathname==='/api/agent/refresh'){
   assert.equal(auth,null);assert.equal(JSON.parse(o.body).refresh,RT1)
   assert.equal(accountRefresh.length,0);accountRefresh.push({ms:Date.now()-started})
   stamp('automatic-refresh-actual-endpoint')
   if(phase==='invalid-json')return new Response('{"invalid":',{status:200,headers:{'content-type':'application/json'}})
   if(phase==='invalid-success')return Response.json({success:false,error:'invalid_grant'},{status:200})
   if(phase==='invalid')return Response.json({error:'invalid_grant'},{status:401})
   if(phase==='transient')return Response.json({error:'synthetic unavailability'},{status:503})
   if(phase==='race'){
    assert.ok(posts.length===1&&!posts[0].finished);posts[0].release()
    await until(()=>owner?.studioImages?.length===1&&owner.backgroundRuns?.some(x=>x.eventState==='pending'),'result saved and pending during actual refresh HTTP response',10000)
    stamp('completed-image-committed-before-refresh-response')
   }
   rotated=true
   return Response.json({access_token:B,refresh_token:RT2,expires_in:1800,user_id:phase==='mismatch'?729:identity,username:'Offline rotation fixture'})
  }
  if(url.pathname==='/api/agent/revoke'){const r=JSON.parse(o.body).refresh;assert.equal(r,rotated?RT2:RT1);revoke.push({rotated,ms:Date.now()-started});return Response.json({revoked:true})}
  if(url.pathname==='/api/pricing'){assert.equal(auth,null);return Response.json({success:true,data:[{model_name:'gpt-image-2',supported_endpoint_types:['image-generation']}],supported_endpoint:{'image-generation':{method:'POST',path:'/v1/images/generations'}}})}
  assert.ok([A,B].includes(String(auth).slice(7)),'unexpected auth fixture')
  if(url.pathname==='/v1/models'){
   const k=auth==='Bearer '+A?'A':'B';modelReads.push({k,ms:Date.now()-started})
   return Response.json({data:[{id:fixture},{id:'gpt-image-2'}]},{headers:{'X-Manbo-Forge-Image-Scopes':'images.generate','X-Manbo-Forge-Image-Models':'gpt-image-2'}})
  }
  assert.equal(url.pathname,'/v1/images/generations');assert.equal(o.redirect,'error');assert.equal(o.method,'POST');assert.equal(auth,'Bearer '+A,'already-approved image must retain original credential, never resubmit using B')
  const f=JSON.parse(o.body);assert.equal(f.model,'gpt-image-2');assert.equal(f.prompt,'P74_IMAGE_ROTATION_'+phase.toUpperCase());assert.equal(f.n,1);assert.equal(posts.length,0)
  const entry={key:'A',ms:Date.now()-started,aborted:false,finished:false};posts.push(entry);stamp('image-provider-single-POST-with-A')
  await new Promise((resolve,reject)=>{const done=()=>{o.signal?.removeEventListener('abort',abort);resolve()},abort=()=>{entry.aborted=true;o.signal?.removeEventListener('abort',abort);stamp('image-request-aborted');reject(Error('isolated image wait cancelled'))};entry.release=done;if(o.signal?.aborted)abort();else o.signal.addEventListener('abort',abort,{once:true})});
  entry.finished=true;stamp('image-response-completed')
  return Response.json({data:[{b64_json:png.toString('base64')}]})
 }
 shell.openExternal=async url=>assert.equal(url,'https://manbo.cloud/api/agent/authorize')
 dialog.showMessageBox=async()=>({response:0});dialog.showOpenDialog=async()=>({filePaths:[dir],canceled:false})
 async function send(prompt){const id=db.active,prior=s().messages.length
  await until(()=>js('(()=>{const e=document.querySelector(".composer textarea");if(!e||e.disabled||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(id)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(prompt)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'composer ready')
  await click('#send')
  await until(()=>s().messages.slice(prior).some(m=>m.role==='user'&&m.text===prompt),'admitted input '+prompt)
 }
 const reply=(session,text)=>until(()=>session.messages.some(m=>m.role==='assistant'&&m.text===text&&m.runState==='succeeded')&&!state().tasks.some(x=>x.id===session.id),'native reply '+text)
 try{
  if(phase==='same-reopen'||phase==='long-reopen'){
   assert.equal(db.profile,'user-'+identity);assert.equal(db.key,B);assert.equal(db.account.refresh,RT2)
   owner=s();const prior=JSON.parse(fs.readFileSync(path.join(evidence,'rotate-reopen.json'),'utf8'));assert.equal(owner.id,prior.sid);assert.equal(owner.native.data.info.id,prior.native)
   assert.equal(owner.studioImages.length,1);assert.equal(owner.studioImages[0].versionId,prior.version);assert.equal(owner.backgroundRuns.find(x=>x.id===prior.id)?.eventState,'delivered')
   await send('P74_ROTATION_COLD');await reply(owner,'P74_ROTATION_COLD_REPLY');assert.equal(owner.native.data.info.id,prior.native);assert.equal(owner.messages.filter(x=>x.backgroundEventId).length,1);assert.equal(posts.length,0);assert.equal(accountRefresh.length,0);assert.equal(studioNoticeRecords?.length||0,0)
   mark('Cold encrypted profile reused accepted B and completed image receipt without duplicate POST/summary/notice');fs.writeFileSync(path.join(evidence,'rotation-'+phase+'.json'),J(report()));console.log('P74 E2E PASS rotate-'+phase);app.quit();return
  }
  await apply('browser');assert.equal(db.profile,'user-'+identity);assert.equal(db.key,A);assert.equal(db.account.refresh,RT1)
  await apply('autoSessionTitles',false);await apply('model',fixture);await apply('folder');await apply('imageStudioEnabled',true);await apply('imageStudioRefresh');await apply('imageStudioPreference','gpt-image-2');await apply('permission','full');assert.equal(state().permission.mode,'full');owner=s()
  const sid=owner.id,oldNativeCount=owner.messages.length
  await send('P74_IMAGE_ROTATION_'+phase.toUpperCase());await until(()=>state().approval?.kind==='image_studio','fee approval');assert.equal(posts.length,0);await click('#allow')
  await until(()=>posts.length===1,'original POST');const row=await until(()=>notes().find(r=>r.phase==='running'&&r.source==='model'),'detached image row');await reply(owner,'P74_ORIGIN_RETURN')
  assert.equal(accountRefresh.length,0,'first foreground SDK should release before initial 30-second automatic device refresh')
  assert.ok(!posts[0].aborted&&!posts[0].finished);stamp('origin-SDK-writer-released')
  assert.equal(owner.messages.length,oldNativeCount+2);const native=owner.native.data.info.id
  if(phase==='durable-fail'){const rename=fs.renameSync;fs.renameSync=(from,to)=>{if(!writeFaults&&db.key===B&&to===path.join(store,'sessions.dat')){writeFaults++;stamp('injected-isolated-rotation-save-failure');throw Object.assign(Error('isolated synthetic ENOSPC'),{code:'ENOSPC'})}return rename(from,to)}}
  if(phase==='permission'||phase==='logout'||phase==='settings'){
   if(phase==='permission')await apply('permission','default')
   else if(phase==='logout')await apply('logout')
   else await apply('imageStudioEnabled',false)
   await until(()=>posts[0].aborted,'explicit withdrawal aborts wait')
   await until(()=>owner.backgroundRuns.find(x=>x.id===row.id)?.phase!=='running','terminal cancellation persisted')
   assert.equal((owner.studioImages||[]).length,0);assert.equal(posts.length,1);assert.ok(owner.messages.every(m=>!m.backgroundEventId));if(phase==='logout'){assert.equal(db.key,'');assert.equal(revoke.length,1)}
   mark('Explicit '+phase+' cancels pending operation; no artifact or paid replay')
  }else{
   await until(()=>accountRefresh.length===1,'actual 30s idle timer device refresh',70000)
   if(['invalid','invalid-json','invalid-success','mismatch','durable-fail'].includes(phase)){
    await until(()=>!db.key&&posts[0].aborted,'invalid license/account rotation stopped old request')
    await until(()=>owner.backgroundRuns.find(x=>x.id===row.id)?.phase!=='running','terminal cancellation persisted')
    assert.ok(!db.account);assert.equal((owner.studioImages||[]).length,0);assert.equal(posts.length,1);assert.ok(owner.messages.every(m=>!m.backgroundEventId))
    if(phase==='durable-fail')assert.equal(writeFaults,1)
    mark('Refresh '+phase+' invalidates old authority, aborts one request, no foreign account or paid replay')
   }else{
    if(phase==='transient'){await until(()=>db.key===A&&state().tasks.length===0,'transient token request failed without rotation');await wait(400)}
    else{await until(()=>db.key===B&&db.account?.refresh===RT2,'same-account new credential accepted');await wait(400)}
    if(phase==='race'){
     assert.ok(posts[0].finished&&!posts[0].aborted);assert.equal(db.key,B);await until(()=>notes().find(r=>r.id===row.id)?.eventState==='delivered','completed row pending summary transferred to token B',30000);assert.equal(posts.length,1);assert.equal(owner.studioImages.length,1);assert.equal(owner.messages.filter(m=>m.backgroundEventId&&m.text==='P74_SUMMARY_COMPLETED').length,1);assert.equal(owner.native.data.info.id,native);mark('Result already saved while renewal response was in flight; pending summary survives exact verified scope migration and uses B')
    }else if(phase==='old-bug'){
     await until(()=>posts[0].aborted,'old candidate abort demonstrated')
     const record=owner.backgroundRuns.find(x=>x.id===row.id);assert.ok(record.detail.includes('任务归属或授权已失效'));assert.equal(db.profile,'user-'+identity);assert.equal(db.key,B);assert.equal(posts.length,1)
     mark('Reproduced old candidate defect: same verified account credential refresh cancels in-flight approved image', {elapsedMs:Date.now()-started})
    }else{
     assert.ok(!posts[0].aborted&&!posts[0].finished,'normal same-user refresh cancelled already-admitted paid call')
     assert.equal(notes().find(x=>x.id===row.id)?.phase,'running')
     if(phase==='same'||phase==='long'){
      // Actual explicit model catalog & image roster reconcile after auto rotation.
      await apply('refresh');await apply('imageStudioRefresh')
      assert.ok(modelReads.some(x=>x.k==='B'));assert.equal(notes().find(x=>x.id===row.id)?.phase,'running');assert.equal(posts[0].aborted,false)
      await send('P74_ROTATION_FOLLOWUP');await reply(owner,'P74_ROTATION_REPLY');assert.equal(posts.length,1);assert.equal(owner.native.data.info.id,native)
     }
     if(phase==='long'){const untilMs=posts[0].ms+65000;await wait(Math.max(0,untilMs-(Date.now()-started)));assert.ok(Date.now()-started-posts[0].ms>=65000);assert.equal(notes().find(x=>x.id===row.id)?.phase,'running');stamp('long-image-still-running-after-65s-and-token-rotation')}
     assert.equal(posts[0].aborted,false);posts[0].release()
     await until(()=>notes().find(r=>r.id===row.id)?.eventState==='delivered','single completion summary after rotation',30000)
     assert.equal(owner.studioImages.length,1);assert.equal(owner.studioImages[0].turnId,row.originTurnId)
     assert.equal(owner.messages.filter(m=>m.backgroundEventId&&m.text==='P74_SUMMARY_COMPLETED').length,1)
     assert.equal(posts.length,1);assert.equal(posts[0].key,'A');assert.equal(owner.native.data.info.id,native)
     mark('Normal refresh '+phase+' preserved approved A-request; no cancellation/resubmit; result and exactly one original native summary',{refreshMs:accountRefresh[0].ms,finishMs:Date.now()-started})
     if(phase==='same'||phase==='long')fs.writeFileSync(path.join(evidence,'rotate-reopen.json'),J({sid,native,version:owner.studioImages[0].versionId,id:row.id}))
    }
   }
  }
  fs.writeFileSync(path.join(evidence,'rotation-'+phase+'.json'),J(report()));console.log('P74 E2E PASS rotate-'+phase);app.quit()
 }catch(e){console.error(e.stack);fs.writeFileSync(path.join(evidence,'rotation-'+phase+'-failed.json'),J({...report(),error:e.message}));throw e}
}
