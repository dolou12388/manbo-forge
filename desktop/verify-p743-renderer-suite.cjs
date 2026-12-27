// Synthetic host; exercises the production composer, approvals and renderer
// via the hidden, offline P74 BrowserWindow. No command or model is invoked.
const assert=require('node:assert/strict')
module.exports=async({state,actions,push,has,click,js,el,until,wait,turn,shot,started})=>{
  const text=s=>js(el(s)+'.textContent'),row='[data-bg-task="bg-shell"]',session=state.sessions[0]
  const spec={id:'choose-shell',kind:'terminal',sessionId:'a',originTurnId:turn,toolCallId:41,label:'终端命令',startedAt:started}
  const command='Write-Output "renderer fixture"'
  session.title='验证桌面应用构建';session.messages[0].text='运行测试，告诉我结果。';session.messages[1].text='已开始运行测试。'
  state.active='a';state.tasks=[];state.backgroundTasks=[]
  state.approval={id:'approval',kind:'shell',sessionId:'a',runId:turn,title:'Windows PowerShell',detail:command,root:'D:/fixture',cwd:'D:/fixture/work',timeoutSeconds:71,permissionMode:'default',risk:'Fixture'}
  state.busy='a';state.awaiting=true;state.tasks=[{id:'a',runId:turn,title:'终端',approvalId:'approval',startedAt:started}];push()
  await until(()=>has('#deny'),'shell approval')
  const dialog=await text('article[role="dialog"]')
  for(const s of ['批准执行命令？','示例项目','验证桌面应用构建',command,'D:/fixture/work','71 秒'])assert.ok(dialog.includes(s),s)
  assert.ok(!await has('[data-bg-accept],[data-bg-stop]'),'no detach bypass around approval')
  await click('#deny');await until(async()=>!await has('#deny'),'refuse exact shell proposal')
  assert.deepEqual(actions.at(-1).value,{id:'approval',allow:false})
  session.messages[1].tools=[{name:'run_terminal',callId:41,status:'执行中',phase:'executing',live:true,output:'stale pre-transfer output'}]
  state.backgroundSuggestions=[spec];push()
  await until(()=>has('[data-bg-keep="choose-shell"]'),'long command suggestion')
  const n=actions.length;await wait(100);assert.equal(actions.length,n)
  await click('[data-bg-keep]');await until(async()=>!await has('[data-bg-accept]'),'keep exact process in foreground')
  assert.equal(state.backgroundTasks.length,0)
  state.backgroundSuggestions=[{...spec,id:'choose-again'}];push()
  await until(()=>has('[data-bg-accept="choose-again"]'),'host suggestion again')
  await click('[data-bg-accept]');await until(()=>has(row+'[data-bg-kind="terminal"]'),'origin terminal card')
  assert.deepEqual(actions.at(-1).value,{id:'choose-again',accept:true})
  let receipt={...spec,id:undefined,taskId:'bg-shell',runId:'bg-run',phase:'running',source:'system_suggestion',output:'<b data-demo>output, not markup</b>',truncated:false,exitCode:null}
  state.terminalTaskReceipts=[receipt];push()
  await until(()=>has(row+' button.bg-reveal'),'shell details toggle')
  await click(row+' button.bg-reveal');await until(()=>has(row+' .bg-terminal-log'),'bounded output disclosure')
  const log=row+' .bg-terminal-log'
  assert.equal(await js(el(log)+'.open'),false,'logs folded')
  await click(log+' summary');assert.equal(await text(log+' pre'),receipt.output)
  assert.equal(await has('[data-demo],'+row+' [data-terminal-exit]'),false)
  receipt.output='prefix-that-must-be-trimmed\n'+Array.from({length:600},(_,i)=>'  ok  fixture test case '+String(i+1).padStart(3,'0')+'  ('+String(5+i%83)+' ms)').join('\n')+'\nlast chunk';receipt.truncated=true;push()
  await until(async()=>(await text(log+' pre')).endsWith('last chunk'),'live output refresh')
  assert.equal((await text(log+' pre')).length,16000);assert.ok(await has(log+' small'))
  const readScroll=()=>js('(()=>{const e='+el(log+' pre')+';return [e.scrollTop,e.scrollHeight-e.clientHeight-e.scrollTop]})()')
  await until(async()=>(await readScroll())[1]<=3,'follows live tail')
  await js('(()=>{const e='+el(log+' pre')+';e.scrollTop=10;e.dispatchEvent(new Event("scroll"))})()');await wait(100)
  const before=(await readScroll())[0]
  receipt.output+='\nnew line';push()
  await until(async()=>(await text(log+' pre')).endsWith('new line'),'updated while reading earlier output')
  const after=(await readScroll())[0]
  assert.ok(before<40&&Math.abs(before-after)<4,'never jump reader back to bottom: '+before+' to '+after)
  await js(el(log+' pre')+'.scrollTop=1e9')
  assert.equal(await has('.operation-preview'),false);assert.equal(await js(el('#send')+'.getAttribute("aria-label")'),'发送消息')
  await shot('terminal-log-760',760,row+' [data-bg-stop]')
  await click('#task-manager');await until(()=>has('[data-bg-manager="bg-shell"]'),'shell manager')
  assert.ok(!(await text('[data-bg-manager="bg-shell"]')).includes('last chunk'))
  await click('[data-bg-visit="bg-shell"]');await until(async()=>!await has('dialog.tasks-dialog'),'source navigation')
  state.busy='a';state.tasks=[{id:'a',runId:'another-turn',title:'另一条回复',startedAt:started}];push()
  await until(()=>js(el('#send')+'.getAttribute("aria-label")==="停止当前回复"'),'main stop distinct')
  await click('[data-bg-stop="bg-shell"]');await until(()=>has(row+'[data-bg-phase="cancelled"]'),'stop only chosen shell')
  assert.deepEqual(actions.at(-1),{type:'stopBackgroundTask',value:{id:'bg-shell'},owner:'a'});assert.equal(state.busy,'a')
  assert.equal((await text(row)).includes('计费'),false)
  state.busy=null;state.tasks=[];receipt.phase='failed';receipt.exitCode=7;receipt.finishedAt=started+43000;receipt.detail='命令退出';receipt.submitted=true
  state.backgroundTasks[0].phase='failed';push()
  await until(()=>has(row+'[data-bg-phase="failed"] [data-terminal-exit]'),'nonzero exit')
  assert.ok((await text(row+' [data-terminal-exit]')).includes('7'))
  assert.equal(await text(row+' time'),'0:43');assert.ok(!(await text(row)).includes('计费'))
  receipt.phase='unknown';receipt.exitCode=null;receipt.detail='结果未确认';state.backgroundTasks[0].phase='unknown';push()
  await until(()=>has(row+'[data-bg-phase="unknown"]'),'unknown never retry')
  assert.equal(await has('[data-bg-stop],[data-bg-summary-retry],'+row+' [data-terminal-exit]'),false)
  state.terminalTaskReceipts.push({...receipt,taskId:'orphan-b',sessionId:'b',output:'foreign-only'})
  state.active='b';push()
  await until(async()=>!await has(row),'leave origin');assert.ok(!(await text('body')).includes('last chunk'))
  state.active='a';state.backgroundTasks=[{...spec,id:'bg-shell',phase:'completed',source:'model',finishedAt:started+50000}]
  state.terminalTaskReceipts=[{...receipt,originTurnId:'wrong-turn',phase:'failed',output:'wrong-scope'}];push()
  await until(()=>has(row+'[data-bg-phase="completed"]'),'reject incorrect same-id join')
  await click(row+' button.bg-reveal');assert.equal(await has(row+' .bg-terminal-log'),false)
  console.log('P74.3 UI OK: exact shell approval/refusal, suggestion ignore/keep/accept, compact bounded plain-text live logs, narrow 150%, scoped stop vs chat, exit 7, unknown no actions, isolated originating turn/session')
}
