// Product renderer/title UI with isolated synthetic main-process state.
// Title computation, account binding and durable encrypted persistence are
// independently verified by runtime tests, not inferred from this renderer stub.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P67_TITLE_UI_FIXTURE
if(!out||!/^manbo-p67-title-ui-[a-z\d-]+$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const question='帮我整理一下这个项目里面目前的问题，主要是前端页面和后端接口的联调，先看一下具体是什么情况再给一个解决方案。'
const summary='前后端接口联调与问题排查'
const manual='我自己的联调记录'
const long='ABCDEFGHIJKLMN'.repeat(8)
const chat=(id,title,extra={})=>({id,title,model:'示例模型',messages:[],messageCount:0,...extra})
const target=chat('work','新会话',{projectId:'project-demo'})
const old=chat('old','旧会话保留标题',{messages:[{id:'old-message',role:'user',text:'旧问题'},{role:'assistant',text:'旧答复'}],messageCount:2})
const named=chat('named','手工命名保持不变',{titleCustomized:true})
const direct=chat('direct','sample/orca',{messages:[{role:'user',text:'/github sample/orca'},{role:'assistant',plain:true,text:'直接仓库检索结果'}],messageCount:2})
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false}
const state={revision:0,logged:true,account:'离线示例',active:'work',autoSessionTitles:true,sessions:[target,old,named,direct],projects:[{id:'project-demo',name:'接口演示',root:'C:\\fixture\\example',collapsed:false}],models:['示例模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser,computer:{windows:[],supported:true,target:null}}}
const calls=[],network=[],errors=[];let win
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  assert.equal(owner,state.active);calls.push({t,v})
  if(t==='send'){
    assert.equal(v,question);assert.equal(target.messages.length,0)
    state.busy=target.id;state.tasks=[{id:target.id,runId:'first',title:'处理首轮',status:'进行中'}]
    target.title=question.slice(0,28);target.messages=[{turnId:'first',role:'user',text:v},{turnId:'first',role:'assistant',text:''}];target.messageCount=2
  }else if(t==='renameSession'){
    const session=state.sessions.find(s=>s.id===v.id);assert.ok(session);session.title=v.title;session.titleCustomized=true
  }else if(t==='autoSessionTitles'){
    assert.equal(typeof v,'boolean');state.autoSessionTitles=v
  }else if(t==='select'){
    assert.ok(state.sessions.some(s=>s.id===v));state.active=v
  }else throw Error('Unexpected action '+t)
  return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
const row=id=>'[data-session-select="'+id+'"]'
const title=()=>js(sel('.breadcrumb strong')+'?.innerText')
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function input(selector,v){
  await js('(()=>{const el='+sel(selector)+';Object.getOwnPropertyDescriptor(el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(v)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');await wait(70)
}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(120)}
async function capture(name){
  win.webContents.invalidate();await wait(180);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000);fs.writeFileSync(path.join(out,name+'.png'),buf)
}
async function rename(v,id='work'){await click('[data-session-menu="'+id+'"]');await click('.side-context [data-action="rename"]');await input('#rename-input',v);await click('#rename-save');await until(()=>js('!'+sel('.rename-dialog')),'manual rename')}
;(async()=>{
  await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:850,useContentSize:true,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>js('!!'+sel('textarea')),'renderer')
  assert.equal(await title(),'新会话')
  await input('textarea',question);await click('#send');await until(async()=>await title()===question.slice(0,28),'first task initial title')
  state.busy=null;state.tasks=[];target.messages.at(-1).text='已整理界面与 API 的联调问题。需要核对请求路径、字段和错误状态。';update()
  await until(()=>js('!!'+sel('button[data-session-menu="work"]:not(:disabled)')),'completed')
  assert.equal(await title(),question.slice(0,28))
  // Receive a single trusted title update in the same conversation; existing composer draft stays.
  await input('textarea','继续核对错误状态')
  target.title=summary;update();await until(async()=>await title()===summary,'summary update')
  assert.equal(await js(sel(row('work'))+'.title'),summary);assert.equal(await js(sel('textarea')+'.value'),'继续核对错误状态')
  for(const s of [old,named,direct])assert.equal(await js(sel(row(s.id))+'.title'),s.title)
  await click('#library-open');await input('#library-query',summary)
  assert.equal(await js('document.querySelectorAll(".library-row").length'),1)
  assert.match(await js(sel('[data-library-row="work"]')+'.innerText'),new RegExp(summary))
  await click('#library-back')
  await capture('p67-title-summary')
  // Existing manual rename supports a long name; ensure bounded layout, then rename again.
  await rename(long)
  for(const width of [850,1240,1600]){
    await resize(width);assert.ok(await js('document.body.scrollWidth<=innerWidth+1'))
    for(const selector of [row('work')+' span:not(.chat-indicator)','.breadcrumb strong']){
      assert.ok(await js('(()=>{const n='+sel(selector)+';return n.scrollWidth>n.clientWidth&&getComputedStyle(n).textOverflow==="ellipsis"})()'))
    }
  }
  const stale=snap(); // A prior-version completion notification arrives after manual save.
  stale.sessions.find(s=>s.id==='work').title='稍后返回的自动标题'
  await rename(manual);await until(async()=>await title()===manual,'saved manual title')
  win.webContents.send('state',stale);await wait(150)
  assert.equal(await title(),manual)
  await click('#library-open');await input('#library-query',manual);assert.equal(await js('document.querySelectorAll(".library-row").length'),1)
  await click('#library-back')
  // Rehydrate renderer from the current trusted state (not a storage emulation).
  await win.reload();await until(async()=>await title()===manual,'same title after renderer reload')
  await capture('p67-title-manual')
  // Independent chat has the same … menu, editable rename, sidebar and search.
  await click(row('named'));await until(async()=>await title()==='手工命名保持不变','independent chat')
  const lateIndependent=snap();lateIndependent.sessions.find(s=>s.id==='named').title='独立会话迟到自动生成'
  const independentTitle='独立手工命名记录'
  await rename(independentTitle,'named');assert.equal(named.titleCustomized,true)
  win.webContents.send('state',lateIndependent);await wait(90)
  assert.equal(await title(),independentTitle);assert.equal(await js(sel(row('named'))+'.title'),independentTitle)
  await click('#library-open');await input('#library-query',independentTitle)
  assert.equal(await js('document.querySelectorAll(".library-row").length'),1)
  assert.ok(await js('!!'+sel('[data-library-row="named"]')))
  await click('#library-back')
  await win.reload();await until(async()=>await title()===independentTitle,'independent manual title after renderer reload')
  await capture('p67-title-manual-independent')
  await click('#settings-open');await until(()=>js('!!'+sel('#auto-session-titles')),'opt-out setting')
  assert.equal(await js(sel('#auto-session-titles')+'.checked'),true)
  assert.match(await js(sel('#auto-session-titles-note')+'.innerText'),/额外生成一次.*可能产生少量模型费用/)
  await click('#auto-session-titles');await until(()=>js('!'+sel('#auto-session-titles')+'.checked && !'+sel('#auto-session-titles')+'.disabled'),'setting disabled')
  assert.equal(state.autoSessionTitles,false);await capture('p67-title-setting')
  await click('#settings-back')
  assert.equal(calls.filter(x=>x.t==='send').length,1)
  assert.equal(calls.filter(x=>x.t==='renameSession').length,3)
  assert.deepEqual(calls.filter(x=>x.t==='renameSession').map(x=>x.v.id),['work','work','named'])
  assert.ok(calls.every(x=>['send','renameSession','select','autoSessionTitles'].includes(x.t)))
  assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  console.log('P67 TITLE RENDERER OK: summary sidebar/header/history search, project conversation, old/direct/manual unchanged, draft preserved, manual rename/stale revision/reload, 850/1240/1600 truncation.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})