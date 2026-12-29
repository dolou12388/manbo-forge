// Isolated native SDK + actual Electron renderer/main broker; all remote model and image transport synthetic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{dialog}=require('electron'),{pathToFileURL}=require('node:url')
module.exports=async({win,db,store,action,update,state,app,studioNoticeRecords})=>{
 if(process.env.MANBO_V6_TEST_PHASE.startsWith('p74-e2e-shell-'))return require('./verify-p743-e2e.cjs')({win,db,store,action,update,state,app})
 if(process.env.MANBO_V6_TEST_PHASE.startsWith('p74-e2e-envelope-'))return require('./verify-p74-envelope.cjs')({win,db,store,action,update,state,app,studioNoticeRecords})
 if(process.env.MANBO_V6_TEST_PHASE.startsWith('p74-e2e-rotate-'))return require('./verify-p74-rotation.cjs')({win,db,store,action,update,state,app,studioNoticeRecords})
 const phase=process.env.MANBO_V6_TEST_PHASE.slice('p74-e2e-'.length),model='fixture-p74-background',key='offline-fixture-key',evidence=store+'-evidence',dir=store+'-workspace',when=Date.now(),marks=[],calls=[],J=JSON.stringify
 assert.match(store,/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i)
 for(const p of [evidence,dir])fs.mkdirSync(p,{recursive:true})
 const [small]=(await import(pathToFileURL(path.join(__dirname,'../scripts/p681-fixture-image.mjs')))).syntheticPair()
 const realistic=phase.startsWith('realistic')?(await import(pathToFileURL(path.join(__dirname,'verify-p74-realistic-png.mjs')))).realPng(phase.includes('rgba')?4:3,{interlaced:phase.includes('rgba')}):null
 const png=realistic?.clean||small
 const delay=ms=>new Promise(r=>setTimeout(r,ms)),js=s=>win.webContents.executeJavaScript(s),s=()=>db.sessions.find(x=>x.id===db.active),apply=async(t,v)=>{await action(t,v);update()},all=()=>state().backgroundTasks||[],suggest=()=>state().backgroundSuggestions||[]
 const debug=()=>({phase,active:db.active,postCount:calls.length,rows:all(),suggestions:suggest(),tasks:state().tasks.map(t=>t.id),approval:state().approval?.kind,last:s()?.messages.slice(-3).map(m=>[m.role,m.text?.slice(0,100),m.error,m.tools?.map(t=>[t.name,t.phase,t.status,t.output?.slice(0,160)])])})
 const mark=(label,data={})=>{marks.push({ms:Date.now()-when,label,...data});console.log('P74 PASS '+label)}
 async function until(fn,why,ms=35000){const t=Date.now();while(Date.now()-t<ms){const v=await fn();if(v)return v;await delay(70)}throw Error(why+' '+J(debug()))}
 const click=sel=>until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel,12000)
 const capture=async name=>fs.writeFileSync(path.join(evidence,name+'.png'),(await win.webContents.capturePage()).toPNG())
 let forceRestricted=false,catalogUnavailable=false,notBefore=0,deviceGrants=0
 const dKey=n=>'mba_'+String(n).repeat(26),grantKey=()=>phase==='device-allow'?dKey(72):dKey(71)
 let releaseSearch,searchCount=0
 global.fetch=async(input,o={})=>{
  const u=new URL(input?.url||input)
  if(phase.startsWith('research')&&u.origin==='https://api.github.com'){
   searchCount++
   await new Promise((resolve,reject)=>{releaseSearch=resolve;o.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true})})
   return Response.json({items:[{full_name:'example/public-repo',private:false,description:'synthetic source'}],incomplete_results:false,total_count:1})
  }
  assert.equal(u.origin,'https://api.manbo.cloud')
  if(u.pathname==='/api/agent/device'){assert.ok(phase.startsWith('device-'));return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})}
  if(u.pathname==='/api/agent/exchange'){assert.ok(phase.startsWith('device-'));assert.equal(JSON.parse(o.body).device,'D'.repeat(52));deviceGrants++;return Response.json({access_token:grantKey(),refresh_token:'F'.repeat(52),expires_in:1800,user_id:128,username:'Offline Fixture'})}
  if(u.pathname==='/api/pricing'&&catalogUnavailable)return new Response('',{status:503})
  if(u.pathname==='/api/pricing')return Response.json({success:true,data:[{model_name:'gpt-image-2',supported_endpoint_types:['image-generation']}],supported_endpoint:{'image-generation':{method:'POST',path:'/v1/images/generations'}}})
  const token=new Headers(o.headers).get('authorization');assert.ok(token==='Bearer '+key||phase.startsWith('device-')&&token==='Bearer '+grantKey(),'unexpected fixture auth identity')
  if(u.pathname==='/v1/models')return Response.json({data:[{id:model},...forceRestricted?[]:[{id:'gpt-image-2'}]]},{headers:phase==='device-allow'&&token==='Bearer '+dKey(72)?{'X-Manbo-Forge-Image-Scopes':'images.generate','X-Manbo-Forge-Image-Models':'gpt-image-2'}:{}})
  if(phase.startsWith('device-'))assert.equal(token,'Bearer '+dKey(72))
  assert.equal(u.pathname,'/v1/images/generations');assert.equal(o.method,'POST');assert.equal(o.redirect,'error');const v=JSON.parse(o.body);assert.equal(v.model,'gpt-image-2');assert.equal(v.n,1);assert.match(v.prompt,/^P74_IMAGE_/)
  const entry={prompt:v.prompt,start:Date.now(),done:false,aborted:false};calls.push(entry)
  await new Promise((resolve,reject)=>{
   const abort=()=>{entry.aborted=true;o.signal?.removeEventListener('abort',abort);reject(new Error('offline mock cancelled'))}
   entry.release=()=>{o.signal?.removeEventListener('abort',abort);resolve()};if(o.signal?.aborted)return abort();o.signal?.addEventListener('abort',abort,{once:true})
  });if(notBefore)await delay(Math.max(0,entry.start+notBefore-Date.now()));entry.done=true;entry.finish=Date.now()
  if(phase==='terminal-unknown')return Response.json({created:1700000000,data:[{b64_json:'bm90IGEgcG5n'}]})
  if(phase==='terminal-http')return Response.json({error:{message:'isolated image service failure'}},{status:503})
  const json=JSON.stringify({created:1700000000,data:[{b64_json:(realistic?.png||png).toString('base64')}]})
  if(realistic){entry.responseBytes=Buffer.byteLength(json);const bytes=Buffer.from(json),stream=new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=32768)c.enqueue(bytes.subarray(i,i+32768));c.close()}});return new Response(stream,{headers:{'content-type':'application/json; charset=utf-8','content-length':String(bytes.length)}})}
  return Response.json({data:[{b64_json:png.toString('base64')}]})
 }
 dialog.showMessageBox=async()=>({response:0});dialog.showOpenDialog=async()=>({filePaths:[dir],canceled:false})
 async function send(prompt,button='#send'){const id=db.active,n=s().messages.length;await until(()=>js('(()=>{const e=document.querySelector(".composer textarea");if(!e||e.disabled||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(id)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(prompt)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'input '+prompt);await click(button);await until(()=>s().messages.slice(n).some(m=>m.role==='user'&&m.text===prompt),'user message '+prompt)}
 const reply=(session,text)=>until(()=>session.messages.find(m=>m.role==='assistant'&&m.text===text&&m.runState==='succeeded')&&!state().tasks.some(x=>x.id===session.id),'finished '+text)
 async function grant(yes=true){await until(()=>state().approval?.kind==='image_studio','real image approval');assert.match(state().approval.detail,/gpt-image-2/);await click(yes?'#allow':'#deny')}
 const item=id=>all().find(r=>r.id===id)
 const recFile=path.join(evidence,'reopen.json')
 try{
 if(phase.endsWith('-reopen')){
  const r=JSON.parse(fs.readFileSync(recFile,'utf8'));assert.equal(db.active,r.id);const owner=s();assert.equal(owner.native.data.info.id,r.native);assert.equal(calls.length,0)
  const row=owner.backgroundRuns.find(x=>x.id===r.task);assert.equal(row.phase,r.phase);if(r.event)assert.equal(row.eventState,r.event)
  const before=owner.messages.length;await delay(1800);assert.equal(owner.messages.length,before);assert.equal(calls.length,0);assert.equal((owner.studioImages||[]).length,r.artifactN);mark('Cold encrypted reopen: state stable, no image POST or model summary replay')
  if(phase==='team-reopen'){
   assert.equal(row.phase,'completed')
   assert.equal(owner.messages[1].team[0].result,'P745_REPORT_ONE')
   assert.equal(owner.messages[1].team[1].result,'P745_REPORT_TWO')
   assert.equal(owner.backgroundRuns[1].phase,'cancelled')
  }
  if(phase==='research-reopen'){
   assert.equal(row.phase,'completed');assert.equal(owner.backgroundRuns[1].phase,'cancelled')
   assert.ok(owner.messages[1].sources.length);assert.equal(searchCount,0)
   assert.ok(await js('!!document.querySelector(\'[data-bg-kind="research"][data-bg-phase="completed"]\')'))
  }
  if(phase==='realistic-rgba-reopen'){
   assert.equal(owner.studioImages[0].favorite,true)
   await click('#media-open');await click('.mg-tile')
   await until(()=>js('!!document.querySelector(".mg-detail img")?.naturalWidth'),'reopened gallery')
   await click('.mg-primary + button')
   await until(()=>s()!==owner&&s().imageDraft?.length===1,'media new chat draft')
   assert.equal(s().messages.length,0);assert.equal(calls.length,0)
   mark('Persisted favorite and new conversation draft without sending')
  }
  if(phase.startsWith('terminal-')){
   assert.ok(Array.isArray(studioNoticeRecords));assert.equal(studioNoticeRecords.length,0,'cold start falsely toasted prior receipt')
   assert.ok(state().studioTaskReceipts?.some(x=>x.id===row.id&&x.phase===row.phase),'cold projection missing persisted receipt')
   await send('P74_CHECK_TERMINAL_'+row.id+'_'+row.originTurnId+'_'+row.phase);await reply(owner,'P74_TERMINAL_STATUS_OK');assert.equal(calls.length,0);mark('Cold receipt projection accurate without repeat image, old notice or fake user turn')
  }
  if(phase==='summary503-reopen'){await send('P74_FOLLOW_A_2');await reply(owner,'P74_REPLY_A_2');await click('[data-bg-task="'+row.id+'"] .bg-reveal');await click('[data-bg-summary-retry="'+row.id+'"]');await until(()=>item(row.id)?.eventState==='delivered','explicit summary-only retry');assert.equal(owner.messages.filter(m=>m.backgroundEventId&&m.text==='P74_SUMMARY_COMPLETED').length,1);assert.equal(calls.length,0);const blocked=await js('window.manbo.invoke("retryBackgroundSummary",'+J({id:row.id})+','+J(r.id)+')');assert.ok(blocked?.error);mark('Manual summary retry reuses saved result and newest native snapshot, no new image POST; delivered event cannot retry again')}
 }else{
  await apply('login',key);await apply('folder');await apply('model',model);await apply('autoSessionTitles',false);await apply('imageStudioEnabled',true);await apply('imageStudioRefresh');await apply('imageStudioPreference','gpt-image-2');await apply('permission','full');assert.equal(state().permission.mode,'full')
  const owner=s(),originSid=owner.id
  const saveCold=(row,exp)=>fs.writeFileSync(recFile,J({id:owner.id,native:owner.native.data.info.id,task:row.id,phase:exp||row.phase,event:row.eventState,artifactN:(owner.studioImages||[]).length}))
  if(phase==='team-budget'){
   for(let i=0;i<3;i++)fs.writeFileSync(path.join(dir,'fact'+i+'.txt'),'P745_READ_FACT '+i+'\n'+('已有证据，请核对。\n'.repeat(220)),{encoding:'utf8',flag:'wx'})
   await apply('backgroundTeam',{text:'P745_BUDGET_LOOP',tasks:[{model,task:'Review facts'},{model,task:'Check boundaries'}]})
   await until(()=>all()[0]?.phase!=='running','reports before quota')
   const reports=owner.messages[1].team
   assert.equal(all()[0].phase,'completed',J(reports))
   for(const r of reports){
    assert.equal(r.result,'P745_BUDGET_REPORT')
    assert.ok(r.reads.length>=1&&r.budget.requests===r.reads.length+1&&r.budget.requests<=4&&r.budget.reserved<=64000)
   }
   mark('Repeated reads end with a tool-free report inside original limits',reports.map(r=>r.budget))
  }else if(phase==='team'||phase==='team-routing'){
   fs.writeFileSync(path.join(dir,'public.txt'),'P745_WORKSPACE_FACT',{encoding:'utf8',flag:'wx'})
   const payload={text:'P745_TEAM_REQUEST',tasks:[{model,task:'P745_FIRST'},{model,task:'P745_SECOND'}]}
   if(phase==='team-routing'){
     payload.text='请告诉我 JavaScript 和 TypeScript 的区别。'
     payload.tasks[0].task='请全面分析当前项目，各自独立完成分工，不要修改任何文件。'
     payload.tasks[1].task=payload.text
   }
   await click('#team-mode');await click('#team-quick-manual');await click('#team-config-go')
   for(const [i,t] of payload.tasks.entries()){
     const sel='textarea[aria-label="助手 '+(i+1)+' 分工"]'
     await until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+J(t.task)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'manual task input')
   }
   if(await js('!!document.querySelector("#team-config-apply")'))await click('#team-config-apply')
   if(await js('!!document.querySelector("dialog.preferences[open]")'))await click('#settings-back')
   await until(()=>js('document.querySelector(".manual-dispatch #send")?.innerText.includes("前台分工")&&document.querySelector("#background-team")?.innerText.includes("后台分工")'),'explicit choices')
   await until(()=>js('document.querySelectorAll(".manual-assignments span").length===2&&[...document.querySelectorAll(".manual-options button")].every(e=>{const r=e.getBoundingClientRect();return r.width>60&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})'),'visible manual send options')
   await delay(1200);await capture('manual-dispatch')
   if(phase==='team-routing'){
     await send(payload.text)
     await reply(owner,'P745_SEPARATE_SUMMARY')
     assert.equal(all().length,0)
     assert.deepEqual(owner.messages[1].team.map(m=>m.result),['P745_PROJECT_REPORT','P745_LANGUAGE_REPORT'])
     assert.deepEqual(owner.messages[1].team.map(m=>m.reads.length),[1,0])
     await click('#team-mode');await click('#team-quick-manual')
     await send(payload.text,'#background-team')
     await until(()=>all()[0]?.phase==='completed','isolated background assignments')
     assert.deepEqual(owner.messages[3].team.map(m=>m.result),['P745_PROJECT_REPORT','P745_LANGUAGE_REPORT'])
     assert.deepEqual(owner.messages[3].team.map(m=>m.reads.length),[1,0])
     mark('Duplicate main question excluded from sibling; both manual send paths verified')
   }else{
   await send(payload.text,'#background-team')
   await until(()=>all()[0]?.kind==='team','team started')
   const first=owner.backgroundRuns[0],answer=owner.messages[1]
   assert.equal(first.kind,'team');assert.equal(first.phase,'running')
   await assert.rejects(()=>apply('backgroundTeam',payload),/已有后台分工/)
   await send('P74_OTHER_B');await reply(owner,'P74_REPLY_B')
   assert.equal(first.phase,'running')
   await apply('newChat');const other=s()
   await until(()=>first.phase!=='running','background reports')
   assert.equal(first.phase,'completed',J(answer.team))
   assert.equal(other.messages.length,0);assert.equal(db.active,other.id)
   assert.equal(answer.team[0].result,'P745_REPORT_ONE');assert.equal(answer.team[1].result,'P745_REPORT_TWO')
   assert.deepEqual(answer.team.map(m=>m.budget?.requests),[2,1]);assert.deepEqual(answer.team.map(m=>m.reads.length),[1,0]);assert.equal(owner.messages.length,4)
   await apply('select',originSid)
   await until(()=>js("['P745_REPORT_ONE','P745_REPORT_TWO'].every(s=>document.querySelector('.tw-preview')?.innerText.includes(s))"),'saved report excerpts before expansion')
   await click('.answer .tw-launch')
   await until(()=>js('document.querySelector(".tw-report")?.innerText.includes("P745_REPORT_ONE")'),'assistant report shown')
   await capture('team-report')
   await apply('backgroundTeam',payload)
   const second=owner.backgroundRuns[1]
   await apply('stopAssistant',{turnId:second.originTurnId,index:0})
   assert.equal(owner.messages.at(-1).team[0].status,'已停止')
   assert.equal(owner.messages.at(-1).team[1].status,'分析中')
   await click('[data-bg-kind="team"] [data-bg-stop]')
   await until(()=>all()[1]?.phase==='cancelled','background team stop')
   saveCold(first);mark('Two bounded read-only workers, concurrent foreground chat, origin delivery, member and batch stop')
   }
  }else if(phase==='research'){
   await apply('imageStudioEnabled',false)
   await send('/github sample','.research-send')
   await until(()=>searchCount===1&&all()[0]?.kind==='research','background search')
   const first=all()[0]
   await send('P74_OTHER_B');await reply(owner,'P74_REPLY_B')
   assert.equal(all()[0].phase,'running')
   await apply('newChat');const other=s()
   releaseSearch()
   await until(()=>all()[0].phase==='completed','source delivered')
   assert.ok(owner.messages[1].text.includes('example/public-repo'));assert.ok(owner.messages[1].sources.length)
   assert.equal(owner.messages.length,4);assert.equal(other.messages.length,0);assert.equal(db.active,other.id)
   await apply('select',originSid)
   await send('/github second','.research-send')
   await until(()=>searchCount===2,'second lookup')
   await click('[data-bg-kind="research"] [data-bg-stop]')
   await until(()=>all()[1].phase==='cancelled','search cancellation')
   assert.equal(searchCount,2);assert.equal(calls.length,0);saveCold(owner.backgroundRuns.find(r=>r.id===first.id))
   mark('Search runs beside same-session SDK chat, returns to origin and stops independently')
  }else if(phase==='slow'||phase==='switch'||phase==='realistic-rgb'||phase==='realistic-rgba'){
   notBefore=realistic?(phase==='realistic-rgb'?95000:1600):phase==='slow'?90000:1200;await send('P74_IMAGE_MODEL_SLOW');assert.equal(calls.length,0);await grant();await until(()=>calls.length===1,'first mock HTTPS submission');const row=await until(()=>all().find(x=>x.source==='model'&&x.phase==='running'),'model requested background');await reply(owner,'P74_ORIGIN_RETURN');assert.equal(calls[0].done,false)
   await send('P74_FOLLOW_A_1');await reply(owner,'P74_REPLY_A_1');await send('P74_FOLLOW_A_2');await reply(owner,'P74_REPLY_A_2');mark('Original SDK turn released; same session accepted two UI turns while image still in flight')
   await apply('newChat');const other=s();assert.notEqual(other.id,originSid);await apply('model',model);await send('P74_OTHER_B');await reply(other,'P74_REPLY_B');mark('Session B received independent native answer during A image')
   calls[0].release();await until(()=>item(row.id)?.eventState==='delivered','summary delivered to A',130000)
   assert.equal(db.active,other.id);assert.equal(item(row.id).unread,true);assert.equal(other.messages.filter(m=>m.backgroundEventId).length,0);assert.equal((other.studioImages||[]).length,0);const sv=owner.studioImages;assert.equal(sv.length,1);assert.equal(sv[0].turnId,row.originTurnId);assert.equal(sv[0].callId,row.toolCallId);assert.equal(owner.messages.filter(m=>m.role==='user').length,3);assert.equal(owner.messages.filter(m=>m.backgroundEventId&&m.text==='P74_SUMMARY_COMPLETED').length,1);assert.equal(calls.length,1);assert.ok(calls[0].finish-calls[0].start>=notBefore)
   await capture('inactive-b')
   assert.equal(sv[0].data,undefined);assert.ok(Number.isInteger(sv[0].media))
   await click('#media-open')
   await until(()=>js('(()=>{const c=document.querySelector(".mg-tile canvas:not([hidden])");return !!(c?.width&&c.clientWidth&&c.getContext("2d").getImageData(0,0,1,1).data[3])})()'),'gallery from inactive session')
   // A hidden window can return the frame from before the first canvas paint.
   await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
   await delay(350);await capture('media-grid')
   if(realistic){
     const pos=await js('(()=>{const r=document.querySelector(".mg-tile canvas").getBoundingClientRect();return [(r.x+r.width/2)/innerWidth,(r.y+r.height/2)/innerHeight]})()')
     const frame=require('electron').nativeImage.createFromPath(path.join(evidence,'media-grid.png'))
     const {width,height}=frame.getSize(),pixels=frame.crop({x:Math.floor(pos[0]*width),y:Math.floor(pos[1]*height),width:16,height:16}).toBitmap()
     assert.ok(new Set(pixels).size>10,'visible thumbnail pixels in captured gallery')
   }
   assert.ok(await js('document.querySelector(".mg-card").clientWidth<=250'))
   await click('.mg-tile')
   await until(()=>js('!!document.querySelector(".mg-detail img")?.naturalWidth'),'media full preview')
   await click('.mg [title="收藏"]')
   await until(()=>sv[0].favorite===true,'media favorite')
   await delay(350);await capture('media-detail')
   if(realistic){
     await click('.mg-primary')
     await until(()=>other.imageDraft?.length===1,'media attached to active chat')
     assert.equal(db.active,other.id)
     await until(()=>js('!!document.querySelector(".composer textarea")'),'conversation restored')
     await click('#media-open');await click('.mg-tile')
     await until(()=>js('!!document.querySelector(".mg-detail img")?.naturalWidth'),'gallery preview after attach')
   }
   await click('.mg-detail aside > button:last-child')
   await until(()=>db.active===originSid,'media jump to original session');await until(()=>js('(()=>{const fig=document.querySelector(".studio-chat-image");if(!fig)return false;fig.scrollIntoView({block:"center"});return true})()'),'origin image card visible');try{await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'native result rendered from original message',12000)}catch(e){fs.writeFileSync(path.join(evidence,phase+'-render.json'),J({studio:state().studioArtifacts,rows:owner.backgroundRuns?.map(r=>[r.phase,r.artifactVersion]),origin:owner.messages.find(m=>m.role==='assistant'&&m.turnId===row.originTurnId),dom:await js('({imgs:[...document.querySelectorAll(".studio-chat-image img")].map(i=>[i.naturalWidth,i.alt]),text:document.body.innerText.slice(-4000)})')}));throw e};if(realistic){assert.equal(await js('document.querySelector(".studio-chat-image img")?.naturalWidth'),1024);assert.deepEqual(require('./media-store.mjs').mediaBytes(db,sv[0]),png);const out=path.join(dir,'large-exported.png');dialog.showSaveDialog=async()=>({filePath:out,canceled:false});await click('[data-studio-export]');await until(()=>fs.existsSync(out),'large PNG export');assert.deepEqual(fs.readFileSync(out),png);mark('1024x1024 PNG decoded/rendered, cleaned metadata and exact binary export',{bytes:png.length,jsonBytes:calls[0].responseBytes})};await capture('origin-a');saveCold(owner.backgroundRuns.find(x=>x.id===row.id));mark('Timed image settled exactly once into originating turn, unread A, no B focus switch, 1 synthetic summary on latest native snapshot',{delayMs:calls[0].finish-calls[0].start})
  }else if(['accept','decline','ignore','race'].includes(phase)){
   await send('P74_IMAGE_FOREGROUND');await grant();await until(()=>calls.length===1,'single in-flight POST')
   const sug=await until(()=>suggest()[0],'system suggestion',25000);assert.equal(all().length,0);await until(()=>js('!!document.querySelector("[data-bg-accept]")'),'actual suggestion');mark('Live user choice appears only after original approved foreground request')
   if(phase==='accept'){await click('[data-bg-accept="'+sug.id+'"]');await reply(owner,'P74_ORIGIN_RETURN');assert.equal(item(sug.id)?.source,'system_suggestion');assert.equal(calls[0].done,false)}
   if(phase==='decline')await click('[data-bg-keep="'+sug.id+'"]')
   calls[0].release();await reply(owner,'P74_ORIGIN_RETURN')
   await until(()=>owner.studioImages?.length===1,'one foreground/converted result')
   if(phase==='accept')await until(()=>item(sug.id)?.eventState==='delivered','converted result summary')
   else{if(phase==='race')await js('window.manbo.invoke("backgroundSuggestion",'+J({id:sug.id,accept:true})+','+J(originSid)+')');assert.equal(all().length,0);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0)}
   assert.equal(suggest().length,0);assert.equal(calls.length,1);mark(phase+' choice did not restart the request or create an extra output')
  }else if(phase==='busy'||phase==='summary503'||phase==='crash'||phase==='cancel'||phase==='revoke'||phase==='archive'||phase==='logout'){
   const prompt='P74_IMAGE_'+phase.toUpperCase();await send(prompt);await grant();await until(()=>calls.length===1,'image POST');const row=await until(()=>all()[0],'host task');await reply(owner,'P74_ORIGIN_RETURN')
   if(phase==='busy'){await send('P74_BUSY_A');await until(()=>state().tasks.some(r=>r.id===originSid)&&owner.messages.at(-1)?.text==='P74_BUSY_','actual partial SSE output during active writer');calls[0].release();await until(()=>owner.studioImages?.length===1,'image during active foreground');assert.equal(item(row.id).eventState,'pending');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);await reply(owner,'P74_BUSY_A_COMPLETED');await until(()=>item(row.id)?.eventState==='delivered','deferred summary');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,1);mark('Event waited for foreground writer, latest completed busy message visible to native summary')}
   if(phase==='summary503'){calls[0].release();await until(()=>item(row.id)?.eventState==='failed','summary HTTP503 recorded',90000);assert.equal(owner.studioImages.length,1);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0,'failed summary does not fabricate a successful answer');saveCold(owner.backgroundRuns[0]);mark('Mock HTTP 503 on the separate summary does not erase artifact or repeat image')}
   if(phase==='crash'){await delay(250);saveCold(owner.backgroundRuns[0],'unknown');mark('Durable submitted paid intent and released native writer captured before abrupt app exit');}
   if(phase==='cancel'){await js('window.manbo.invoke("stopBackgroundTask",'+J({id:row.id})+','+J(originSid)+')');await until(()=>['unknown','cancelled'].includes(item(row.id)?.phase)&&item(row.id)?.detail?.includes('可能已计费'),'post-submission cancellation and possible-charge warning');assert.equal((owner.studioImages||[]).length,0);mark('Cancelling already-submitted image retains unknown charging status')}
   if(phase==='revoke'||phase==='archive'||phase==='logout'){if(phase==='revoke')await apply('imageStudioEnabled',false);if(phase==='archive')await apply('archiveSession',{id:originSid,archived:true});if(phase==='logout')await apply('logout');await until(()=>calls[0].aborted,'request aborted on loss of scope');assert.equal((owner.studioImages||[]).length,0);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);mark('Revoked scope '+phase+' aborts in-flight work with no artifact or summary exposure')}
   assert.equal(calls.length,1)
  }else if(phase==='priority'){
   await send('P74_IMAGE_PRIORITY');await grant();await until(()=>calls.length===1,'generated request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0];await send('P74_EXPORT_A');const turn=owner.messages.at(-1).turnId,hooks=path.join(__dirname,'..','p74-export-hooks',turn);await until(()=>fs.existsSync(hooks+'.exported')&&state().backgroundQueueEligible,'writer exporting, real user queue eligible')
   await js('(()=>{const t=document.querySelector(".composer textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"P74_FOLLOW_A_2");t.dispatchEvent(new Event("input",{bubbles:true}));return true})()');await click('[data-bg-queue-send]');await until(()=>state().backgroundUserWaiting,'queued second explicit user via composer');calls[0].release();await until(()=>item(row.id)?.phase==='completed','image arrived while explicit user queued');assert.equal(item(row.id).eventState,'pending');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);fs.writeFileSync(hooks+'.release','ok')
   await until(()=>item(row.id)?.eventState==='delivered','summary follows queued real user');const u=owner.messages.findIndex(m=>m.text==='P74_FOLLOW_A_2'),a=owner.messages.findIndex(m=>m.text==='P74_REPLY_A_2'),e=owner.messages.findIndex(m=>m.backgroundEventId);assert.ok(u>=0&&u<a&&a<e);assert.equal(calls.length,1);mark('Queued normal user send during actual export, then image arrived; SDK processed real user and reply before single no-tool summary')
  }else if(phase==='exportwait'){
   await send('P74_IMAGE_EXPORTWAIT');await grant();await until(()=>calls.length===1,'generated request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0];await send('P74_EXPORT_A');const turn=owner.messages.at(-1).turnId,hooks=path.join(__dirname,'..','p74-export-hooks',turn);await until(()=>fs.existsSync(hooks+'.exported'),'real native export pending host return');assert.equal(fs.readFileSync(hooks+'.exported','utf8'),owner.native.data.info.id);calls[0].release();await until(()=>item(row.id)?.phase==='completed','image arrived during export');assert.equal(item(row.id).eventState,'pending');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);fs.writeFileSync(hooks+'.release','ok');await until(()=>item(row.id)?.eventState==='delivered','after export result applied');assert.equal(calls.length,1);mark('Actual SDK export captured and delayed before host commit in isolated test build; image/event waited for writer release')
  }else if(phase==='ordering'){
   const ids=[];for(let i=1;i<=2;i++){const n=owner.messages.length;await send('P74_IMAGE_ORDER'+i);await grant();await until(()=>calls.length===i&&owner.messages.slice(n).some(m=>m.role==='assistant'&&m.runState==='succeeded'),'released origin '+i);ids.push(all().find(r=>!ids.includes(r.id)).id)}
   calls[1].release();await until(()=>item(ids[1])?.phase==='completed','second submitted task finished first');calls[0].release();calls[0].release();await until(()=>ids.every(id=>item(id)?.eventState==='delivered'),'independent completion events');assert.equal(calls.length,2);assert.equal(owner.studioImages.length,2);assert.equal(new Set(owner.studioImages.map(v=>v.turnId)).size,2);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,2);assert.equal(new Set(owner.messages.filter(m=>m.backgroundEventId).map(m=>m.backgroundEventId)).size,2);mark('Two paid requests returned in reverse order; two distinct origins, versions and completion summaries; no duplicate delivery')
  }else if(phase==='project'){
   await send('P74_IMAGE_CHANGE_PROJECT');await grant();await until(()=>calls.length===1,'generated request');await reply(owner,'P74_ORIGIN_RETURN');const priorUsage=owner.contextUsage;assert.ok(priorUsage,'origin context exists');const row=all()[0],dirB=dir+'-B';fs.mkdirSync(dirB,{recursive:true});dialog.showOpenDialog=async()=>({filePaths:[dirB],canceled:false});await apply('folder');const b=s();assert.notEqual(b.id,originSid);assert.notEqual(b.root,owner.root);calls[0].release();await until(()=>item(row.id)?.eventState==='delivered'&&!state().tasks.some(t=>t.id===owner.id),'original project result');assert.notEqual(owner.contextUsage,priorUsage,'advanced summary must not retain stale origin context');assert.ok(owner.contextUsage?.at>=priorUsage.at);assert.equal(owner.contextLastAttempt?.providerInput,765);assert.equal(owner.contextLastAttempt?.providerOutput,17);assert.equal(owner.contextLastAttempt?.providerKind,'primary');assert.notEqual(b.contextUsage,owner.contextUsage);assert.equal(db.active,b.id);assert.equal((b.studioImages||[]).length,0);assert.equal(b.messages.filter(m=>m.backgroundEventId).length,0);assert.equal(owner.studioImages.length,1);assert.equal(calls.length,1);mark('Workspace switch created a new bound session; no old artifact or summary leaked into new project')
  }else if(phase==='compact'){
   await send('P74_IMAGE_COMPACT');await grant();await until(()=>calls.length===1,'generated request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0],ctx=state().context;assert.ok(ctx.canCompact);await apply('contextCompact',{sessionId:originSid,model:owner.model,revision:ctx.revision});await until(()=>state().context.compaction?.outcome==='running','real SDK compact active');calls[0].release();await until(()=>item(row.id)?.phase==='completed','image during compaction');assert.equal(item(row.id)?.eventState,'pending');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);await until(()=>state().context.compaction?.outcome==='succeeded','compaction output');await until(()=>item(row.id)?.eventState==='delivered','event after compression');assert.equal(calls.length,1);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,1);mark('Image committed while actual native SDK compaction running; event waited for newly committed snapshot')
  }else if(phase==='artifact'){
   await send('P74_IMAGE_ARTIFACT');await grant();await until(()=>calls.length===1,'generated request');await reply(owner,'P74_ORIGIN_RETURN');calls[0].release();await until(()=>all()[0]?.eventState==='delivered','saved and summarized')
   const version=owner.studioImages[0].versionId,render=await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'inline PNG');assert.ok(render)
   dialog.showSaveDialog=async()=>({filePath:path.join(dir,'exported.png'),canceled:false});await click('#artifact-toggle');await until(()=>js('!!document.querySelector("#artifact-preview img")?.naturalWidth'),'artifact panel PNG');await click('#artifact-export');await until(()=>fs.existsSync(path.join(dir,'exported.png')),'original bytes export');assert.deepEqual(fs.readFileSync(path.join(dir,'exported.png')),png)
   await click('#artifact-edit-image');await until(()=>js('document.querySelector(".composer textarea")?.value.includes('+J('I-'+version.slice(0,16))+')'),'trusted edit reference');assert.equal(calls.length,1);mark('Background PNG rendered, artifact panel opened same version, byte-exact export and edit draft reference, no additional payment')
  }else if(phase==='device-allow'||phase==='device-deny'){
   const {shell}=require('electron');shell.openExternal=async url=>{assert.equal(url,'https://manbo.cloud/api/agent/authorize')};await apply('logout');await apply('browser');assert.equal(deviceGrants,1);await apply('model',model);await apply('folder');await apply('imageStudioEnabled',true);await apply('imageStudioRefresh');const device=s()
   if(phase==='device-allow'){await apply('imageStudioPreference','gpt-image-2');await send('P74_IMAGE_DEVICE_AUTHORIZED');await grant();await until(()=>calls.length===1,'device submitted');await reply(device,'P74_ORIGIN_RETURN');calls[0].release();await until(()=>all()[0]?.eventState==='delivered','device result');assert.equal(device.studioImages.length,1);assert.equal(calls.length,1);mark('Device model intersection + generate scope + separate confirmation allows one scoped background request')}
   else {await send('P74_IMAGE_DEVICE_DENIED');await reply(device,'P74_ORIGIN_RETURN');assert.equal(calls.length,0);assert.equal(all().length,0);assert.ok(!state().approval);mark('Device without image scope cannot create a task or fall back to account API Key')}
  }else if(phase==='catalog'){
   catalogUnavailable=true;await apply('imageStudioRefresh');await send('P74_IMAGE_CATALOG_FAILED');await reply(owner,'P74_ORIGIN_RETURN');assert.equal(calls.length,0);assert.equal(all().length,0);assert.ok(!state().approval);mark('Catalog outage fails closed: no alternate image model, new request or ownership transfer')
  }else if(phase==='unavailable'){
   forceRestricted=true;await apply('imageStudioRefresh');await send('P74_IMAGE_UNAVAILABLE');await reply(owner,'P74_ORIGIN_RETURN');assert.equal(calls.length,0);assert.equal(all().length,0);assert.ok(!state().approval);mark('Selected image model removed from authorized catalog: no fallback model, payment or background task')
  }else if(phase==='prestop'){
   await send('P74_IMAGE_STOP_PENDING');await until(()=>state().approval?.kind==='image_studio','pending fee before stop');await apply('stop');await until(()=>!state().tasks.some(x=>x.id===originSid),'foreground stopped');assert.equal(calls.length,0);assert.equal(all().length,0);mark('Stopping before payment consent results in zero submissions')
  }else if(phase==='pending'){
   await send('P74_IMAGE_WAIT_ON_APPROVAL');await grant();await until(()=>calls.length===1,'first request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0];await send('P74_IMAGE_SECOND_PENDING');await until(()=>state().approval?.kind==='image_studio','second fee approval');calls[0].release();await until(()=>item(row.id)?.phase==='completed','first image arrived');assert.equal(item(row.id).eventState,'pending');assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);assert.equal(calls.length,1);await click('#deny');await until(()=>item(row.id)?.eventState==='delivered','summary after explicit resolution');assert.equal(calls.length,1);mark('Pending payment approval blocks event delivery; after denial only first image exists')
  }else if(phase==='dependent'){
   await send('P74_IMAGE_DEPENDENT');await grant();await until(()=>calls.length===1,'dependent foreground HTTP');await delay(8400);assert.equal(all().length,0);assert.equal(suggest().length,0);assert.ok(state().tasks.some(x=>x.id===originSid));calls[0].release();await reply(owner,'P74_ORIGIN_RETURN');assert.equal(owner.studioImages.length,1);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);mark('Explicit dependency forces foreground even if model asked for background, no suggestion')
  }else if(phase==='capacity'){
   async function once(i){const old=owner.messages.length;await send('P74_IMAGE_QUOTA_'+i);if(i<=3){await grant();await until(()=>calls.length===i,'reservation '+i)}await until(()=>owner.messages.length>=old+2&&owner.messages.slice(old).some(m=>m.role==='assistant'&&m.runState==='succeeded'),'turn '+i)}
   for(let i=1;i<=3;i++)await once(i);assert.equal(all().filter(r=>r.phase==='running').length,3);await once(4);assert.equal(calls.length,3);assert.ok(owner.messages.at(-1).tools.some(t=>!t.backgroundTaskId));await apply('imageStudioEnabled',false);await until(()=>calls.every(c=>c.aborted),'release capacity');mark('3 concurrent paid reservations fit; next same-session request refused before POST or fee approval')
  }else if(phase==='storage'){
   await send('P74_IMAGE_STORE_FAULT');await grant();await until(()=>calls.length===1,'first request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0],rename=fs.renameSync;let failures=0;
   fs.renameSync=(a,b)=>{if(!failures&&b===path.join(store,'sessions.dat')&&owner.studioImages?.length){failures++;throw Object.assign(Error('synthetic isolated disk failure'),{code:'ENOSPC'})}return rename(a,b)};
   try{calls[0].release();await until(()=>item(row.id)?.phase==='unknown','durable result write failure');assert.equal(failures,1);assert.equal((owner.studioImages||[]).length,0);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0);assert.equal(calls.length,1);mark('One isolated simulated disk write failure: no committed artifact/summary or retry')}finally{fs.renameSync=rename}
  }else if(phase==='delete'){
   await send('P74_IMAGE_DELETE');await grant();await until(()=>calls.length===1,'first request');await reply(owner,'P74_ORIGIN_RETURN');const deletion=state().sessionDeletion;await apply('deleteSession',{scope:'session',id:originSid,count:1,revision:deletion.revision});await until(()=>!db.sessions.some(x=>x.id===originSid)&&calls[0].aborted,'deletion abort');await delay(450);assert.ok(db.sessions.every(x=>!x.messages.some(m=>m.backgroundEventId)));assert.equal(calls.length,1);mark('Deleting origin aborts active request without recreating messages or leaking result')
  }else if(phase.startsWith('terminal-')){
   const completed=['terminal-success','terminal-silent'].includes(phase),silent=phase==='terminal-silent';assert.ok(Array.isArray(studioNoticeRecords),'isolated notification observer supplied')
   if(silent)await apply('taskNotifications',false);else assert.equal(state().taskNotifications,true)
   const prompt='P74_IMAGE_'+phase.toUpperCase().replaceAll('-','_');await send(prompt);await grant();await until(()=>calls.length===1,'one image request');await reply(owner,'P74_ORIGIN_RETURN');const row=all()[0];calls[0].release();await until(()=>completed?item(row.id)?.eventState==='delivered':['failed','unknown'].includes(item(row.id)?.phase),'terminal reflected');
   assert.equal(calls.length,1);assert.equal((owner.studioImages||[]).length,Number(completed));const current=item(row.id)
   if(!completed){assert.ok(current.detail?.includes('可能已计费'));assert.match(current.detail,phase==='terminal-http'?/HTTP 503/:/图片格式|PNG|图像格式/)}assert.equal(current.phase==='completed',completed)
   await until(()=>js('!!document.querySelector("[data-bg-task="+JSON.stringify('+J(row.id)+')+"][data-bg-phase="+JSON.stringify('+J(current.phase)+')+"]")'),'terminal receipt visible')
   assert.ok(state().studioTaskReceipts?.some(x=>x.id===row.id&&x.phase===current.phase),'active receipt not scoped')
   if(completed){await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'saved image actually displayed')}
   else{assert.equal(await js('!!document.querySelector(".studio-chat-image img")'),false);assert.equal(owner.messages.filter(m=>m.backgroundEventId).length,0)}
   if(!silent){await until(()=>studioNoticeRecords.some(x=>x.taskId===row.id&&x.sessionId===originSid&&x.phase===current.phase),'terminal notice');assert.equal(studioNoticeRecords.filter(x=>x.taskId===row.id).length,1);assert.ok(studioNoticeRecords.every(x=>!J(x).includes(prompt)&&!J(x).includes(key)));await until(()=>js('!!document.querySelector("[data-studio-notice="+JSON.stringify('+J(row.id)+')+"][data-studio-phase="+JSON.stringify('+J(current.phase)+')+"]")'),'actual scoped in-app terminal popup');assert.equal(await js('document.querySelectorAll("[data-studio-notice]").length'),1)}
   else{await delay(300);assert.equal(studioNoticeRecords.length,0);assert.equal(await js('document.querySelectorAll("[data-studio-notice]").length'),0)}
   mark('Terminal '+current.phase+' card is authoritative; saved image only for actual result; one request; '+(silent?'notifications disabled':'one scoped terminal notice'))
   await send('P74_CHECK_TERMINAL_'+row.id+'_'+row.originTurnId+'_'+current.phase);await reply(owner,'P74_TERMINAL_STATUS_OK');assert.equal(calls.length,1)
   await apply('newChat');const other=s();await apply('model',model);assert.ok(!state().studioTaskReceipts?.some(x=>x.id===row.id));await send('P74_NO_FOREIGN_RECEIPT');await reply(other,'P74_REPLY_B');assert.equal(calls.length,1)
   mark('Later real SDK turn receives scoped host-only current status; does not repeat image or leak receipt to B')
   await apply('select',originSid);saveCold(owner.backgroundRuns.find(x=>x.id===row.id));
  }else if(phase==='denied'){await send('P74_IMAGE_DENIED');await grant(false);await reply(owner,'P74_ORIGIN_RETURN');assert.equal(calls.length,0);assert.equal(all().length,0);mark('Full access cannot bypass image payment consent; zero submissions after denial')}
  else throw Error('unknown phase '+phase)
 }
 fs.writeFileSync(path.join(evidence,phase+'.json'),J({phase,marks,calls:calls.map(({prompt,start,finish,done,aborted,responseBytes})=>({prompt,start,finish,done,aborted,responseBytes}))}));console.log('P74 E2E PASS '+phase);if(phase==='crash')app.exit(0);else app.quit()
 }catch(e){console.error(e.stack);fs.writeFileSync(path.join(evidence,phase+'-failed.json'),J({error:e.message,checks:marks,debug:debug()}));throw e}
}
