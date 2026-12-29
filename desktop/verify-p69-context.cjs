// P69 real Electron/preload/native SDK acceptance. Every HTTP request is
// intercepted with synthetic keys and models; use D: isolated profile only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {dialog,shell,safeStorage}=require('electron')
module.exports=async({win,db,store,action,update,state,app,save,schedulerTick,runtimeInfo})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE
 assert.ok(['p69-context','p69-context-reopen'].includes(phase))
 assert.match(path.basename(store),/^manbo-p3-test-/);assert.match(path.resolve(store),/^D:[\\/]/i)
 const key='offline-fixture-key',other='offline-fixture-key-B'
 const model='fixture-context-p69',alt='fixture-context-p69-alt',failModel='fixture-context-p69-fail',large='fixture-context-p69-large',unknown='fixture-p69-unknown'
 const reactiveVariants=['success','second','summaryfail','mixed','ambiguous','streamed','tool','savefail','cancel','responses'],reactiveName=v=>'fixture-context-p69-reactive-'+v
 const root=path.join(path.dirname(store),path.basename(store)+'-workspace'),rootB=root+'-B'
 const evidence=path.join(path.dirname(store),path.basename(store)+'-evidence');fs.mkdirSync(evidence,{recursive:true})
 const report={phase,checks:[],network:'all provider and gateway HTTP intercepted; actual Electron/native SDK'}
 const pass=name=>{report.checks.push(name);console.log('P69 PASS '+name)}
 const titleCalls=[]
 let chosenRoot=root
 dialog.showOpenDialog=async(_w,opts)=>{assert.ok(opts.properties.includes('openDirectory'));return {filePaths:[chosenRoot]}}
 dialog.showMessageBox=async()=>({response:0})
 shell.openExternal=async()=>{throw Error('Unexpected external navigation in fixture')}
 global.fetch=async(url,opt)=>{
   const u=new URL(url)
   assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(opt.redirect,'error')
   assert.ok(['Bearer '+key,'Bearer '+other].includes(opt.headers.Authorization))
   if(u.pathname==='/v1/models')return Response.json({success:true,forge_context_catalogue:1,data:[...reactiveVariants.map(v=>({id:reactiveName(v)})),{id:reactiveName('concurrent')},{id:large,context_window:1050000,max_input_tokens:922000,max_output_tokens:128000,recommended_input_tokens:256000},{id:model,input_modalities:['text','image'],context_window:24000,max_input_tokens:21000,max_output_tokens:3000},{id:alt,input_modalities:['text'],context_window:12000,max_input_tokens:10500,max_output_tokens:1500},{id:failModel,input_modalities:['text'],context_window:24000,max_input_tokens:21000,max_output_tokens:3000},{id:unknown,input_modalities:['text']}]})
   if(u.pathname==='/v1/chat/completions'){
     const b=JSON.parse(opt.body);assert.equal(b.stream,false)
     assert.ok(!JSON.stringify(b).includes('P69_MEMORY_PRIVATE_ALPHA'),'title must never get memory')
     titleCalls.push('synthetic');return Response.json({choices:[{finish_reason:'stop',message:{content:'{"title":"Synthetic context fixture"}'}}]})
   }
   throw Error('unexpected P69 fake gateway endpoint')
 }
 win.webContents.setBackgroundThrottling(false)
 const js=code=>win.webContents.executeJavaScript(code),sel=s=>'document.querySelector('+JSON.stringify(s)+')',has=s=>js('!!'+sel(s))
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 async function until(check,name,ms=80000){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await wait(70)}throw Error('P69 timeout: '+name+' / '+JSON.stringify({busy:state().busy,context:state().context,warning:state().warning,answer:active()?.messages?.at(-1)?.runState}))}
 const apply=async(type,value)=>{await action(type,value);update()}
 const active=()=>db.sessions.find(s=>s.id===db.active),session=id=>db.sessions.find(s=>s.id===id),answer=id=>session(id)?.messages.at(-1)
 const context=()=>state().context,memory=()=>state().projectMemory
 async function click(s){await until(()=>js('!!'+sel(s)+'&&!'+sel(s)+'.disabled'),'click '+s);await js(sel(s)+'.click()');await wait(60)}
 async function fill(s,v){await until(()=>has(s),'field '+s);await js('(()=>{const e='+sel(s)+',proto=e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')}
 async function settings(){if(!await has('.context-memory-settings'))await click('#context-meter');await until(()=>has('.context-memory-settings'),'context settings')}
 async function closeSettings(){if(await has('dialog.preferences')){await click('#settings-back');await until(async()=>!(await has('dialog.preferences')),'settings close')}}
 async function snap(name){await js('new Promise(r=>setTimeout(r,400))');win.webContents.invalidate();await wait(150);await win.webContents.capturePage();await wait(150);const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(evidence,name+'.png'),img.toPNG())}
 async function select(id){await closeSettings();if(db.active!==id)await apply('select',id);await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession=== '+JSON.stringify(id)),'selected session')}
 async function send(text,id=db.active,expected='succeeded'){
   await closeSettings();assert.equal(db.active,id)
   const n=session(id).messages.length
   await apply('send',{text,attachmentIds:[],documentIds:[]})
   await until(()=>session(id).messages.length>n&&!state().tasks.some(t=>t.id===id)&&answer(id)?.runState!=='running','send terminal '+text.slice(0,45))
   assert.equal(answer(id).runState,expected,JSON.stringify({error:answer(id).error,text:answer(id).text,result:answer(id).runState}))
   return answer(id)
 }
 const nat=id=>session(id).native?.data
 const nativeSummary=id=>nat(id)?.messages.filter(m=>m.type==='compaction'&&m.status==='completed')||[]
 const oldText='P69_OLD_EXACT '+('old synthetic history alpha beta gamma delta. '.repeat(400))
 const recentText='P69_RECENT_EXACT recent small turn'
 const assertNoRaw=id=>assert.ok(!JSON.stringify(nat(id)).includes('P69_MEMORY_PRIVATE_ALPHA'),'native transfer excludes raw project memory')
 async function newProjectChat(project){await closeSettings();await apply('projectNew',project);await apply('model',model);return db.active}
 async function setAuto(enabled){await settings();if(context().autoCompact===enabled){await closeSettings();return}const prior=context().revision;await click('#context-auto-compact');if(enabled){assert.equal(context().autoCompact,false);assert.equal(context().revision,prior);await click('#context-auto-confirm')}await until(()=>context().autoCompact===enabled,'auto explicit setting');await closeSettings()}
 async function compact(id,expected='succeeded'){
   await settings();const count=session(id).messages.length,priorRun=context().compaction?.runId
   assert.equal(await has('#context-compact'),false)
   // Offline fixture only. Exercise the isolated SDK checkpoint without a user action.
   await apply('contextCompact',{sessionId:id,model:session(id).model,revision:context().revision})
   await until(()=>context().compaction?.outcome===expected&&context().compaction?.runId!==priorRun&&!state().tasks.some(t=>t.id===id),'manual compact '+expected)
   assert.equal(session(id).messages.length,count,'manual compaction must not invent chat turn')
   await snap('manual-result-'+expected);await closeSettings()
 }
 async function writeReport(){assert.ok(!fs.readFileSync(path.join(store,'sessions.dat')).includes(Buffer.from('P69_MEMORY_PRIVATE_ALPHA')),'encrypted storage no raw project memory');assert.ok(!fs.readFileSync(path.join(store,'sessions.dat')).includes(Buffer.from(key)));fs.writeFileSync(path.join(evidence,phase+'.json'),JSON.stringify(report,null,2))}
 if(phase==='p69-context-reopen'){
   const prev=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json'),'utf8'))
   assert.equal(db.profile,prev.profile);assert.equal(db.active,prev.failed)
   const previousReactive=prev.reactiveIds?.success;if(previousReactive){await select(previousReactive);assert.equal(context().observedInput,59904);assert.equal(nativeSummary(previousReactive).length,1);await select(prev.failed)}
   if(prev.parallelReactive)for(const [id,nativeId] of prev.parallelReactive){
     await select(id);assert.equal(context().observedInput,59904);assert.equal(nativeSummary(id).length,1);assert.equal(nat(id).info.id,nativeId)
   }
   await select(prev.failed)
   assert.equal(context().hold,true);assert.equal(context().compaction?.outcome,'failed')
   assert.deepEqual(nat(prev.failed),prev.failedNative);assert.equal(session(prev.a).native.data.info.id,prev.nativeID)
   assert.ok(nativeSummary(prev.a).length===1)
   assert.equal(context().autoCompact,false,'durable fail-closed auto preference survived restart')
   assert.equal(context().effectiveAuto,false)
   await select(prev.a);assert.equal(memory().enabled,false,'durable fail-closed project memory survived restart')
   assert.ok(memory().entries.some(x=>x.id===prev.note),'reviewed memory preserved but disabled')
   await apply('memoryEnable',{enabled:true,revision:memory().revision})
   await apply('contextAuto',{enabled:true,revision:context().revision,resume:true})
   assert.equal(context().autoCompact,true);assert.equal(memory().enabled,true)
   await send('P69_POST_COMPACT P69_MEMORY_EXPECT alpha-contract after cold restart',prev.a)
   assertNoRaw(prev.a)
   assert.ok(answer(prev.a).memoryRefs.some(r=>r.id===prev.note))
   await settings();await snap('reopen-context-memory')
   await click('[data-memory-remove="'+prev.note+'"]');await click('#memory-remove-confirm')
   await until(()=>!memory().entries.some(x=>x.id===prev.note),'explicit deletion')
   await closeSettings();await send('P69_POST_COMPACT P69_MEMORY_ABSENT alpha-contract after delete',prev.a)
   assert.deepEqual(answer(prev.a).memoryRefs||[],[]);assertNoRaw(prev.a)
   pass('cold restart proves both failed-save fallbacks persisted disabled, same encrypted native ID/summary and failed-session hold; explicit re-enable retrieves note, deletion prevents later recall')
   await writeReport();console.log('P69 CONTEXT REOPEN ACCEPTANCE OK');app.quit();return
 }
 assert.equal(db.key,'')
 fs.mkdirSync(root,{recursive:true});fs.mkdirSync(rootB,{recursive:true});fs.writeFileSync(path.join(root,'view.txt'),'P69_CONTEXT_TOOL_RESULT\n');fs.writeFileSync(path.join(root,'recent.txt'),'P69_RECENT_TOOL_RESULT\n');fs.writeFileSync(path.join(rootB,'view.txt'),'P69_FOREIGN_FIXTURE\n')
 await apply('login',key);await apply('folder');await apply('model',model)
 const profile=db.profile,a=db.active,projectA=active().projectId
 assert.deepEqual([context().limit,context().input,context().output,context().source,context().autoCompact],[24000,21000,3000,'gateway',true])
 assert.equal(memory().enabled,false);assert.equal(memory().entries.length,0)
 assert.equal(db.contextPreferences?.[profile],undefined,'new login uses default without explicit setting')
 await settings();assert.equal(await js(sel('#context-auto-compact')+'.checked'),true,'default enabled in real renderer');await closeSettings()
 await send(oldText,a);await send(recentText+' P69_RECENT_TOOL_PAIR',a);assert.equal(answer(a).text,'P69_RECENT_TOOL_OK')
 const nativeID=nat(a).info.id,originalUI=structuredClone(session(a).messages),prevUsage=context().used
 assert.equal(nativeSummary(a).length,0);assert.ok(prevUsage>0)
 const retainedNativeTool=nat(a).messages.filter(m=>m.type==='assistant'&&JSON.stringify(m).includes('P69_RECENT_TOOL_RESULT'));assert.ok(retainedNativeTool.length>0&&retainedNativeTool.some(m=>JSON.stringify(m).includes('recent.txt')&&JSON.stringify(m).includes('read_file')))
 await compact(a);assert.equal(nativeSummary(a).length,1);assert.equal(nat(a).info.id,nativeID)
 assert.deepEqual(session(a).messages,originalUI,'full visible conversation unchanged by compact')
 assert.ok(JSON.stringify(nat(a)).includes('P69_OLD_EXACT'),'full old native transfer retained')
 for(const row of retainedNativeTool)assert.deepEqual(nat(a).messages.find(item=>item.id===row.id),row,'complete prior native tool record unchanged')
 assert.ok(context().used<prevUsage,'compacted SDK context estimate is smaller')
 await send('P69_POST_COMPACT P69_RETAINED_TOOL_EVIDENCE P69_TOOL_ROUND',a);assert.equal(answer(a).text,'P69_CONTEXT_TOOL_OK')
 pass('actual same-model manual SDK summary, native ID/chat and exact original recent tool record preserved; after re-import old raw history omitted, recent exact tool evidence retained by SDK transcript, new native tool works')
 const largeSession=await newProjectChat(projectA);await apply('model',large)
 assert.deepEqual([context().limit,context().advertisedInput,context().advertisedOutput,context().recommendedInput,context().input,context().output,context().effectiveTrigger],[1050000,922000,128000,256000,256000,32768,230400])
 await send('P69_LARGE_ROUTE_CONTRACT',largeSession);assert.match(answer(largeSession).text,/^P69_LARGE_ACTUAL_WIRE_(\d+)$/)
 assert.equal(context().trigger,230400,'real SDK reports the configured working-input trigger without deducting output twice')
 assert.ok(context().used>0);assert.equal(context().usageSource,'sdk-estimate')
 pass('real SDK 1.05M hard / 256K working input, 230400 native trigger, distinct nonzero estimate; '+answer(largeSession).text)
 await select(a)
 // Ordinary turns only: real SDK receives a structured 400 before any
 // stream/tool, emits the native summary, and resumes the SAME user input.
 const reactiveIds={}
 const beforeLearning=()=>JSON.stringify(db.contextWindowAdjustments??{})
 // Two actual workers with one route. Both admissions pin the unknown 256K
 // input before the first clean 400. One durable learned row is sufficient,
 // but each native session needs its own one-time permit and summary.
 const parallelReactive=[]
 for(const letter of ['A','B']){
   const id=await newProjectChat(projectA);await apply('model',reactiveName('concurrent'))
   assert.equal(context().input,256000)
   await send('P69_REACTIVE_SEED historical material P69_CONCURRENT_'+letter+' '+('previous exact evidence. '.repeat(700)),id)
   parallelReactive.push([id,nat(id).info.id])
 }
 const [parallelA,parallelB]=parallelReactive.map(([id])=>id)
 const reactiveStart=beforeLearning()
 for(const [id,letter] of [[parallelA,'A'],[parallelB,'B']]){
   await select(id)
   assert.equal(context().input,256000)
   await apply('send',{text:'P69_REACTIVE_CURRENT P69_CONCURRENT_'+letter,attachmentIds:[],documentIds:[]})
   assert.ok(state().tasks.some(t=>t.id===id),'native turn admitted')
   assert.equal(context().input,256000,'same initial budget pinned to active worker')
 }
 assert.equal(beforeLearning(),reactiveStart,'both native jobs admitted before the first refusal is learned')
 assert.ok(state().tasks.some(t=>t.id===parallelA)&&state().tasks.some(t=>t.id===parallelB),'two native jobs overlap')
 await until(()=>[parallelA,parallelB].every(id=>!state().tasks.some(t=>t.id===id)&&['succeeded','failed','interrupted'].includes(answer(id).runState)),'two reactive turns settle')
 for(const [letter,[id,nativeId]] of [['A',parallelReactive[0]],['B',parallelReactive[1]]]){
   assert.equal(answer(id).runState,'succeeded',JSON.stringify({text:answer(id).text,error:answer(id).error}))
   assert.equal(answer(id).text,'P69_REACTIVE_RECOVERED_'+letter)
   assert.equal(nat(id).info.id,nativeId)
   assert.equal(nativeSummary(id).length,1)
   assert.equal(nat(id).messages.filter(m=>m.type==='user'&&JSON.stringify(m).includes('P69_REACTIVE_CURRENT')).length,1)
   assert.equal(session(id).messages.filter(m=>m.role==='user'&&m.text==='P69_REACTIVE_CURRENT P69_CONCURRENT_'+letter).length,1)
   assert.equal(answer(id).tools?.length||0,0)
   await select(id);assert.equal(context().observedInput,59904)
 }
 pass('two concurrent native sessions share one durable learned window, exactly one private summary and original user in each, zero tools/replay')
 for(const variant of reactiveVariants){
   const id=await newProjectChat(projectA);reactiveIds[variant]=id;await apply('model',reactiveName(variant))
   await send('P69_REACTIVE_SEED historical material '+('previous exact evidence. '.repeat(700)),id)
   const old=structuredClone(nat(id)),n=session(id).messages.length,prior=beforeLearning()
   if(variant==='success'||variant==='responses'){
     if(variant==='responses'){
       db.protocolFacts={scope:JSON.stringify([db.profile,null]),responses:[reactiveName(variant)],checkedAt:Date.now()}
       await apply('chatProtocol','responses')
     }
     await send('P69_REACTIVE_CURRENT',id)
     assert.equal(answer(id).text,'P69_REACTIVE_RECOVERED')
     assert.equal(nat(id).info.id,old.info.id)
     assert.equal(nativeSummary(id).length,1)
     assert.equal(nat(id).messages.filter(m=>m.type==='user'&&JSON.stringify(m).includes('P69_REACTIVE_CURRENT')).length,1,'same original native user')
     assert.equal(context().observedInput,59904,'verified rejection narrowed next working input')
     const windowValue=input=>({sessionId:id,model:active().model,revision:context().revision,input})
     await apply('contextWindow',windowValue(32000));assert.equal(context().input,32000)
     await assert.rejects(action('contextWindow',windowValue(60000)),'manual cannot override verified lower bound')
     await apply('contextWindow',windowValue(null));assert.equal(context().input,59904,'reset only removes manual preference')

   }else if(variant==='savefail'){
     const tmp=path.resolve(store,'sessions.dat.tmp'),write=fs.writeFileSync
     let faults=0
     fs.writeFileSync=function(file,...args){
       if(typeof file==='string'&&path.resolve(file)===tmp&&!faults&&beforeLearning()!==prior){faults++;throw Error('P69 reactive durable learning save fault')}
       return Reflect.apply(write,this,[file,...args])
     }
     try{
       await apply('send',{text:'P69_REACTIVE_CURRENT',attachmentIds:[],documentIds:[]})
       await until(()=>session(id).messages.length>n&&!state().tasks.some(t=>t.id===id),'reactive save failure')
     }finally{fs.writeFileSync=write}
     assert.equal(faults,1);assert.notEqual(answer(id).runState,'succeeded');assert.deepEqual(nat(id),old)
     assert.equal(beforeLearning(),prior)
     // The durable hold must explicitly be reset before the following tests.
     await apply('contextAuto',{enabled:true,revision:context().revision,resume:true})
   }else if(variant==='cancel'){
     await apply('send',{text:'P69_REACTIVE_CURRENT',attachmentIds:[],documentIds:[]})
     await until(()=>state().tasks.some(t=>t.id===id),'reactive cancellation admitted')
     await apply('stop')
     await until(()=>!state().tasks.some(t=>t.id===id),'reactive stop')
     assert.notEqual(answer(id).runState,'succeeded')
     assert.equal(nativeSummary(id).length,0)
     assert.equal(beforeLearning(),prior)
   }else{
     await send('P69_REACTIVE_CURRENT',id,'failed')
     assert.equal(nativeSummary(id).length,0)
     if(['second','summaryfail'].includes(variant)){
       assert.deepEqual(nat(id),old);assert.equal(context().observedInput,59904,'failed recovery retains learned lower bound')
     }else{assert.equal(beforeLearning(),prior,'unsafe/mixed or after tool rejection cannot learn/replay')}
   }
   if(variant==='responses')await apply('chatProtocol','chat')
   assert.equal(session(id).messages.filter(m=>m.role==='user'&&m.text==='P69_REACTIVE_CURRENT').length,1,'no duplicate visible user')
 }
 await select(a)
 pass('reactive Chat and Responses native same-user recovery; second denial, summary failure, mixed receipt, ambiguous/streamed error, prior tool, disk-save failure and cancel fail closed')
 // Exact capacity metadata and explicit unknown-window fallback are tied to selected model.
 await apply('model',alt);assert.deepEqual([context().limit,context().input,context().output],[12000,10500,1500]);assert.equal(context().used,null)
 await apply('model',unknown);assert.equal(context().knownWindow,false);assert.equal(context().source,'local')
 await settings();await snap('unknown-model-window');await closeSettings();await apply('model',model)
 assert.equal(context().limit,24000)
 pass('model switch recalculates exact advertised budget without replaying old model usage; unknown model uses labelled conservative local budget')
 fs.writeFileSync(path.join(root,'repeat.txt'),'P69_LARGE_READ '+'z'.repeat(1500))
 for(let i=2;i<19;i++)fs.writeFileSync(path.join(root,'step'+i+'.txt'),'step '+i)
 const streamChat=await newProjectChat(projectA)
 const wc=win.webContents,originalSend=wc.send,packets=[]
 wc.send=function(channel,data,...rest){
   if(channel==='state'&&data?.kind==='forge-answer-v1')packets.push(data)
   return originalSend.call(this,channel,data,...rest)
 }
 try{
   await apply('send',{text:'P69_STREAM_PROGRESS',attachmentIds:[],documentIds:[]})
   await until(()=>answer(streamChat)?.runState==='succeeded','progress stream')
   assert.ok(packets.length>=2,'expected incremental state events, got '+packets.length)
   assert.ok(packets.every(p=>p.active===streamChat&&p.turnId===answer(streamChat).turnId&&!p.sessions&&!p.tools))
   assert.ok(answer(streamChat).text.includes('step5'))
   pass('Real worker streamed '+packets.length+' scoped progress packets before final full state')
 }finally{wc.send=originalSend}
 if(process.env.MANBO_TEST_REAL_IDLE==='1'){
   const prior=runtimeInfo(),id=nat(streamChat).info.id,started=Date.now()
   assert.ok(prior?.pid&&Number.isSafeInteger(prior.pid))
   const privateBytes=Number(require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','(Get-Process -Id '+prior.pid+').PrivateMemorySize64'],{windowsHide:true,encoding:'utf8'}).trim())
   assert.ok(privateBytes>0)
   await until(()=>!runtimeInfo(),'release idle runtime',195000)
   await until(()=>{try{process.kill(prior.pid,0);return false}catch(e){return e.code==='ESRCH'}},'old host exit')
   const elapsed=Date.now()-started
   assert.ok(elapsed>=170000&&elapsed<195000)
   await send('P69_AFTER_IDLE',streamChat)
   assert.equal(nat(streamChat).info.id,id);assert.notEqual(runtimeInfo().pid,prior.pid)
   assert.equal(answer(streamChat).text,'P69_CONTEXT_REPLY')
   pass('Verified idle host exit after '+elapsed+'ms; private bytes before release '+privateBytes+'; same native session resumed in new host')
 }
 const long=await newProjectChat(projectA)
 await send('P69_LONG_RUN',long)
 assert.equal(answer(long).text,'P69_LONG_DONE')
 assert.equal(JSON.stringify(nat(long)).split('P69_LARGE_READ').length,3)
 pass('Repeated reads folded only on wire, original pair retained and final response within 20 primary requests')
 await select(a)
 // Use real settings interactions to create one reviewed manual memory.
 await settings();await click('#memory-add');await fill('#memory-title','alpha-contract');await fill('#memory-content','P69_MEMORY_PRIVATE_ALPHA is the reviewed synthetic project contract.')
 await click('#memory-save');await until(()=>memory().entries.length===1,'private note saved')
 const note=memory().entries[0].id
 assert.equal(memory().enabled,false);await snap('memory-created-disabled')
 await closeSettings()
 const m=await newProjectChat(projectA)
 await send('P69_MEMORY_ABSENT alpha-contract before explicit enable',m);assert.deepEqual(answer(m).memoryRefs||[],[]);assertNoRaw(m)
 await settings();await click('#project-memory-enabled');await until(()=>memory().enabled,'memory opt-in');await closeSettings()
 await send('项目约定：界面默认显示中文',m)
 assert.equal(memory().suggestions[0].content,'界面默认显示中文');assert.equal(memory().entries.length,1)
 await apply('autoSessionTitles',true)
 await send('P69_MEMORY_EXPECT alpha-contract P69_TOOL_ROUND',m);assert.equal(answer(m).text,'P69_CONTEXT_TOOL_OK');assertNoRaw(m)
 assert.ok(answer(m).memoryRefs.some(r=>r.id===note))
 await until(()=>has('details.memory-refs'),'same-turn explicit memory references')
 await click('details.memory-refs summary');await snap('memory-reference')
 await send('ZEBRAFISH_NO_RECALL orchestral astronomy',m);assert.deepEqual(answer(m).memoryRefs||[],[]);assertNoRaw(m)
 // A second project never receives an Alpha note even for a matching keyword.
 await apply('newChat');chosenRoot=rootB;await apply('folder');await apply('model',model)
 const b=db.active;assert.notEqual(active().projectId,projectA);assert.equal(memory().enabled,false);assert.equal(memory().entries.length,0)
 await send('P69_MEMORY_ABSENT alpha-contract foreign project',b)
 await apply('logout');await apply('login',other);assert.notEqual(db.profile,profile);assert.equal(memory().entries.length,0);assert.equal(context().autoCompact,true)
 await apply('logout');await apply('login',key);assert.equal(db.profile,profile);await select(m);assert.ok(memory().enabled&&memory().entries.some(x=>x.id===note))
 pass('explicit project memory opt-in, relevant retrieved reference on primary and same-turn tool continuation, raw memory not persisted/re-sent for unrelated request, project and account isolation')
 // Scheduled and assistant sessions cannot use project memory or auto-compaction.
 const scheduled=await newProjectChat(projectA);await send('P69_HIGH_USAGE',scheduled);assert.equal(context().providerInput,20000);assert.equal(nativeSummary(scheduled).length,0);const startAt=Date.now()+180000
 await apply('scheduleSave',{name:'P69 synthetic scheduled memory exclusion',prompt:'P69_MEMORY_ABSENT alpha-contract scheduled exclusion',sessionId:scheduled,model,kind:'once',startAt,maxRuns:1,enabled:false})
 const row=state().schedules.find(s=>s.sessionId===scheduled)
 assert.ok(row);await apply('scheduleRun',{id:row.id,revision:row.revision})
 await until(()=>state().schedules.find(s=>s.id===row.id)?.history?.at(-1)?.outcome==='succeeded','scheduled exclusion')
 assert.deepEqual(answer(scheduled).memoryRefs||[],[]);assertNoRaw(scheduled);assert.equal(nativeSummary(scheduled).length,0)
 const team=await newProjectChat(projectA)
 await apply('teamSend',{text:'P69_MEMORY_EXPECT alpha-contract coordinate synthetic analysis',tasks:[{model:alt,task:'P69_MEMORY_ABSENT alpha-contract check contract one'},{model:model,task:'P69_MEMORY_ABSENT alpha-contract check contract two'}],attachmentIds:[],documentIds:[]})
 await until(()=>!state().tasks.some(t=>t.id===team)&&answer(team)?.runState==='succeeded','actual team read-only analysis')
 assert.ok(answer(team).team?.length===2&&answer(team).team.every(r=>r.result==='P69_CONTEXT_REPLY'),'both actual native child calls completed')
 assert.ok(answer(team).memoryRefs.some(r=>r.id===note));assertNoRaw(team)
 pass('actual scheduled and two collaboration child SDK requests exclude project memory and compaction; foreground leader alone receives relevant memory')
 // Automatic compaction. Initial default was verified above; the injected
 // reactive save fault required an explicit re-enable for this profile.
 assert.equal(context().autoCompact,true);assert.equal(db.contextPreferences?.[profile]?.autoCompact??true,true)
 const aut=await newProjectChat(projectA);await send(oldText,aut);await send(recentText,aut);await send('P69_HIGH_USAGE',aut)
 assert.equal(context().providerInput,20000);assert.equal(nativeSummary(aut).length,0)
 const highNativeID=nat(aut).info.id
 assert.equal(context().effectiveAuto,true)
 const {syntheticPair}=await import(require('node:url').pathToFileURL(path.join(path.dirname(__dirname),'scripts/p681-fixture-image.mjs')).href)
 const bytes=syntheticPair()[0].toString('base64')
 const imported=await js('window.manbo.images.import('+JSON.stringify(aut)+',{mime:"image/png",bytes:Uint8Array.from(atob('+JSON.stringify(bytes)+'),c=>c.charCodeAt(0))})')
 assert.ok(!imported?.error);const ids=session(aut).imageDraft.map(r=>r.id),count=session(aut).messages.length
 await assert.rejects(action('send',{text:'P69_MUST_NOT_RUN',attachmentIds:ids,documentIds:[]}),'high context must refuse private turn before native request')
 assert.equal(session(aut).messages.length,count);assert.deepEqual(session(aut).imageDraft.map(r=>r.id),ids);assert.ok(!state().tasks.length)
 assert.ok(!(await js('window.manbo.images.draft('+JSON.stringify(aut)+',[])'))?.error)
 await send('P69_POST_COMPACT P69_MEMORY_EXPECT alpha-contract auto',aut)
 assert.equal(nativeSummary(aut).length,1);assert.equal(nat(aut).info.id,highNativeID);assert.equal(context().compaction?.reason,'auto');assert.equal(context().compaction?.outcome,'succeeded')
 assertNoRaw(aut);assert.ok(answer(aut).memoryRefs.some(r=>r.id===note))
 await settings();await snap('auto-compaction-completed');await closeSettings()
 pass('automatic compaction (initial default verified separately), actual high provider token use; high attachment blocked with drafts retained; one native automatic summary, memory only primary, same native ID')
 // Recorded opt-out cannot be overridden by newer defaults or another identity.
 await setAuto(false);assert.equal(db.contextPreferences[profile].autoCompact,false)
 await apply('logout');await apply('login',other);assert.equal(context().autoCompact,true)
 await apply('logout');await apply('login',key);assert.equal(context().autoCompact,false);await select(aut)
 pass('explicit auto opt-out remains disabled after identity switch; other new account retains enabled default')
 // 429 must not replace the old checkpoint or retry after a failed paid request.
 await setAuto(false)
 const failed=await newProjectChat(projectA);await send(oldText,failed);await send('P69_FAIL_COMPACT '+recentText,failed)
 const failedNative=structuredClone(nat(failed))
 await setAuto(true)
 await compact(failed,'failed');assert.deepEqual(nat(failed),failedNative);assert.equal(context().hold,true)
 assert.equal(nativeSummary(failed).length,0);await wait(400);assert.equal(context().compaction?.outcome,'failed')
 pass('actual failed manual summary HTTP429 retains old checkpoint and history, sets automatic hold, no retry or background replacement')
 // A failed automatic summary before any primary model request must leave
 // both the previous native context and the ability to explicitly compress.
 await setAuto(false)
 const autoFail=await newProjectChat(projectA);await apply('model',failModel);await send(oldText,autoFail);await send(recentText,autoFail);await send('P69_HIGH_USAGE',autoFail)
 const autoFailNative=structuredClone(nat(autoFail))
 await setAuto(true)
 assert.equal(context().providerInput,20000);assert.equal(context().effectiveAuto,true)
 await send('P69_AUTO_FAIL_REQUEST',autoFail,'failed')
 assert.deepEqual(nat(autoFail),autoFailNative);assert.equal(context().hold,true)
 assert.equal(context().compaction?.reason,'auto');assert.equal(context().compaction?.outcome,'failed')
 assert.equal(context().canCompact,true);assert.ok(!session(autoFail).recovery?.length)
 await compact(autoFail,'failed')
 assert.deepEqual(nat(autoFail),autoFailNative);assert.equal(context().hold,true)
 await apply('model',model);assert.equal(context().canCompact,true)
 await compact(autoFail,'succeeded');assert.equal(nat(autoFail).info.id,autoFailNative.info.id);assert.equal(context().hold,false);assert.equal(nativeSummary(autoFail).length,1)
 pass('automatic summary HTTP429 before primary cannot create a false recovery barrier; previous checkpoint retained, auto held, explicit manual retry remains available')
 await select(failed)
 // Inject only one exact synthetic atomic-save failure. The subsequent
 // fallback save really succeeds; inspect its decrypted fixture record to
 // prove a restart cannot silently re-enable memory/automatic compaction.
 async function failOneSave(type,value){
   const tmp=path.resolve(store,'sessions.dat.tmp'),original=fs.writeFileSync
   assert.equal(path.dirname(tmp),path.resolve(store));assert.equal(fs.realpathSync.native(store),path.resolve(store));assert.ok(!fs.existsSync(tmp))
   let injected=0,completed=0
   fs.writeFileSync=function(file,...args){
     if(typeof file==='string'&&path.resolve(file)===tmp){
       assert.equal(args[1]?.flush,true,'durable context/memory mutation')
       if(!injected++){throw Error('P69 isolated single disk-write fault')}
       completed++
     }
     return Reflect.apply(original,this,[file,...args])
   }
   try{await assert.rejects(action(type,value))}finally{fs.writeFileSync=original}
   assert.equal(injected,2,'initial durable write failed once and fallback attempted')
   assert.equal(completed,1,'fallback durable writer actually succeeded')
   const synthetic=await require('./read-fixture-session.cjs')(store,safeStorage)
   assert.equal(synthetic.profile,profile);assert.equal(synthetic.key,key)
   return synthetic
 }
 assert.equal(memory().enabled,true)
 let persisted=await failOneSave('memoryEnable',{enabled:false,revision:memory().revision})
 assert.equal(memory().enabled,false);assert.equal(memory().storageFault,true)
 assert.equal(persisted.projectMemory[profile][projectA].enabled,false)
 assert.ok(persisted.projectMemory[profile][projectA].entries.some(r=>r.id===note))
 await select(a);await send('P69_MEMORY_ABSENT alpha-contract disabled by durable fallback',a)
 assert.deepEqual(answer(a).memoryRefs||[],[]);await select(failed)
 assert.equal(context().autoCompact,true)
 persisted=await failOneSave('contextAuto',{enabled:false,revision:context().revision})
 assert.equal(persisted.contextPreferences[profile].autoCompact,false)
 assert.equal(context().autoCompact,false);assert.equal(context().effectiveAuto,false);assert.equal(context().hold,true)
 pass('actual one-shot atomic save faults persist fail-closed memory/auto disable; no raw retrieval while disabled; preferences intentionally remain disabled for cold reopen')
 fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify({reactiveIds,parallelReactive,profile,a,nativeID,failed,failedNative,note}))
 await writeReport();console.log('P69 CONTEXT ACCEPTANCE OK');app.quit()
}
