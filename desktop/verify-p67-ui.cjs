// Isolated app Chromium + actual renderer/preload, synthetic source store and action boundary.
// No model/network calls or installation files; screenshots come only from this window.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P67_UI_FIXTURE
if(!out||!/^manbo-p67-ui-[a-z\d-]+$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('disable-renderer-backgrounding')
const sessionId='sample-session',turnId='sample-turn', checkedAt='2026-12-24T06:12:00Z'
const base={sessionId,turnId,site:'github.com',checkedAt}
const row=(id,kind,title,extra={})=>({...base,id,kind,title,...extra})
const repo=(fullName,stars,language)=>({fullName,stars,language,created:'2026-01-01T10:00:00Z',pushed:'2026-12-21T11:00:00Z',archived:false})
const basic={id:'ordinary',role:'assistant',text:'你好！'}
const evidence={id:'answer',turnId,role:'assistant',text:'找到了两个同名项目。先选一个候选，再查看它的仓库资料。',sources:[
  row('S1','candidate','sample-labs/orca',{url:'https://github.com/sample-labs/orca',repo:repo('sample-labs/orca',0,'TypeScript'),excerpt:'将多个工作步骤组织为可追踪的研究任务。',incomplete:true}),
  row('S2','candidate','sample-audio/orca',{url:'https://github.com/sample-audio/orca',repo:repo('sample-audio/orca',38,'Rust'),excerpt:'实时整理声学采样的桌面工具。'}),
  row('S3','web','很长的公开资料标题'.repeat(24),{site:'docs.example.test',excerpt:'仅取得搜索摘要，未打开全文。'}),
  row('S4','repository','sample-labs/orca',{url:'https://github.com/sample-labs/orca',repo:repo('sample-labs/orca',0,'TypeScript'),readmeUnavailable:true}),
  row('S5','web','非法链接只展示站点',{url:'javascript:alert(123)',site:'docs.example.test'}),
  row('S6','web','不同轮次不可引用',{turnId:'other'}),
  row('S7','web','其他会话不可引用',{sessionId:'other'}),
  row('S8','web','账户链接不可点击',{url:'https://user:pass@example.test',site:'example.test'})
]}
const messages=[basic,evidence]
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false}
const s={revision:0,logged:true,account:'离线示例',active:sessionId,sessions:[{id:sessionId,title:'Orca 项目调研',model:'示例模型',messages,messageCount:2}],projects:[],models:['示例模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser,computer:{windows:[],supported:true,target:null}}}
const calls=[],network=[],errors=[];let win
const snap=()=>({...s,revision:++s.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  assert.equal(owner,s.active);calls.push({t,v})
  if(t==='interactionBrowser'){assert.equal(v.action,'open');assert.equal(v.url,'https://github.com/sample-audio/orca')
    Object.assign(browser,{open:true,visible:true,activeTab:'one',origin:'https://github.com',tabs:[{id:'one',origin:'https://github.com',title:'本地夹具',active:true}]})
  }else if(t==='interactionBrowserViewport'){browser.nativeVisible=!!v.visible}
  else throw Error('Unexpected action '+t)
  return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
async function capture(name){
  win.webContents.invalidate();await wait(250);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000,'non-blank source fixture');fs.writeFileSync(path.join(out,name+'.png'),buf)
}
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(120)}
async function input(v){await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,'+JSON.stringify(v)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');await wait(70)}
async function top(){await js('document.querySelector(".feed").scrollTop=0');await wait(60)}
const clamp=()=>js('document.body.scrollWidth<=innerWidth && document.querySelector(".feed").scrollWidth<=document.querySelector(".feed").clientWidth+1 && document.querySelector(".feed").getBoundingClientRect().bottom<=document.querySelector(".composer").getBoundingClientRect().top+1 && document.querySelector(".composer").getBoundingClientRect().bottom<=innerHeight')
;(async()=>{
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  win=new BrowserWindow({show:false,useContentSize:true,width:1240,height:850,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'))
  const details='.research-sources',sum=details+'>summary',card=id=>'[data-source="'+id+'"]'
  await until(()=>js('!!'+sel(sum)),'rendered')
  assert.equal(await js('document.querySelectorAll(".research-sources").length'),1);assert.equal(await js(sel(details)+'.open'),false)
  assert.match(await js(sel(sum)+'.innerText'),/来源 · 6/);assert.equal(await js(sel(card('S1'))+'.checkVisibility()'),false)
  await capture('p67-sources-collapsed')
  // Chromium input events, not an artificial click or directly assigning details.open.
  win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await js(sel(sum)+'.focus()');assert.ok(await js('document.activeElement==='+sel(sum)),'summary focus')
  async function key(code,vk){
    const d=win.webContents.debugger;const k=code==='Space'?' ':code
    await d.sendCommand('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:vk})
    await d.sendCommand('Input.dispatchKeyEvent',{type:'char',text:code==='Enter'?'\r':' ',key:k,code,windowsVirtualKeyCode:vk})
    await d.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:vk})
  }
  await key('Enter',13);await until(()=>js(sel(details)+'.open'),'Enter opens')
  await key('Space',32);await until(()=>js('!'+sel(details)+'.open'),'Space closes');await key('Enter',13)
  assert.equal(await js(sel(card('S1')+' .source-metrics dd')+'.innerText'),'0')
  assert.match(await js(sel(card('S1'))+'.innerText'),/候选结果不完整/);assert.match(await js(sel(card('S4'))+'.innerText'),/README 正文未获取/)
  assert.ok(await js(sel(card('S1')+' time')+'.dateTime')===checkedAt)
  assert.equal(await js('!!'+sel(card('S3')+' button')+'||!!'+sel(card('S5')+' button')+'||!!'+sel(card('S8')+' button')),false)
  assert.equal(await js('!!'+sel(card('S6'))+'||!!'+sel(card('S7'))),false)
  assert.deepEqual(calls,[])
  // Preserve exact existing text (including whitespace), never send, never invoke lookup.
  await click(card('S2')+' .source-candidate');assert.equal(await js(sel('textarea')+'.value'),'/github sample-audio/orca')
  assert.equal(await js('document.activeElement===document.querySelector("textarea")'),true)
  const draft='已有草稿  ';await input(draft)
  assert.match(await js(sel(card('S1')+' .source-candidate')+'.innerText'),/追加/)
  await click(card('S1')+' .source-candidate');assert.equal(await js(sel('textarea')+'.value'),draft+'\nsample-labs/orca')
  await input('x'.repeat(23999));assert.equal(await js(sel(card('S1')+' .source-candidate')+'.disabled'),true)
  await input('');assert.deepEqual(calls,[])
  // Overflow is explicitly surfaced without widening the 12-record cap.
  const baseline=evidence.sources
  evidence.sources=Array.from({length:12},(_,i)=>row('S'+(i+1),'web','资料 '+(i+1)));evidence.sourceOverflow=true;update()
  await until(()=>js(sel(sum)+'.innerText.includes("12")'),'capped/overflow')
  assert.match(await js(sel('.source-overflow')+'.innerText'),/前 12/)
  // Keep diagnostic records out of the screenshots: show only the synthesized research story.
  evidence.sources=baseline.slice(0,4);delete evidence.sourceOverflow;messages[0]={id:'question',role:'user',text:'调研一下 orca 这个开源项目。'};update()
  await until(()=>js(sel(sum)+'.innerText.includes("4")'),'sanitized screenshot state')
  for(const width of [850,1240,1600]){
    await resize(width);await top();assert.ok(await clamp(),'layout at '+width)
    assert.ok(await js('(()=>{const n='+sel(card('S3')+' .source-title')+';return n.scrollWidth>n.clientWidth&&getComputedStyle(n).textOverflow==="ellipsis"})()'))
    await capture('p67-sources-'+width)
  }
  await resize(1240)
  // Explicit source activation follows existing manual-browser route. Mock IPC, no external navigation.
  await click(card('S2')+' .source-open');await until(()=>js('!!'+sel('#browser-dock')),'actual dock')
  s.busy=sessionId;s.awaiting=true;s.tasks=[{id:sessionId,runId:'later-task',title:'读取网页',status:'待审批',approvalId:'browser-review'}]
  s.approval={permissionMode:'default',id:'browser-review',runId:'later-task',sessionId,kind:'browser',title:'批准网页读取',detail:'离线示例：读取此页',risk:'逐次审批'}
  update();await until(()=>js('!!'+sel('#browser-dock #allow')),'approval retained')
  await top();assert.equal(await js(sel(card('S2')+' .source-open')+'.disabled'),true)
  assert.ok(await js('document.querySelector(".composer").getBoundingClientRect().right<=document.querySelector("#browser-dock").getBoundingClientRect().left+1'))
  assert.ok(await clamp())
  for(const width of [1240,1600,850]){
    await resize(width);await wait(300)
    if(width>=1000){
      await js('document.querySelector(".research-sources").scrollIntoView({block:"start"})')
      assert.ok(await js('document.querySelector(".composer").getBoundingClientRect().right<=document.querySelector("#browser-dock").getBoundingClientRect().left+1'))
    }
    const approvalBounds=await js('document.querySelector("#allow").getBoundingClientRect().toJSON()')
    assert.ok(approvalBounds.x>=0&&approvalBounds.right<=width+1&&approvalBounds.bottom<=850&&approvalBounds.width>0)
    await capture('p67-sources-approval-'+width)
  }
  assert.equal(calls.filter(x=>x.t==='interactionBrowser').length,1)
  assert.ok(calls.every(x=>['interactionBrowser','interactionBrowserViewport'].includes(x.t)));assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  console.log('P67 RENDERER OK: collapsed/keyboard, source ownership, metrics, unavailable/unsafe links, candidate draft preservation, 850/1240/1600 layout, explicit browser open and isolated approval, zero network or model calls.')
  win.webContents.debugger.detach();app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})