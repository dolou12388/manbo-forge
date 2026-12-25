const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog,shell}=require('electron')
module.exports=async({win,db,store,action,update,state,app})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE,key='offline-fixture-key',leader='fixture-graph-p70-leader',front='fixture-graph-p70-front',back='fixture-graph-p70-back'
 assert.match(path.basename(store),/^manbo-p3-test-/);assert.match(path.resolve(store),/^D:[\\/]/i)
 const root=path.join(path.dirname(store),path.basename(store)+'-graph-workspace'),evidence=path.join(path.dirname(store),path.basename(store)+'-evidence')
 fs.mkdirSync(root,{recursive:true});fs.mkdirSync(evidence,{recursive:true})
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),act=async(type,value)=>{await action(type,value);update()}
 const active=()=>db.sessions.find(s=>s.id===db.active),answer=()=>active().messages.at(-1),checks=[]
 const pass=x=>{checks.push(x);console.log('P70 GRAPH PASS '+x)}
 const until=async(f,label,ms=90000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await f())return;await wait(70)}throw Error('Graph timeout '+label+' '+JSON.stringify({answer:answer(),active:db.active,busy:state().busy}))}
 const settled=async (label,n)=>until(()=>active().messages.length>n&&!state().tasks.some(t=>t.id===db.active)&&answer()?.runState!=='running',label)
 let network=0
 global.fetch=async(url,opt)=>{
  const u=new URL(url),a=opt?.headers?.Authorization
  if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&a==='Bearer '+key)return Response.json({success:true,data:[leader,front,back].map(id=>({id,input_modalities:['text'],context_length:120000,max_input_tokens:110000,max_output_tokens:4096}))})
  network++;throw Error('P70 graph fixture unexpected network')
 }
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]})
 dialog.showMessageBox=async(_w,o)=>{assert.match(o.message,/重试/);assert.equal(o.defaultId,0);return {response:1}}
 shell.openExternal=async()=>{throw Error('unexpected external navigation')}
 win.webContents.setBackgroundThrottling(false)
 async function click(sel){await until(()=>js('!!document.querySelector('+JSON.stringify(sel)+')'),'selector '+sel);await js('document.querySelector('+JSON.stringify(sel)+').click()');await wait(100)}
 async function choose(sel,value){await until(()=>js('!!document.querySelector('+JSON.stringify(sel)+')'),'select '+sel);await js('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))})()');await wait(120)}
 async function input(v){await js('(()=>{const e=document.querySelector("textarea[aria-label=输入消息]");e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("select",{bubbles:true}))})()');await wait(150)}
 async function shot(name){await wait(100);const img=await win.webContents.capturePage();if(!img.isEmpty())fs.writeFileSync(path.join(evidence,name+'.png'),img.toPNG())}
 const send=(text,budget=256000)=>act('autoSend',{text,mode:'graph',limit:2,budget})
 function verifyBudget(a){const q=a.graph.leaderReceipt;assert.ok(q&&q.requests>=1&&q.providerTokens>=420);const r=a.team.filter(x=>!x.reused&&x.budget);const sum=q.reserved+r.reduce((n,x)=>n+x.budget.reserved,0);assert.ok(sum<=a.graph.budget);assert.ok(r.every(x=>x.budget.providerTokens>=0));return sum}
 if(phase==='p70-graph-reopen'){
   const old=JSON.parse(fs.readFileSync(path.join(evidence,'resume.json')))
   assert.equal(db.profile,old.profile);const s=db.sessions.find(x=>x.id===old.session)
   assert.ok(s);const a=s.messages.find(x=>x.turnId===old.turn&&x.role==='assistant')
   assert.equal(a.graph.status,'completed');assert.ok(a.team.some(r=>r.reused));assert.ok(a.team.every(r=>r.status==='已完成'))
   assert.equal(s.native.data.info.id,old.native)
   assert.equal(state().tasks.length,0);assert.equal(network,0)
   pass('cold reopen preserves graph completion, reused evidence and native session; no automatic model tasks')
   fs.writeFileSync(path.join(evidence,'reopen.json'),JSON.stringify(checks));console.log('P70 GRAPH REOPEN ACCEPTANCE OK');app.quit();return
 }
 assert.equal(db.key,'');fs.writeFileSync(path.join(root,'a.txt'),'GRAPH_A_ORIGINAL')
 await act('login',key);await act('folder');await act('model',leader)
 await act('saveAgentProfile',{name:'Design',model:front,capability:'界面设计和实施方案',enabled:true})
 await act('saveAgentProfile',{name:'Review',model:back,capability:'验证和审查',enabled:true})
 await click('#settings-open');await click('#team-open');await click('#auto-enable');await choose('#auto-route','graph');await choose('#auto-limit','2');await choose('#graph-budget','256000');await shot('graph-settings')
 await click('#settings-back');await input('P70_GRAPH_OK');const n=active().messages.length;await until(()=>js('!!document.querySelector("#send")&&!document.querySelector("#send").disabled'),'graph UI send enabled');await shot('graph-composer-ready');await click('#send')
 await settled('actual graph UI dispatch',n);assert.equal(answer().runState,'succeeded',answer().error);assert.equal(answer().text,'P70_GRAPH_DONE');assert.equal(answer().graph.status,'completed');assert.equal(answer().team.length,3);verifyBudget(answer())
 assert.ok(answer().team.every(r=>r.status==='已完成'));assert.deepEqual(answer().team[2].dependsOn,['T1','T2']);assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'GRAPH_A_ORIGINAL')
 await click('details.tw-shell > summary');await shot('graph-completed')
 pass('actual configured UI, two models plus graph leader, dependencies and bounded real model receipts, no child writes')
 let count=active().messages.length;await send('P70_GRAPH_COLLISION');await settled('collision',count);assert.equal(answer().text,'P70_GRAPH_COLLISION_OK');assert.equal(answer().graph.status,'rejected');assert.match(answer().graph.error,/文件冲突/);assert.ok(!answer().team?.length)
 pass('actual leader conflicting independent proposed path is rejected before any child admission')
 count=active().messages.length;await send('P70_GRAPH_FAIL');await settled('partial failure',count);assert.equal(answer().text,'P70_GRAPH_PARTIAL_OK');assert.equal(answer().graph.status,'partial');assert.deepEqual(answer().team.map(r=>r.status),['已完成','失败','依赖未完成'])
 await click('details.tw-shell:last-of-type > summary').catch(async()=>{const ids=await js('[...document.querySelectorAll("details.tw-shell>summary")].length');await js('[...document.querySelectorAll("details.tw-shell>summary")].at(-1).click()')})
 // Only latest partial graph may be explicitly retried. If state opened a
 // different details panel, open the last graph directly.
 if(!await js('!!document.querySelector("[data-graph-retry]")'))await js('[...document.querySelectorAll("details.tw-shell>summary")].at(-1).click()')
 await until(()=>js('!!document.querySelector("[data-graph-retry]")'),'visible retry')
 count=active().messages.length;await click('[data-graph-retry]');await settled('explicit resume',count)
 assert.equal(answer().text,'P70_GRAPH_RESUME_OK');assert.equal(answer().graph.status,'completed');assert.ok(answer().team[0].reused);assert.equal(answer().team[0].allocation,undefined);assert.ok(answer().team.slice(1).every(r=>!r.reused&&r.status==='已完成'));assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'GRAPH_A_ORIGINAL');verifyBudget(answer())
 pass('failed dependency never launched, user approved explicit resume skips completed paid task, truly read-only leader')
 const saved={profile:db.profile,session:db.active,turn:answer().turnId,native:active().native.data.info.id};fs.writeFileSync(path.join(evidence,'resume.json'),JSON.stringify(saved))
 // A separate graph runs with actual outside edit while first wave active.
 count=active().messages.length;await send('P70_GRAPH_STALE');await until(()=>answer()?.team?.[0]?.status==='分析中','stale wave started')
 fs.writeFileSync(path.join(root,'a.txt'),'GRAPH_A_EXTERNAL');await settled('external conflict',count);assert.equal(answer().text,'P70_GRAPH_STALE_OK',answer().error);assert.ok(answer().team.some(r=>r.status==='文件冲突'));assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'GRAPH_A_EXTERNAL');assert.ok(!state().approval)
 pass('external edit after graph admission blocks descendant and actual attempted leader overwrite, no approval granted')
 // Use a fresh conversation for hard preflight bound; no model request should reach transport.
 await act('newChat');await act('model',leader)
 count=active().messages.length;await send('P70_GRAPH_BUDGET_MUST_NOT_RUN '+'x'.repeat(23960),64000)
 await settled('actual budget exhaustion',count);assert.equal(answer().runState,'failed');assert.ok(answer().graph.leaderReceipt?.exhausted);assert.equal(answer().graph.leaderReceipt.requests,0)
 pass('actual HTTP admission rejects excessive leader input locally before any provider request, no retry')
 assert.equal(network,0);fs.writeFileSync(path.join(evidence,'checks.json'),JSON.stringify(checks));console.log('P70 GRAPH ACCEPTANCE OK');app.quit()
}
