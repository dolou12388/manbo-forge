// Real production renderer with synthetic account/scope/delete state only.
// No installed data, project file tree, model calls or actual deletion.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_DELETE_UI_FIXTURE
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-delete-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated delete fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const chat=(id,title,archived=false,projectId=null)=>({id,title,archived,projectId,root:projectId?'D:\\Synthetic':'',model:'fixture-gpt',messages:[],messageCount:0,updatedAt:Date.now()})
const state={logged:true,revision:0,rendererScope:'synthetic-owner-a',account:'合成账号',active:'a',sessions:[chat('a','合成当前会话'),chat('b','保留会话'),chat('own1','单独归档甲',true),chat('own2','单独归档乙',true,'p'),chat('inherited','随项目归档一',false,'p'),chat('inherited2','随项目归档二',false,'p')],projects:[{id:'p',name:'合成归档项目',root:'D:\\Synthetic',archived:true}],models:['fixture-gpt'],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,schedules:[],skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
state.sessions[0].messages=[{role:'user',turnId:'u1',text:'合成记录'},{role:'assistant',turnId:'u1',model:'fixture-gpt',runState:'succeeded',text:'合成答复',tools:[{name:'read_file',label:'synthetic.txt',status:'已完成',output:'fixture'}]}];state.sessions[0].messageCount=2
let win,network=0,deleteRev=1,blockedIds=['own1'],cleanup=0;const errors=[],calls=[]
const archived=()=>state.sessions.filter(s=>s.archived).map(s=>s.id),activeChat=()=>state.sessions.find(s=>s.id===state.active)
const snap=()=>structuredClone({...state,revision:++state.revision,sessionDeletion:{available:true,revision:'dr'+deleteRev,archivedIds:archived(),archivedCount:archived().length,blockedIds,busy:false,blockedReason:'',pendingCleanupCount:cleanup}}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,value,owner)=>{
 if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value})
 if(type==='select'){assert.ok(state.sessions.some(s=>s.id===value&&!s.archived));state.active=value}
 else if(type==='archiveSession'){const s=state.sessions.find(s=>s.id===value.id);s.archived=value.archived;deleteRev++}
 else if(type==='archiveProject'){const p=state.projects.find(p=>p.id===value.id);p.archived=value.archived;deleteRev++}
 else if(type==='deleteArchivedSessions'){
   assert.deepEqual(value,{scope:'archived',ids:archived(),count:archived().length,revision:'dr'+deleteRev})
   assert.ok(!value.ids.some(id=>blockedIds.includes(id)));state.sessions=state.sessions.filter(s=>!value.ids.includes(s.id));cleanup=1;deleteRev++
 }else if(type==='deleteSession'){
   assert.deepEqual(value,{scope:'session',id:value.id,count:1,revision:'dr'+deleteRev});assert.ok(!blockedIds.includes(value.id))
   state.sessions=state.sessions.filter(s=>s.id!==value.id)
   if(state.active===value.id)state.active='b'
   deleteRev++
 }else throw Error('Unexpected synthetic operation '+type)
 update();return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),contains=(s,x)=>js(node(s)+'?.innerText.includes('+JSON.stringify(x)+')')
