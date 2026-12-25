// P65: real Electron right click from Manbo's actual renderer/preload.
// Native Menu construction is real; suppress popup display in this hidden
// fixture to avoid changing the user's workspace or clipboard.
const {app,BrowserWindow,Menu,ipcMain}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url')
const out=process.env.MANBO_P65_UI_FIXTURE
if(!out||!/^manbo-p65-ui-[A-Za-z0-9-]+$/.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated UI fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
let win;const state={revision:1,logged:true,account:'示例账户',active:'session-demo',sessions:[{id:'session-demo',title:'编辑测试',model:'demo-1',messages:[],messageCount:0}],projects:[],models:['demo-1'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],interaction:{browser:{enabled:true,allowed:true,embedded:true,open:false},computer:{windows:[],supported:true,target:null}}}
ipcMain.handle('action',(e,t)=>{assert.equal(e.sender,win.webContents);assert.equal(t,'state');return {state}})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
;(async()=>{
 await app.whenReady();Menu.setApplicationMenu(null)
 win=new BrowserWindow({width:1180,height:800,show:false,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(out,'preload.cjs'),backgroundThrottling:false}})
 const {registerTextEditContextMenu}=await import(pathToFileURL(path.join(__dirname,'edit-context-menu.mjs')).href)
 const captured=[],nativeEvents=[]
 win.webContents.on('context-menu',(_,p)=>nativeEvents.push({editable:p.isEditable,form:p.formControlType,editFlags:p.editFlags}))
 const dispose=registerTextEditContextMenu(win,{buildFromTemplate(template){
   const native=Menu.buildFromTemplate(template)
   return {popup(opts){assert.equal(opts.window,win);captured.push({template,native,opts})}}
 }})
 await win.loadFile(path.join(out,'index.html'))
 const wc=win.webContents,js=s=>wc.executeJavaScript(s)
 const until=async(fn,msg)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error(msg)}
 await until(()=>js('!!document.querySelector("textarea[aria-label=输入消息]")'),'composer failed to load')
 const target='textarea[aria-label="输入消息"]'
 async function context(){
   const prev=captured.length
   const rect=await js('document.querySelector('+JSON.stringify(target)+').getBoundingClientRect().toJSON()')
   const x=Math.floor(rect.x+22),y=Math.floor(rect.y+18)
   wc.sendInputEvent({type:'mouseDown',x,y,button:'right',clickCount:1})
   wc.sendInputEvent({type:'mouseUp',x,y,button:'right',clickCount:1})
   await until(()=>captured.length===prev+1,'native composer right click not intercepted')
   const row=captured.at(-1),event=nativeEvents.at(-1)
   assert.equal(event.form,'text-area');assert.equal(event.editable,true)
   const items=row.native.items.filter(x=>x.type!=='separator')
   const ids=['undo','redo','cut','copy','paste','selectAll']
   assert.deepEqual(items.map(x=>x.id),ids);assert.deepEqual(items.map(x=>x.label),['撤销','重做','剪切','复制','粘贴','全选'])
   const expected=['canUndo','canRedo','canCut','canCopy','canPaste','canSelectAll'].map(k=>event.editFlags[k]===true)
   assert.deepEqual(items.map(x=>x.enabled),expected)
   return row
 }
 wc.focus();await js('document.querySelector('+JSON.stringify(target)+').focus()')
 const first=await context();assert.equal(first.native.items.find(x=>x.id==='copy').enabled,false);assert.equal(first.native.items.find(x=>x.id==='cut').enabled,false)
 await wc.insertText('Synthetic composer text');await wait(160)
 assert.equal(await js('document.querySelector('+JSON.stringify(target)+').value'),'Synthetic composer text')
 const typed=await context()
 assert.equal(typed.native.items.find(x=>x.id==='undo').enabled,true)
 // Exercise native edit methods on test-owned text, not the OS clipboard.
 typed.template.find(x=>x.id==='selectAll').click();await wait(90)
 const sel=await js('(()=>{const el=document.querySelector('+JSON.stringify(target)+');return [el.selectionStart,el.selectionEnd,el.value]})()')
 assert.deepEqual(sel,[0,23,'Synthetic composer text'])
 const selected=await context();assert.equal(selected.native.items.find(x=>x.id==='copy').enabled,true);assert.equal(selected.native.items.find(x=>x.id==='cut').enabled,true)
 selected.template.find(x=>x.id==='undo').click();await wait(120)
 assert.equal(await js('document.querySelector('+JSON.stringify(target)+').value'),'')
 const undone=await context();assert.equal(undone.native.items.find(x=>x.id==='redo').enabled,true)
 undone.template.find(x=>x.id==='redo').click();await wait(120)
 assert.equal(await js('document.querySelector('+JSON.stringify(target)+').value'),'Synthetic composer text')
 assert.equal(await js('document.activeElement===document.querySelector('+JSON.stringify(target)+')'),true)
 // The native no-menu host still handles genuine keyboard shortcuts.
 wc.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});wc.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});await wait(90)
 assert.deepEqual(await js('(()=>{const el=document.querySelector('+JSON.stringify(target)+');return [el.selectionStart,el.selectionEnd]})()'),[0,23])
 // Non-editable host area does not get the text editing popup.
 const before=captured.length;const header=await js('document.querySelector(".breadcrumb").getBoundingClientRect().toJSON()')
 wc.sendInputEvent({type:'mouseDown',x:Math.floor(header.x+4),y:Math.floor(header.y+4),button:'right',clickCount:1})
 wc.sendInputEvent({type:'mouseUp',x:Math.floor(header.x+4),y:Math.floor(header.y+4),button:'right',clickCount:1});await wait(180)
 assert.equal(captured.length,before)
 dispose();fs.writeFileSync(path.join(out,'menu-check.json'),JSON.stringify({menuRows:6,realRightClicks:captured.length,realUndoRedoSelectAll:true,keyboardPreserved:true,clipOperations:'virtual only; system clipboard untouched',nativePopup:'constructed; display suppressed via fixture to avoid disturbing desktop'}))
 console.log('P65 RENDERER OK: native context-menu events, labels and enabled states, native undo/redo/select-all, keyboard and focus; clipboard untouched.');app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
