// Isolated production React/Chromium renderer, synthetic token broker.
// No real workspace enumeration, file reads, MCP calls, model or network.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_PROMPT_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-prompt-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated prompt fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const state={logged:true,revision:0,rendererScope:'fixture-a',account:'合成账号',active:'a',sessions:[{id:'a',title:'新会话',model:'fixture-model',messages:[],messageCount:0},{id:'b',title:'项目合成会话',projectId:'p',root:'D:\\Synthetic',model:'fixture-model',messages:[],messageCount:0}],projects:[{id:'p',name:'合成项目',root:'D:\\Synthetic'}],models:['fixture-model','second-fixture-model'],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:true},tasks:[],recentTasks:[],taskLimit:3,schedules:[],skills:{items:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
const table={skill:{token:'skill-token',kind:'skill',label:'合成技能',detail:'仅本地元数据'},mcp:{token:'mcp-token',kind:'mcp',label:'合成工具',detail:'测试服务 · tool'},folder:{token:'folder-root',kind:'folder',label:'src',detail:'src'},main:{token:'main-file',kind:'file',label:'main.ts',detail:'src/main.ts'},readme:{token:'readme-file',kind:'file',label:'README.md',detail:'README.md'},late:{token:'late-file',kind:'file',label:'迟到候选',detail:'late.txt'}}
let win,network=0,rejectSend=true;const errors=[],calls=[],queries=[],cancels=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
const wait=ms=>new Promise(r=>setTimeout(r,ms))
ipcMain.handle('prompt-fixture',async(_,op,id,value)=>{
 if(op==='cancel'){cancels.push({id,value});return {}}
 assert.equal(op,'query');assert.equal(id,state.active);assert.deepEqual(Object.keys(value).sort(),['kind','query','requestId',...(value.parentToken?['parentToken']:[])].sort())
 queries.push({id,value})
 const q=value.query.toLowerCase()
 if(value.kind==='commands')return {requestId:value.requestId,items:[table.skill,table.mcp].filter(x=>!q||(x.label+' '+x.detail).toLowerCase().includes(q)),truncated:false}
 assert.equal(id,'b');assert.equal(value.kind,'workspace')
 if(q==='slow'){await wait(700);return {requestId:value.requestId,items:[table.late],truncated:false}}
 const pool=value.parentToken===table.folder.token?[table.main]:[table.folder,table.readme]
 if(value.parentToken)assert.equal(value.parentToken,table.folder.token)
 return {requestId:value.requestId,items:pool.filter(x=>!q||(x.label+' '+x.detail).toLowerCase().includes(q)),truncated:false}
})
ipcMain.handle('action',async(_,type,v,owner)=>{
 if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value:v})
 if(type==='select')state.active=v
 else if(type==='model')state.sessions.find(s=>s.id===owner).model=v
 else if(type==='send'){
   const text=typeof v==='string'?v:v.text,referenceTokens=v.referenceTokens||[]
   assert.ok(text);assert.equal(referenceTokens.length,1);assert.equal(referenceTokens[0],table.skill.token)
   if(rejectSend){rejectSend=false;return {error:'合成引用校验失败，未发送。'}}
   const refs=referenceTokens.map(token=>{const x=Object.values(table).find(r=>r.token===token);assert.ok(x);const {token:_,...view}=x;return view})
   const s=state.sessions.find(s=>s.id===owner);s.messages.push({role:'user',turnId:'test1',text,references:refs},{role:'assistant',turnId:'test1',model:s.model,text:'合成答复',runState:'succeeded'});s.messageCount=s.messages.length
 }else if(type==='lookup'){assert.equal(v.query,'public');assert.ok(!Object.hasOwn(v,'referenceTokens'))}
 else throw Error('Unexpected synthetic operation '+type)
 update();return {state:snap()}
})
const js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),contains=(s,x)=>js(node(s)+'?.innerText.includes('+JSON.stringify(x)+')')
const until=async(fn,name)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const e='+node(s)+';if(e.disabled)throw Error("disabled");e.click()})()');await wait(30)}
const fill=async(v,caret=v.length)=>js('(()=>{const e=document.querySelector("textarea");e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.setSelectionRange('+caret+','+caret+');e.dispatchEvent(new Event("input",{bubbles:true}));})()')
const field=()=>js('document.querySelector("textarea").value')
const key=(value,extra={})=>js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",'+JSON.stringify({key:value,bubbles:true,cancelable:true,...extra})+'))')
const chip=kind=>'.reference-chip[data-reference-kind="'+kind+'"]',option=kind=>'.prompt-option[data-prompt-option="'+kind+'"]'
const select=async id=>{if(!await has('[data-session-select="'+id+'"]'))await click('.main-header .sidebar-toggle');await click('[data-session-select="'+id+'"]');await until(()=>state.active===id,'select '+id);await wait(80)}
async function shot(name,w,h){
 win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize '+w)
 await js('window.dispatchEvent(new Event("resize"))');if(await has('.rail-scrim'))await click('.rail-scrim');await wait(100)
 assert.ok(await js('(()=>{const p=document.querySelector(".composer").getBoundingClientRect(),s=document.querySelector("#send").getBoundingClientRect(),menu=document.querySelector(".prompt-picker");return s.left>=p.left-1&&s.right<=p.right+1&&s.bottom<=innerHeight+1&&(!menu||menu.getBoundingClientRect().right<=innerWidth+1)})()'),'composer bounds '+name)
 if(await has('.welcome'))assert.ok(await js('(()=>{const a=document.querySelector(".welcome h1").getBoundingClientRect(),b=document.querySelector(".composer").getBoundingClientRect();return Math.abs((a.left+a.right)/2-(b.left+b.right)/2)<=2&&a.bottom<=b.top})()'),'centered welcome above composer')
 assert.ok(await js('devicePixelRatio>=1.45'));let img
 for(let i=0;i<4;i++)try{win.webContents.invalidate();await wait(200);await win.webContents.capturePage();await wait(230);img=await win.webContents.capturePage();if(!img.isEmpty())break}catch(e){if(i===3)throw e}
 assert.ok(img&&!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
 fs.writeFileSync(path.join(out,'ui-preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron')
 contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)},references:{query:(...args)=>ipcRenderer.invoke('prompt-fixture','query',...args),cancel:(...args)=>ipcRenderer.invoke('prompt-fixture','cancel',...args)}})`,{flag:'wx'})
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'ui-preload.cjs')}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('.welcome h1'),'new chat')
 assert.ok(await js('new File(["synthetic"],"fixture.txt") instanceof window.File'),'renderer bundle preserves browser File constructor for existing clipboard/drop')
 assert.equal(await has('.welcome-mark'),false);assert.ok(await contains('.welcome h1','有什么想一起做的？'))
 await shot('welcome-1240',1240,790);await shot('welcome-760x560',760,560)
 await fill('@');await until(()=>contains('.prompt-picker','请先选择项目'),'rootless @ notice');assert.equal(queries.length,0);await key('Escape');await until(async()=>!await has('.prompt-picker'),'escape closes suggestions')
 await fill('/');await until(()=>has(option('skill'))&&has(option('mcp')),'real command candidates')
 await shot('slash-picker-760x560',760,560)
 await key('ArrowDown');await until(()=>js('document.querySelector(".prompt-option[aria-selected=true]").dataset.promptOption==="mcp"'),'keyboard down')
 await key('ArrowUp');await until(()=>js('document.querySelector(".prompt-option[aria-selected=true]").dataset.promptOption==="skill"'),'keyboard up')
 await key('Enter',{isComposing:true});assert.equal(await has(chip('skill')),false);assert.equal(calls.length,0)
 await key('Enter');await until(()=>has(chip('skill')),'keyboard select skill');assert.equal(await field(),'');assert.ok(await js(node('#send')+'.disabled'),'no reference-only send')
 await fill('合成任务');await click('#send');await until(()=>contains('.reference-note','合成引用校验失败'),'failed send retains refs')
 assert.equal(await field(),'合成任务');assert.ok(await has(chip('skill')))
 await click('#send');await until(()=>has('.history-references'),'accepted history metadata');assert.equal(await has(chip('skill')),false);assert.equal(await field(),'')
 await select('b');await fill('@');await until(()=>has(option('folder'))&&has(option('file')),'workspace listing')
 await shot('at-picker-1240',1240,790)
 await click('[data-prompt-enter-folder]');await until(()=>contains('.prompt-picker-head','src')&&contains(option('file'),'main.ts'),'folder drilldown')
 await fill('@ma');await until(()=>queries.some(q=>q.value.parentToken==='folder-root'&&q.value.query==='ma'),'folder query')
 await until(()=>contains(option('file'),'main.ts'),'filtered child')
 // Hold animation frame callbacks until the next edit. Any stale selection
 // restoration must not rewind the user's caret or replace this newer trigger.
 await js('(()=>{const raf=window.requestAnimationFrame,callbacks=[];window.requestAnimationFrame=cb=>{callbacks.push(cb);return 0};window.__flushFrames=()=>{window.requestAnimationFrame=raf;for(const cb of callbacks)cb(performance.now())};'+node(option('file'))+'.click()})()')
 const mid='请参考 @read 后续';await fill(mid,mid.indexOf(' 后续'));await js('window.__flushFrames();delete window.__flushFrames')
 await until(()=>has(chip('file')),'file chosen');await until(()=>contains(option('file'),'README.md'),'filtered root after immediate edit')
 assert.equal(await field(),mid);assert.equal(await js('document.querySelector("textarea").selectionStart'),mid.indexOf(' 后续'))
 await click(option('file'));await until(()=>js('document.querySelectorAll(".reference-chip").length===2'),'mouse-selected second file')
 assert.equal(await field(),'请参考  后续');assert.equal(await js('document.querySelector("textarea").selectionStart'),'请参考 '.length)
 await fill('@');await until(()=>has(option('folder')),'root folder candidate');await key('ArrowDown');await key('ArrowUp');await key('Enter')
 await until(()=>has(chip('folder')),'Enter selects folder as reference, not navigation')
 await shot('reference-chips-760x560',760,560)
 await fill('/search public');await until(()=>contains('.reference-note','搜索引擎'),'refs blocked on direct search');assert.ok(await js(node('#send')+'.disabled'))
 await click('#clear-references');await until(async()=>!await has('.reference-chip'),'clear all');await click('#send');await until(()=>calls.some(c=>c.type==='lookup'),'direct lookup preserved')
 await fill('/bing');await until(()=>has(option('command')),'direct slash command');await key('Enter');await until(()=>field().then(v=>v==='/bing '),'command selection inserts prefix only')
 await fill('/合成');await until(()=>has(option('mcp')),'filtered MCP candidate');await click(option('mcp'));await until(()=>has(chip('mcp')),'MCP ref without call')
 await fill('协同测试');await click('#team-mode');await click('#team-quick-settings');await click('#team-enable');await click('#settings-back')
 await until(()=>contains('.reference-note','关闭子代理'),'teams blocked for reference');assert.ok(await js(node('#send')+'.disabled'))
 await click('#team-mode');await click('#team-quick-off');await until(async()=>!await js(node('#send')+'.disabled'),'switch off team')
 await click('[data-remove-reference="0"]');await until(async()=>!await has('.reference-chip'),'remove individual')
 await fill('@read');await until(()=>has(option('file')),'fresh ref');await click(option('file'));await until(()=>has(chip('file')),'selected')
 await select('a');assert.equal(await has('.reference-chip'),false);await select('b');assert.equal(await has('.reference-chip'),false,'session change invalidates tokens')
 await fill('@slow');await until(()=>queries.some(q=>q.value.query==='slow'),'pending slow result');await select('a');await wait(850)
 assert.ok(cancels.some(c=>c.id==='b'));assert.equal(await has('.prompt-picker'),false);assert.equal(await has('.reference-chip'),false)
 await select('b');await fill('@read');await until(()=>contains(option('file'),'README.md'),'fresh result before model change');await click(option('file'));await until(()=>has(chip('file')),'selected')
 await click('#model');await js('Array.from(document.querySelectorAll(".models .menu section button")).find(b=>b.textContent==="second-fixture-model").click()');await until(()=>state.sessions.find(s=>s.id==='b').model==='second-fixture-model','model switch');await until(async()=>!await has('.reference-chip'),'model scope invalidation')
 await fill('@read');await until(()=>has(option('file')),'same ID new scope');await click(option('file'));await fill('旧账户未发草稿');await until(()=>has(chip('file')),'prior owner ref')
 state.rendererScope='fixture-b';update();await until(async()=>!await has('.reference-chip')&&(await field())==='','owner reset')
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.equal(calls.filter(c=>c.type==='send').length,2)
 console.log('PROMPT PICKER RENDERER OK: centered no-logo welcome, 760x560/1240 at 150% DPI; rootless prompt, real skill/MCP, folder drilldown and file/dir refs, caret preservation, keyboard/IME/mouse/Esc, no ref-only/team/search leak, failed admission keeps draft, accepted clears/inert history, command prefix, session/model/account scope and stale query discard; no network or real models.')
 app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
