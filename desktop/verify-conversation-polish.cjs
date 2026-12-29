// Isolated production renderer. Exercise actual Chromium input delivery across a state refresh.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict')
const out=process.env.MANBO_COMPOSER_UX,baseline=process.env.MANBO_COMPOSER_BASELINE==='1'
if(!out||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-composer-ux-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('Isolated fixture path required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const model='Manbo · Test Model',now=Date.now(),p={id:'p',name:'manboH',root:'D:\\Synthetic\\manboH'},rx={id:'t1',turnId:'one',role:'user',text:'整理验收报告，列出需要复测的项目。'},answer={role:'assistant',model,turnId:'one',runState:'succeeded',thinking:'占位测试：来源为模型主动返回的可见摘要。',text:'报告已整理。两项需要复测，已在表格中标出。'}
const make=(id,title,project,existing)=>({id,title,model,projectId:project?'p':null,root:project?p.root:'D:\\Synthetic\\Chat\\'+id,automatic:!project,messages:existing?[rx,answer]:[],messageCount:existing?2:0})
const sessions=[make('a','项目 · 已有会话',true,true),make('b','普通 · 已有会话',false,true),make('c','项目 · 新对话',true,false),make('d','普通 · 新对话',false,false)]
const context={model,source:'gateway',knownWindow:true,workingSource:'gateway',advertisedContext:128000,estimatedTotal:60000,used:60000,input:120000,limit:128000,output:8000,usageSource:'sdk-estimate',providerInput:53800,providerOutput:480,autoCompact:true,effectiveAuto:true,revision:'c1',checkedAt:now}
const fullMetrics={rounds:1,steps:3,totalTokens:54280,cacheHitPct:25,tokensPerSecond:62,partial:false}
const state={chatProtocol:{mode:'chat',available:true,busy:false,reason:''},logged:true,revision:0,account:'合成账户',active:'a',sessions,projects:[p],models:[model],permission:{mode:'full',globalMode:'full',available:true},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},agentProfiles:[],mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}},context,turnMetrics:{...fullMetrics}}
let win,network=0,calls=[],errors=[],checks=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,value,owner)=>{if(type==='state')return {state:snap()};assert.equal(owner,state.active);calls.push({type,value});if(type==='select'){state.active=value;const fresh=sessions.find(s=>s.id===value).messageCount===0;state.context={...context,...(fresh?{used:null,usageSource:'unknown',providerInput:undefined,providerOutput:undefined}: {})};state.turnMetrics=fresh?{rounds:0,steps:0,totalTokens:null}: {...fullMetrics}}else if(type==='chatProtocol'){assert.ok(['chat','responses'].includes(value));assert.ok(!state.chatProtocol.busy&&(value==='chat'||state.chatProtocol.available));state.chatProtocol.mode=value}else throw Error('Unexpected fixture action '+type);return {state:snap()}})
const js=code=>win.webContents.executeJavaScript(code),delay=ms=>new Promise(r=>setTimeout(r,ms)),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
async function until(fn,label){for(let i=0;i<120;i++){if(await fn())return;await delay(35)}throw Error('Timed out: '+label)}
const has=s=>js('!!'+sel(s)),clickJS=s=>js(sel(s)+'.click()')
const point=async s=>js('(()=>{const r='+sel(s)+'.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
const sendMouse=(type,pos)=>win.webContents.sendInputEvent({type,...pos,button:'left',clickCount:1})
async function realClick(s,mid){const pos=await point(s);sendMouse('mouseMove',pos);sendMouse('mouseDown',pos);await delay(45);if(mid)await mid();sendMouse('mouseUp',pos);await delay(75)}
// Check rendered positions, not CSS declarations: the whole strip is centered and every
// semantic group occupies an equally spaced stop, including the one-control empty state.
async function footerGeometry(label,count){
 const g=await js(`(()=>{
  const row=document.querySelector('.conversation-metrics'),f=e=>e.getBoundingClientRect(),mid=r=>(r.left+r.right)/2,
   composer=f(document.querySelector('.composer')),r=f(row),slots=[...row.children].map(e=>mid(f(e))),
   parts=[...row.querySelectorAll('.metric-item,#context-meter')].map(f),p=row.querySelector('[role=tooltip]'),pop=p&&f(p);
  return {width:r.width,window:innerWidth,center:mid(r),composerCenter:mid(composer),slots,
    overflow:parts.some(x=>x.left<composer.left-1||x.right>composer.right+1),bad:parts.map((x,i)=>[i,x.left,x.right]).filter(([,l,h])=>l<composer.left-1||h>composer.right+1),
    outside:!!pop&&(pop.left<composer.left-1||pop.right>composer.right+1||pop.top<0||Math.abs(pop.width-Math.min(r.width,278))>1),
    overlaps:parts.some((a,i)=>parts.slice(i+1).some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1))}
 })()`)
 assert.equal(g.slots.length,count,label);assert.ok(Math.abs(g.center-g.composerCenter)<=1,label+' strip center')
 assert.ok(Math.abs((g.slots[0]+g.slots.at(-1))/2-g.composerCenter)<=1,label+' group centers')
 if(count===3)assert.ok(Math.abs((g.slots[2]-g.slots[1])-(g.slots[1]-g.slots[0]))<=1,label+' equal distribution')
 assert.ok(!g.overflow&&!g.outside&&!g.overlaps,label+' unclipped metrics '+JSON.stringify(g));checks.push({scenario:label,...g})
}
async function shot(name,composerOnly=false){const region=composerOnly?await js(`(()=>{const c=document.querySelector('.composer').getBoundingClientRect(),r=document.querySelector('.conversation-metrics').getBoundingClientRect(),x=Math.max(0,Math.floor(c.left)-12),y=Math.max(0,Math.floor(c.top)-8);return{x,y,width:Math.min(innerWidth,Math.ceil(c.right)+12)-x,height:Math.min(innerHeight,Math.ceil(r.bottom)+8)-y}})()`):undefined;win.webContents.invalidate();await delay(220);await win.webContents.capturePage();await delay(300);let img=region?await win.webContents.capturePage(region):await win.webContents.capturePage();if(img.isEmpty()){await delay(350);img=region?await win.webContents.capturePage(region):await win.webContents.capturePage()}assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())}
;(async()=>{
 fs.writeFileSync(path.join(out,'fixture-preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)},capture:{}})")
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{cb({cancel:true});network++})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'fixture-preload.cjs')}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('[data-session-select="b"]'),'ready')
 const target='[data-session-select="b"]'
 await js('void(window.__oldRow='+sel(target)+')')
 await realClick(target,async()=>{sessions[0].messages[1].text+='。';update();await until(()=>js(sel('.message-text')+'.textContent.endsWith("。。")'),'renderer revision')})
 const kept=await js('window.__oldRow==='+sel(target));checks.push({scenario:'sidebar-pointer-across-stream-refresh',kept,selected:state.active})
 if(baseline){assert.equal(kept,false);assert.equal(state.active,'a');await realClick(target);await until(()=>state.active==='b','second click');console.log('COMPOSER UX OK: baseline reproduced first click lost during streamed update, second accepted.');return}
 assert.equal(kept,true);assert.equal(state.active,'b');assert.equal(calls.filter(x=>x.type==='select').length,1)
 // The actual WebContents mouse API delivered one select through a state revision.
 await until(()=>has('.conversation-metrics'),'metrics')
 for(const [id,project,fresh] of [['a',true,false],['b',false,false],['c',true,true],['d',false,true]]){
   if(state.active!==id)await realClick('[data-session-select="'+id+'"]')
   await until(()=>state.active===id&&has('[data-session-select="'+id+'"][aria-current="page"]'),'switch '+id)
   assert.equal(await has('[data-workspace-strip]'),fresh)
   if(fresh){assert.equal(await js(sel('[data-workspace-strip]')+'.textContent.includes("此计算机")'),true);assert.equal(await js(sel('#folder')+'.innerText.trim()'),project?'manboH':'默认目录')}
   assert.equal(await js('document.querySelectorAll(".composer #folder,.composer #context-meter,.composer-hint.elevated").length'),0)
   const controlPositions=await js('["#composer-more","#permission","#team-mode","#model","#send"].map(s=>document.querySelector(s).getBoundingClientRect().x)')
   assert.deepEqual([...controlPositions].sort((a,b)=>a-b),controlPositions)
   const below=await js('document.querySelector("#context-meter").getBoundingClientRect().top>=document.querySelector(".composer").getBoundingClientRect().bottom-1')
   assert.equal(below,true)
   if(!fresh){await realClick('#workspace-inspect');await until(()=>has('.workspace-panel #workspace-folder'),'workspace controls retained');await clickJS('.workspace-panel h2 button')}
   if(fresh&&project){
     await footerGeometry('fresh-project-single-centered-meter',1)
     const m=await point('#context-meter');assert.equal(await js('!!document.elementFromPoint('+(m.x-80)+','+m.y+')?.closest(".composer-context")'),false)
     sendMouse('mouseMove',{x:m.x-80,y:m.y});await delay(80);assert.equal(await has('#composer-context-popup'),false,'empty footer is not a hover target')
     await shot('new-project-wide')
   }
   checks.push({scenario:[fresh?'new':'existing',project?'project':'general'].join('-'),order:true,workspaceStrip:fresh})
 }
 await realClick(target);await until(()=>state.active==='b','existing')
 await realClick('.prompt-entry textarea');assert.equal(await js('document.activeElement===document.querySelector(".prompt-entry textarea")'),true)
 await realClick('#permission');assert.equal(await has('.permission-menu'),true);await realClick('#composer-more')
 assert.equal(await has('.permission-menu'),false);assert.equal(await js(sel('#composer-add-menu')+'.hidden'),false)
 assert.equal(await js('Array.from(document.querySelectorAll("#composer-add-menu button")).map(e=>e.innerText.trim()).join("|")'), '添加图片|添加文件|截图')
 await realClick('#composer-more');assert.equal(await js(sel('#composer-add-menu')+'.hidden'),true)
 assert.equal(await js('document.body.innerText.includes("占位测试")'),false)
 await realClick('.operation-toggle');assert.equal(await js('document.body.innerText.includes("占位测试")'),false)
 await realClick('.response-note summary');assert.equal(await js('document.querySelector(".response-note pre").innerText.includes("占位测试")'),true);assert.equal(await js('document.querySelector(".message-text").innerText.includes("占位测试")'),false)
 await realClick('.operation-toggle');checks.push({scenario:'summary-only-inside-explicitly-opened-record'})
 await shot('existing-chat-wide-footer',true)
 const met='#context-meter';win.webContents.debugger.attach('1.3')
 const moveAt=pos=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...pos})
 const hover=async()=>{
   const pos=await point(met),hit=await js('document.elementFromPoint('+pos.x+','+pos.y+')?.closest("#context-meter")?.id||document.elementFromPoint('+pos.x+','+pos.y+')?.outerHTML.slice(0,150)')
   assert.equal(hit,'context-meter','hit-test at '+JSON.stringify(pos)+': '+hit)
   await moveAt(pos);await until(()=>has('#composer-context-popup'),'meter popover '+JSON.stringify(pos))
 }
 await hover();assert.ok(await js(sel(met)+'.innerText.includes("≈50%")'));assert.ok(await js(sel(met)+'.getAttribute("aria-label").includes("上下文已用")'));assert.ok(await js(sel(met)+'.innerText.includes("60K/120K")'));assert.ok(await js(sel('#composer-context-popup')+'.innerText.includes("60K / 120K")'))
 assert.ok(await js(sel('.conversation-metrics')+'.innerText.includes("54.3K tok")'));assert.ok(await js(sel('.conversation-metrics')+'.innerText.includes("62 tok/s")'))
 Object.assign(state.context,{breakdown:{system:1200,tools:1600,messages:51000}});update();await until(()=>js(sel('#composer-context-popup')+'.innerText.includes("系统提示词")'),'bounded actual breakdown')
 await footerGeometry('known-values-wide',3)
 // Escape from the *editor* dismisses a pointer tooltip without taking the draft focus.
 await js('document.querySelector(".prompt-entry textarea").focus()')
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
 await until(async()=>!(await has('#composer-context-popup')),'pointer tooltip escape')
 assert.equal(await js('document.activeElement===document.querySelector(".prompt-entry textarea")'),true)
 await moveAt(await point('.prompt-entry textarea'));await until(()=>js('!document.querySelector(".composer-context").matches(":hover")'),'exit trigger');await hover()
 // Check every hit-test pixel across the gap, then move the actual pointer through it.
 const route=await js('(()=>{const m=document.querySelector("#context-meter").getBoundingClientRect(),p=document.querySelector("#composer-context-popup").getBoundingClientRect();return {x:Math.round((m.left+m.right)/2),from:Math.round((m.top+m.bottom)/2),to:Math.floor(p.bottom)-3}})()')
 assert.ok(await js('(()=>{for(let y='+route.from+';y>='+route.to+';y--)if(!document.elementFromPoint('+route.x+',y)?.closest(".composer-context"))return false;return true})()'),'continuous tooltip hit path')
 await moveAt({x:route.x,y:route.to+5});await moveAt({x:route.x,y:route.to})
 assert.ok(await has('#composer-context-popup'),'tooltip stays open while pointer traverses the gap')
 await moveAt(await point('.prompt-entry textarea'));await until(async()=>!(await has('#composer-context-popup')),'leave hover')
 await js('document.querySelector("#context-meter").focus()');await until(()=>has('#composer-context-popup'),'keyboard description')
 assert.equal(await js(sel(met)+'.getAttribute("aria-describedby")'),'composer-context-popup')
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
 await until(async()=>!(await has('#composer-context-popup')),'keyboard tooltip escape')
 assert.equal(await js('document.activeElement===document.querySelector("#context-meter")'),true)
 checks.push({scenario:'pointer-gap-focus-escape-without-stealing-focus'})
 await hover()
 await shot('existing-chat-wide-context');checks.push({scenario:'context-estimate-with-real-budget-receipt-breakdown'})
 win.setContentSize(760,560);await until(()=>js('innerWidth===760'),'narrow');await delay(160);if(await has('.rail-scrim'))await clickJS('.rail-scrim')
 await until(()=>js(sel('.composer')+'.getBoundingClientRect().width>400'),'chat surface')
 await hover();assert.ok(await js('(()=>{let p=document.querySelector(".composer").getBoundingClientRect(),b=document.querySelector("#composer-context-popup").getBoundingClientRect();return ["#composer-more","#permission","#team-mode","#model","#send"].every(s=>{let r=document.querySelector(s).getBoundingClientRect();return r.width>0&&r.left>=p.left&&r.right<=p.right})&&b.left>=0&&b.right<=innerWidth})()'))
 await footerGeometry('known-values-narrow',3);await shot('existing-chat-narrow-context')
 // A docked or zoomed pane can be narrower than the window's 760px minimum.
 await js(`document.querySelector('.bottom').style.maxWidth='310px'`);await until(()=>js('Math.abs(document.querySelector(".conversation-metrics").getBoundingClientRect().width-310)<=1'),'310px pane')
 Object.assign(state.turnMetrics,{rounds:1512,steps:2594,totalTokens:77200125,cacheHitPct:99.3,tokensPerSecond:258.6})
 update();await until(()=>js(sel('.conversation-metrics')+'.innerText.includes("77.2M")'),'compact numeric refresh')
 await moveAt(await js('(()=>{const r=document.querySelector(".conversation-metrics").getBoundingClientRect();return {x:Math.round(r.left+3),y:Math.round(r.bottom-3)}})()'));await until(()=>js('!document.querySelector(".composer-context").matches(":hover")'),'compact pointer reset')
 await hover();await footerGeometry('long-values-310px-pane',3);await shot('compact-pane-footer')
 Object.assign(state.context,{input:984735,used:519000,advertisedContext:1050000});update()
 await until(()=>js(sel(met)+'.innerText.includes("≈984.74K")'),'narrow approximate capacity')
 await footerGeometry('precise-window-310px-pane',3)
 Object.assign(state.context,context);update()
 await js(`document.querySelector('.bottom').style.maxWidth=''`);await delay(80)
 await clickJS('#settings-open');await until(()=>has('dialog.preferences[open] #chat-protocol'),'general protocol preference')
 assert.equal(await js(sel('#chat-protocol')+'.value'),'chat')
 await js('(()=>{const e='+sel('#chat-protocol')+';e.value="responses";e.dispatchEvent(new Event("change",{bubbles:true}))})()');await until(()=>state.chatProtocol.mode==='responses','manual responses')
 Object.assign(state.chatProtocol,{busy:true});update();await until(()=>js(sel('#chat-protocol')+'.disabled'),'busy guard')
 Object.assign(state.chatProtocol,{busy:false,mode:'chat',available:false,reason:'当前测试账号不支持'});update();await until(()=>js(sel('#chat-protocol option[value="responses"]')+'.disabled'),'unsupported guard')
 await clickJS('#settings-back');await until(async()=>!(await has('dialog.preferences[open]')),'close settings')
 checks.push({scenario:'chat-default-explicit-responses-switch-guards'})
 // Production renderer reads host-owned capacity separately from the working window.
 const press=async(p,needle)=>{Object.assign(state.context,p);update();await until(()=>js(sel(met)+'.innerText.includes('+JSON.stringify(needle)+')'),'context '+needle)}
 const popupText=()=>js(sel('#composer-context-popup')+'.innerText')
 const buttonText=()=>js(sel(met)+'.innerText')
 await press({source:'gateway',knownWindow:true,input:1000000,limit:1050000,advertisedContext:1050000,recommendedInput:1000000,used:519000,estimatedTotal:500000,
   breakdown:{system:6800,tools:5500,messages:294000},usageSource:'sdk-estimate'},'≈52%')
 await js(sel(met)+'.focus()');await until(()=>has('#composer-context-popup'),'focused example after preferences close');assert.ok((await buttonText()).includes('519K/1M'));assert.match(await popupText(),/模型总窗口 1\.05M/);assert.match(await js(sel(met)+'.getAttribute("aria-label")'),/模型总窗口 1,050,000 tokens/);assert.match(await js(sel('.cm-meter-pair')+'.title'),/工作输入 1,000,000 tokens · 模型总窗口 1,050,000 tokens/);assert.match(await popupText(),/59%/);assert.match(await popupText(),/占 SDK 估算用量/)
 await shot('verified-working-window')
 // Provider-only data must not be labelled as current usage or have estimated subgroups.
 await press({usageSource:'provider',used:420000},'上次输入');assert.match(await popupText(),/42%/);assert.ok(!(await popupText()).includes('系统提示词'))
 // A new working window after a compaction is not a second copy of the old count.
 await press({usageSource:'sdk-estimate',used:28000,estimatedTotal:26000,input:200000,advertisedContext:1500000,
   breakdown:{messages:12000},compaction:{outcome:'succeeded'}},'≈14%')
 assert.match(await popupText(),/28K \/ 200K/);assert.match(await popupText(),/46%/);assert.ok(!(await popupText()).includes('系统提示词'))
 await press({estimatedTotal:300,breakdown:{messages:12000},used:25000},'≈13%');assert.ok(!(await popupText()).includes('占 SDK 估算用量'))
 await press({used:null,usageSource:'unknown'},'待统计');assert.ok(!(await buttonText()).includes('%'));assert.ok(!(await popupText()).includes('对话消息'))
 await press({used:0,estimatedTotal:0,usageSource:'sdk-estimate',breakdown:null},'≈0%')
 await press({model:'unrelated-prior-model',used:180000},'待统计');assert.ok(!(await buttonText()).includes('180K'));assert.ok(!(await popupText()).includes('%'))
 // Old catalog rows must not be trusted without a valid current policy.
 await press({model,knownWindow:true,source:'catalog',workingSource:null,used:4000,advertisedContext:32768},'窗口未知');assert.ok(!(await buttonText()).includes('%'))
 Object.assign(state.context,{knownWindow:false,source:'local',workingSource:'default',used:4000,input:256000,limit:260096,advertisedContext:null,maximumWorkingInput:2097152,breakdown:null})
 state.turnMetrics={rounds:2,steps:3,totalTokens:null,cacheHitPct:null,tokensPerSecond:null,partial:true};update()
 await until(()=>js(sel(met)+'.innerText.includes("4K/256K（估）")'),'default working estimate')
 assert.ok(await js(sel('.conversation-metrics')+'.innerText.includes("缓存命中 —")'))
 assert.ok(await js(sel('.conversation-metrics')+'.innerText.includes("— tok/s")'))
 assert.ok((await buttonText()).includes('≈2%'));assert.match(await popupText(),/估计工作窗口.*默认策略.*模型真实容量未知/)
 await footerGeometry('default-256k-window-stay-centered',3)
 // Dynamic estimate can use a gateway rejection's explicit lower working
 // bound, but does not claim that bound is the model's actual total context.
 await press({workingSource:'adaptive',input:120000,maximumWorkingInput:120000,observedInput:120000,observedExact:true,used:60000},'≈50%')
 assert.match(await popupText(),/网关明确拒绝后下调.*模型真实容量未知/);assert.match(await popupText(),/120K（估）/)
 assert.ok((await buttonText()).includes('60K/120K（估）'))
 assert.equal(await js('(()=>{const parts=[...document.querySelector("#context-meter").children].map(e=>e.getBoundingClientRect());return parts.length===3&&parts.every(r=>Math.abs((r.top+r.bottom)/2-(parts[0].top+parts[0].bottom)/2)<=1)})()'),true,'wide estimated footer fits on one line')
 await shot('explicit-rejection-working-limit')
 await press({source:'local',workingSource:'adaptive',input:96000,maximumWorkingInput:96000,observedInput:96000,observedExact:false,used:48000},'48K/96K（估）')
 assert.match(await popupText(),/超窗后保守缩小估计/)
 await press({source:'local',workingSource:'manual',input:64000,maximumWorkingInput:96000,used:48000},'≈75%')
 assert.match(await popupText(),/估计工作窗口.*手动设置/)
 checks.push({scenario:'verified-working-vs-hard-window, SDK-share-vs-invoice, post-compaction, absent-vs-zero, mismatched-model, untrusted-cache, estimated-and-adaptive'})
 await footerGeometry('estimated-values-stay-centered',3)
 checks.push({scenario:'unknown-hard-capacity-estimates-rate-cache-never-invented',narrow:true})

 assert.equal(network,0);assert.deepEqual(errors,[]);console.log('COMPOSER UX OK: '+JSON.stringify(checks))
})().then(()=>{fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(checks,null,2));app.quit()}).catch(e=>{console.error(e.stack);app.exit(1)})