const until=async(fn,name)=>{for(let i=0;i<120;i++){if(await fn())return;await wait(40)}throw Error('UI timeout: '+name)}
const click=async s=>{await until(()=>has(s),'find '+s);await js('(()=>{const e='+node(s)+';if(e.disabled)throw Error("disabled "+e.id);e.click()})()');await wait(30)}
const fill=(s,v)=>js('(()=>{const e='+node(s)+';Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()')
const field=s=>js(node(s)+'.value')
const row=id=>'[data-library-row="'+id+'"]'
const openArchive=async()=>{await click('#settings-open');await click('#archive-open');await until(()=>has('.archive-settings'),'archive in Settings')}
async function select(id){if(!await has('[data-session-select="'+id+'"]'))await click('.main-header .sidebar-toggle');await click('[data-session-select="'+id+'"]');await until(()=>state.active===id,'select '+id)}
async function menu(id,action){if(!await has('[data-session-menu="'+id+'"]'))await click('.main-header .sidebar-toggle');await click('[data-session-menu="'+id+'"]');await click('.side-context [data-action="'+action+'"]')}
async function shot(name,w,h,selector){
 win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize '+w)
 await js('window.dispatchEvent(new Event("resize"))');await wait(130)
 if(selector)await js(node(selector)+'.scrollIntoView({block:"nearest"})')
 if(await has('dialog.preferences[open]'))assert.ok(await js('(()=>{const n=document.querySelector(".pref-scroll");return n.scrollWidth<=n.clientWidth+2})()'),'archive settings width '+name)
 if(await has('dialog.permanent-delete-dialog[open]'))assert.ok(await js('(()=>{const r=document.querySelector(".permanent-delete-dialog").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1})()'),'delete confirmation bounds')
 assert.ok(await js('devicePixelRatio>=1.45'))
 let img
 for(let i=0;i<4;i++)try{win.webContents.invalidate();await wait(200);await win.webContents.capturePage();await wait(220);img=await win.webContents.capturePage();if(!img.isEmpty())break}catch(e){if(i===3)throw e}
 assert.ok(img&&!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
;(async()=>{
 fs.writeFileSync(path.join(out,'ui-preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron')
 contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'ui-preload.cjs')}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('#scheduled-tasks'),'top task shortcuts')
 const topLayout=()=>js('(()=>{const rail=document.querySelector(".side").getBoundingClientRect(),nav=document.querySelector(".side-nav").getBoundingClientRect();return ["#new","#library-open","#task-manager","#approval-center","#scheduled-tasks"].every(s=>{const r=document.querySelector(".side "+s).getBoundingClientRect();return r.right<=rail.right+1&&r.left>=rail.left&&r.bottom<=nav.top+1})})()')
 assert.ok(await topLayout());assert.equal(await has('.side #archive-toggle'),false)
 await shot('sidebar-top-1240',1240,790)
 await fill('textarea','待删除草稿');await select('b');await fill('textarea','保留草稿');await select('a');assert.equal(await field('textarea'),'待删除草稿')
 await menu('b','archive');await until(()=>state.sessions.find(s=>s.id==='b').archived,'archive via menu')
 await click('.library-feedback button');await until(()=>has('.archive-settings'),'archive feedback opens Settings')
 await click('[data-restore-row="b"]');await until(()=>!state.sessions.find(s=>s.id==='b').archived,'restore')
 assert.ok(await js(node('#delete-archived-all')+'.disabled'));assert.ok(await contains('.archive-cleanup-note','关联定时任务'))
 blockedIds=[];deleteRev++;update();await until(()=>js('!document.querySelector("#delete-archived-all").disabled'),'eligible archived removal')
 await fill('#library-query','单独归档甲');await until(()=>js('document.querySelectorAll(".library-row").length===1'),'filtered archive')
 let count=calls.length;await click('#delete-archived-all');await until(()=>has('#delete-archived-confirm'),'bulk confirmation')
 assert.equal(calls.length,count);assert.ok(await contains('.inline-delete-confirm','2 条单独归档'));assert.ok(await contains('.inline-delete-confirm','不受当前筛选限制'))
 await shot('bulk-confirm-760x560',760,560,'.inline-delete-confirm')
 deleteRev++;update();await until(()=>js(node('#delete-archived-confirm')+'.disabled'),'stale captured scope');assert.equal(calls.length,count);await click('#delete-cancel')
 await click('#delete-archived-all');await click('#delete-archived-confirm');await until(()=>archived().length===0,'explicit archived deleted')
 assert.ok(state.sessions.some(s=>s.id==='inherited')&&state.sessions.some(s=>s.id==='inherited2'));assert.ok(state.projects[0].archived)
 await until(()=>contains('.archive-cleanup-note','待下次启动重试'),'physical cleanup warning')
 await fill('#library-query','');await until(()=>has(row('inherited2')),'implicit archived children remain')
 await click('[data-delete-row="inherited2"]');await until(()=>has('#delete-session-confirm'),'individual archived deletion');await click('#delete-session-confirm')
 await until(()=>!state.sessions.some(s=>s.id==='inherited2'),'explicit single deletion');assert.ok(state.projects[0].archived&&state.sessions.some(s=>s.id==='inherited'))
 await click(row('p')+' .library-info');await click('[data-restore-row="inherited"]');await until(()=>!state.projects[0].archived,'project restore')
 await click('#settings-back');await until(async()=>!(await has('dialog.preferences')),'return to chat')
 if(!await has('.side #scheduled-tasks'))await click('.main-header .sidebar-toggle')
 assert.ok(await topLayout());await shot('sidebar-top-760x560',760,560)
 if(await has('.rail-scrim'))await click('.rail-scrim')
 await menu('a','delete');await until(()=>has('dialog.permanent-delete-dialog[open]'),'single confirm')
 count=calls.length;assert.ok(await contains('.delete-confirm-body','无法撤销'));await shot('single-delete-760x560',760,560);await click('#delete-cancel');assert.equal(calls.length,count)
 await menu('a','delete');await click('#delete-session-confirm');await until(()=>state.active==='b'&&!state.sessions.some(s=>s.id==='a'),'delete active fallback to spare')
 await until(()=>field('textarea').then(v=>v==='保留草稿'),'unrelated draft preserved')
 // A deliberately reused synthetic ID must not resurrect the removed draft.
 state.sessions.push(chat('a','重新创建的合成会话'));deleteRev++;update();await select('a')
 await until(()=>field('textarea').then(v=>v===''),'deleted draft forgotten')
 await select('b');assert.equal(await field('textarea'),'保留草稿')
 state.rendererScope='synthetic-owner-b';update();await until(()=>field('textarea').then(v=>v===''),'owner change forgets all local drafts')
 // After restoring a project, global search opens the original conversation.
 await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"k",ctrlKey:true}))');await until(()=>has('#library-query'),'global search')
 await fill('#library-query','随项目归档一');await until(()=>has(row('inherited')),'search restored chat')
 await click(row('inherited')+' .library-info');await until(()=>state.active==='inherited','open restored chat')
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.ok(!calls.some(c=>c.type==='send'))
 console.log('DELETE RENDERER OK: task destinations above sidebar nav at 760x560/1240 150% DPI; Archive only in Settings; archive and restore; filtered bulk exact own scope, blocked/stale confirmations, cleanup warning, single delete including archived child, active fallback, retained draft versus deleted ID and owner reset, search/restore, zero network.')
 app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
