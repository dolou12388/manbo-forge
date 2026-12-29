// Real production renderer, offline broker; no real accounts, files or model calls.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.FORGE_ACTIONS_FIXTURE,baseline=process.env.FORGE_ACTIONS_BASELINE==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^forge-actions-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const model='fixture',msg={role:'user',text:'原始问题',turnId:'r1'},answer={role:'assistant',text:'原始答复',model,turnId:'r1',runState:'succeeded'},root='D:\\Synthetic\\composer'
const make=(id,messages)=>({id,model,title:'合成会话 '+id,projectId:'p',root,messages,messageCount:messages.length})
const state={logged:true,revision:0,rendererScope:'test-acc',account:'synthetic',active:'a',sessions:[make('a',[msg,answer]),make('b',[])],projects:[{id:'p',name:'合成项目',root}],models:[model],agentProfiles:[],permission:{mode:'default'},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],interaction:{browser:{allowed:false,tabs:[]},computer:{windows:[]}}}
state.searchEngine='bing'
const active=()=>state.sessions.find(s=>s.id===state.active),events=[],errors=[],result={}
let win,network=0,delayAdmission=null
const snap=()=>structuredClone({...state,revision:++state.revision,replyTargets:active().messages.map((m,index)=>({index,role:m.role,token:index+'.'+'a'.repeat(64),preview:m.text})),messageRetraction:active().messages.length?{available:true,turnId:'r1',revision:'revision'}:null})
const push=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,t,v,owner)=>{
 if(t==='state')return {state:snap()}
 assert.equal(owner,state.active);events.push({t,v,owner})
 if(t==='select')state.active=v
 else if(t==='send'&&delayAdmission)await delayAdmission
 else if(t==='send'&&v==='双击发送'){state.busy=owner;state.tasks=[{id:owner,runId:'r2',title:'合成任务'}]}
 else if(t==='stopTask'){assert.equal(v.id,owner);assert.equal(v.runId,'r2');state.busy=null;state.tasks=[]}
 else if(t!=='send')throw Error('Unexpected action '+t)
 push();return {state:snap()}
})
const wait=t=>new Promise(r=>setTimeout(r,t)),js=s=>win.webContents.executeJavaScript(s).catch(e=>{throw Error(s.slice(0,260)+': '+e.message+' '+errors.join('; '))}),q=s=>'document.querySelector('+JSON.stringify(s)+')',val=s=>js(q(s)+'.value')
const field='textarea[aria-label="输入消息"]',editor='textarea[aria-label="修改问题"]',button='#send',suggest='.welcome-suggestions button'
const has=s=>js('!!'+q(s)),click=s=>js(q(s)+'.click()')
async function until(fn,why){for(let i=0;i<100;i++){if(await fn())return;await wait(25)}throw Error('Timeout: '+why)}
const cdp=(method,p)=>win.webContents.debugger.sendCommand(method,p)
async function type(s,value){await js('(()=>{const e='+q(s)+';e.focus();e.select()})()');await cdp('Input.insertText',{text:value});await until(async()=>await val(s)===value,'typed '+s)}
async function compose(value){await cdp('Input.imeSetComposition',{text:value,selectionStart:value.length,selectionEnd:value.length})}
async function key(key,code,opts={}){for(const type of ['rawKeyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code,...opts})}
async function mouse(s,count){const pt=await js('(()=>{const r='+q(s)+'.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,...pt,button:'left',clickCount:count})}
async function select(id){await click('[data-session-select="'+id+'"]');await until(()=>has('[data-drop-session="'+id+'"]'),'select '+id)}
const count=t=>events.filter(e=>e.t===t).length
;(async()=>{
 await app.whenReady()
 const preload=path.join(out,'preload.cjs')
 fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...a)=>ipcRenderer.invoke('action',...a),subscribe:f=>{const h=(_,s)=>f(s);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:800,useContentSize:true,webPreferences:{preload,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));win.webContents.debugger.attach('1.3')
 await until(()=>has('[data-message-edit="0"]'),'edit target');await click('[data-message-edit="0"]');await until(()=>has(editor),'edit open')
 await type(editor,'保留刚改的内容');await compose('候选');await key('Escape',27);await wait(50)
 result.editSurvivedIme=await has(editor)
 assert.equal(result.editSurvivedIme,!baseline,'IME candidate Escape must not discard the editor')
 if(!baseline){assert.ok((await val(editor)).startsWith('保留刚改的内容'));await compose('');await key('Escape',27);await until(async()=>!await has(editor),'fresh Escape still cancels')}
 await type(field,'保留当前草稿');await compose('词');await key('Enter',13);await wait(40)
 assert.equal(count('send'),0,'native composing Enter');await compose('')
 // Windows may dispatch a Process key or omit the composition flag on a key;
 // exercise fallback through the real textarea lifecycle as well as CDP above.
 await js('(()=>{const e='+q(field)+';e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));e.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}))})()')
 await wait(50);result.unflaggedCompositionSends=count('send');assert.equal(result.unflaggedCompositionSends,baseline?1:0,'unflagged composing Enter')
 await type(field,'候选结束后仍按住回车');const before=count('send');await key('Enter',13,{autoRepeat:true});await wait(50)
 result.repeatSends=count('send')-before;assert.equal(result.repeatSends,baseline?1:0,'held Enter')
 await type(field,'A 草稿');await select('b')
 await until(()=>has(suggest),'new suggestions');const top=()=>js(q(field)+'.getBoundingClientRect().top')
 const beforeTop=await top();await type(field,'B 的未发送草稿')
 const suggestionSeen=await js('getComputedStyle('+q(suggest)+').visibility!=="hidden"');await click(suggest)
 result.suggestionOverwrote=(await val(field))!=='B 的未发送草稿';assert.equal(result.suggestionOverwrote,baseline);assert.equal(suggestionSeen,baseline)
 assert.equal(await js('document.activeElement==='+q(field)),true);assert.ok(Math.abs(await top()-beforeTop)<1,'composer must not jump while typing')
 await select('a');assert.equal(await val(field),'A 草稿');await select('b')
 if(!baseline)assert.equal(await val(field),'B 的未发送草稿')
 await type(field,'/');await until(()=>has('#prompt-picker-list'),'picker');const pickerSends=count('send')
 await key('Enter',13);await wait(40);assert.equal(count('send'),pickerSends,'picker confirmation must not send')
 await type(field,'首行');await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:8,text:'\r'});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(35)
 assert.match(await val(field),/\n/);assert.equal(count('send'),pickerSends,'Shift+Enter newline only')
 await type(field,'双击发送');await mouse(button,1);await until(()=>js(q(button)+'.title==="停止当前回复"'),'entered running')
 await mouse(button,2);await wait(60);result.doubleClickStops=count('stopTask');assert.equal(result.doubleClickStops,baseline?1:0,'second click of the same gesture must not stop')
 if(!baseline){await mouse(button,1);await until(()=>count('stopTask')===1,'separate single click stops immediately')}
 await until(()=>js(q(button)+'.title==="发送"'),'stop processed')
 if(!baseline){
   // Late acknowledge after switching away may clear only the sent revision,
   // never the newly typed A/B draft; normal Enter & double Enter submit once.
   await select('a');await type(field,'异步发送');let release;delayAdmission=new Promise(r=>{release=r});const n=count('send')
   await key('Enter',13);await until(()=>count('send')===n+1,'normal Enter reaches host');await key('Enter',13);await wait(35);assert.equal(count('send'),n+1)
   await type(field,'A 的新草稿');await select('b');await type(field,'B 的新草稿');release();delayAdmission=null;await wait(80)
   assert.equal(await val(field),'B 的新草稿');await select('a');assert.equal(await val(field),'A 的新草稿');assert.equal(count('send'),n+1);assert.equal(events.filter(e=>e.t==='send').at(-1).owner,'a')
 }
 assert.equal(network,0);assert.deepEqual(errors,[]);result.baseline=baseline;result.network=network
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log('COMPOSER ACTIONS OK',JSON.stringify(result));app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
