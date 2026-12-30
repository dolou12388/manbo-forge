const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{dialog,WebContentsView}=require('electron')
module.exports=async({win,db,store,action,update,app,state})=>{
 assert.equal(path.dirname(fs.realpathSync.native(store)).toLowerCase(),fs.realpathSync.native(app.getPath('temp')).toLowerCase());assert.match(path.basename(store),/^manbo-p3-test-[a-f0-9]{32}$/i);assert.ok(!fs.lstatSync(store).isSymbolicLink())
 const evidence=store+'-evidence',file=path.join(evidence,'click-report.json'),model='fixture-diagnostic-no-inference',key='PRIVATE_SYNTHETIC_API_KEY_DO_NOT_LOG',input='PRIVATE_SYNTHETIC_INPUT_DO_NOT_LOG'
 fs.mkdirSync(evidence,{recursive:true})
 let requests=0,network=0,dialogs=0,choose='cancel',resolvePending=null
 global.fetch=async(url,opt)=>{const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud');assert.equal(u.pathname,'/v1/models');requests++;return Response.json({success:true,data:[{id:model}]})}
 win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 dialog.showSaveDialog=async(_win,options)=>{dialogs++;assert.ok(options.filters.some(f=>f.extensions.includes('json')));if(choose==='hold')return await new Promise(r=>{resolvePending=r});return choose==='cancel'?{canceled:true}:{canceled:false,filePath:choose==='second'?path.join(evidence,'second-report.json'):file}}
 const wc=win.webContents,js=s=>wc.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms)),query=s=>'document.querySelector('+JSON.stringify(s)+')'
 const apply=async(t,v)=>{await action(t,v);update()}
 async function until(fn,label,n=120){for(let i=0;i<n;i++){if(await fn())return;await wait(35)}throw Error('timeout '+label)}
 const digest=p=>require('node:crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex')
 const scope=()=>state().rendererScope
 const control=(op,s=scope())=>js('window.manbo.clickDiagnostics.'+op+'('+JSON.stringify(s)+')')
 const st=(s=scope())=>control('status',s)
 const sample=(data,s=scope())=>js('window.manbo.clickDiagnostics.sample('+JSON.stringify(s)+','+JSON.stringify(data)+')')
 wc.setBackgroundThrottling(false)
 await apply('login',key);await apply('model',model);await apply('autoSessionTitles',false)
 await until(()=>js('!!document.querySelector("main textarea")'),'signed in')
 assert.equal((await st()).active,false)
 const empty={reason:'interval',route:'chat',hidden:false,focused:true,counts:Array(48).fill(0),geometry:null}
 assert.equal(await sample(empty),false)
 await wait(300)
 const baseline=digest(path.join(store,'sessions.dat'))
 wc.debugger.attach('1.3');const dbg=wc.debugger
 const cdp=(type,args)=>dbg.sendCommand(type,args)
 async function click(s){await until(()=>js('!!'+query(s)+'&&!'+query(s)+'.disabled'),s);const r=await js(`(()=>{const e=${query(s)};e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);assert.ok(r.hit,s+' is clickable');for(const type of ['mouseMoved','mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:r.x,y:r.y,...(type==='mouseMoved'?{}:{button:'left',clickCount:1,buttons:type==='mousePressed'?1:0})});await wait(120)}
 await click('#interaction-shortcut');await until(()=>js('!!document.querySelector("dialog.preferences[open]")'),'settings')
 await click('#general-open');await click('#click-diagnostic-toggle');await until(async()=>(await st()).active,'started')
 await js('document.querySelector("#click-diagnostic").scrollIntoView({block:"center"})');await wait(160)
 const image=await Promise.race([wc.capturePage(),wait(1500).then(()=>null)]);if(image&&!image.isEmpty())fs.writeFileSync(path.join(evidence,'diagnostic-settings.png'),image.toPNG())
 assert.equal(await js('document.querySelector("#click-diagnostic-export").disabled'),true)
 assert.equal(await sample({...empty,secret:input}),false)
 assert.equal(await sample({...empty,route:'PRIVATE_SYNTHETIC_ROUTE'}),false)
 await click('#settings-back');await until(()=>js('!document.querySelector("dialog.preferences[open]")'),'back')
 await click('main textarea')
 // Actual input events via Electron and Chromium; never send the draft.
 const r=await js("(()=>{const e=document.querySelector('main textarea').getBoundingClientRect();return {x:Math.round(e.x+e.width/2),y:Math.round(e.y+e.height/2)}})()")
 wc.sendInputEvent({type:'mouseDown',x:r.x,y:r.y,button:'left',clickCount:1})
 wc.sendInputEvent({type:'mouseUp',x:r.x,y:r.y,button:'left',clickCount:1})
 await cdp('Input.insertText',{text:input})
 await until(()=>js('document.querySelector("main textarea").value.includes("PRIVATE_SYNTHETIC_INPUT")'),'synthetic typed draft')
 await cdp('Input.dispatchMouseEvent',{type:'mouseWheel',x:r.x,y:r.y,deltaX:0,deltaY:60})
 wc.sendInputEvent({type:'mouseWheel',x:r.x,y:r.y,deltaX:0,deltaY:60,canScroll:true})
 // Test real Electron guest bounds, no external navigation.
 const guest=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 win.contentView.addChildView(guest);guest.setBounds({x:700,y:110,width:300,height:240});guest.setVisible(true)
 await guest.webContents.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<p>PRIVATE_SYNTHETIC_GUEST</p>'))
 const mark=()=>{wc.sendInputEvent({type:'keyDown',keyCode:'F12',modifiers:['control','shift']});wc.sendInputEvent({type:'keyUp',keyCode:'F12',modifiers:['control','shift']})}
 mark();await wait(1500)
 guest.setVisible(false);win.setSize(1187,820);await wait(1300);mark();await wait(1500)
 win.contentView.removeChildView(guest);guest.webContents.close({waitForBeforeUnload:false})
 // Collect a normal passive interval, then explicitly stop and export.
 await wait(2500)
 await click('#interaction-shortcut');await click('#general-open');await click('#click-diagnostic-toggle');await until(async()=>!(await st()).active,'stopped')
 const stopped=await st();assert.ok(stopped.available&&stopped.entries>3)
 assert.equal(await sample(empty),false)
 assert.ok(!fs.existsSync(file))
 await click('#click-diagnostic-export');await wait(200);assert.ok(!fs.existsSync(file),'cancel did not write')
 choose='save';await click('#click-diagnostic-export');await until(()=>fs.existsSync(file),'manual actual file export')
 const report=JSON.parse(fs.readFileSync(file,'utf8')),raw=JSON.stringify(report)
 for(const forbidden of [input,key,model,db.active,store,file,'PRIVATE_SYNTHETIC_ROUTE','PRIVATE_SYNTHETIC_GUEST'])assert.ok(!raw.includes(forbidden),'forbidden content included')
 assert.equal(report.schema,'forge-click-diagnostic-v1');assert.equal(report.stopReason,'user');assert.ok(report.rows.length<=360)
 const h=report.rows.filter(x=>x.kind==='host'),ren=report.rows.filter(x=>x.kind==='renderer')
 assert.ok(h.some(x=>x.reason==='mark'),'actual native keyboard marker missing')
 assert.ok(h.some(x=>x.viewport?.guests?.some(g=>g.visible&&g.rect[2]===304)),'actual native guest visible geometry missing')
 assert.ok(h.some(x=>x.viewport?.guests?.some(g=>!g.visible)),'actual native guest hidden geometry missing')
 assert.ok(ren.some(x=>x.reason==='mark'&&x.geometry?.boxes?.[0]),'renderer marker geometry missing')
 assert.ok(ren.some(x=>x.reason==='resize'&&x.geometry?.boxes?.[0]),'actual user-like resize geometry missing')
 assert.ok(ren.some(x=>x.reason==='interval'&&x.geometry===null),'passive heartbeat unexpectedly reads geometry')
 const nativeCounts=h.reduce((a,x)=>a.map((v,i)=>v+x.native[i]),Array(report.nativeEvents.length).fill(0))
 const rendererCounts=ren.reduce((a,x)=>a.map((v,i)=>v+x.counts[i]),Array(report.rendererEvents.length*report.areas.length).fill(0))
 assert.ok(nativeCounts[report.nativeEvents.indexOf('keyDown')]>0,'native input count missing')
 assert.ok(rendererCounts.some(x=>x>0),'renderer passive count missing')
 const original=digest(file);await click('#click-diagnostic-export');await wait(250);assert.equal(digest(file),original,'existing report overwritten')
 assert.equal(digest(path.join(store,'sessions.dat')),baseline,'diagnostic must not change encrypted session archive (no real chat actions used)')
 assert.equal(network,0);assert.equal(db.sessions.flatMap(s=>s.messages).length,0)
 // Hold an original-account export while changing the actual local account via
 // host action. A delayed selected path must not create any file for the new account.
 const firstScope=scope(),latePath=path.join(evidence,'stale-export-must-not-exist.json')
 choose='hold';const pending=control('export',firstScope);await until(()=>!!resolvePending,'pending native save picker')
 assert.equal((await control('start',firstScope)).error,'诊断导出正在处理')
 await apply('logout');await until(async()=>!await js('!!document.querySelector("main textarea")'),'logged out')
 assert.ok((await st()).error);assert.ok((await st(firstScope)).error)
 await apply('login',key+'_SECOND_ACCOUNT');await apply('model',model);await until(()=>js('!!document.querySelector("main textarea")'),'different account')
 const secondScope=scope();assert.notEqual(secondScope,firstScope)
 const second=await st();assert.equal(second.active,false);assert.equal(second.available,false);assert.equal(second.entries,0)
 assert.ok((await control('export',firstScope)).error);assert.ok((await control('export',secondScope)).error)
 resolvePending({canceled:false,filePath:latePath});assert.equal((await pending).cancelled,true);assert.ok(!fs.existsSync(latePath))
 // Start new capture after the first picker finishes; stale renderer calls do
 // not affect this generation. A same-account stop and manual export still work.
 assert.equal((await control('start',secondScope)).active,true);assert.equal(await sample(empty,firstScope),false)
 assert.ok((await control('stop',firstScope)).error);assert.equal((await st()).active,true)
 assert.equal((await control('stop',secondScope)).available,true)
 choose='second';assert.equal((await control('export',secondScope)).saved,true)
 const secondReport=JSON.parse(fs.readFileSync(path.join(evidence,'second-report.json'),'utf8'))
 assert.equal(secondReport.stopReason,'user');assert.ok(secondReport.rows.length>=2&&secondReport.rows.length<=360)
 assert.equal(secondReport.dropped,0);assert.ok(!JSON.stringify(secondReport).includes(firstScope));assert.ok(!JSON.stringify(secondReport).includes(secondScope))
 assert.equal((await control('start',secondScope)).active,true)
 await apply('logout');await apply('login',key);await apply('model',model);await until(()=>js('!!document.querySelector("main textarea")'),'return first account')
 assert.notEqual(scope(),firstScope);assert.equal((await st()).available,false);assert.equal((await st()).active,false)
 assert.ok((await control('export',secondScope)).error)
 assert.equal(network,0)
 fs.writeFileSync(path.join(evidence,'click-diagnostic-result.json'),JSON.stringify({rows:report.rows.length,host:h.length,renderer:ren.length,marks:h.filter(x=>x.reason==='mark').length,nativeCounts,rendererCounts,dialogs,requests,network,protectedArchiveHash:baseline,exportHash:original,noPrivateMarkers:true,guestGeometry:true,accountIsolation:true,lateExportCancelled:true,staleScopeRejected:true},null,2))
 console.log('CLICK DIAGNOSTIC E2E PASS');dbg.detach();app.quit()
}
