// Actual product renderer/preload, isolated Electron fixture only.
// Capture synthetic records, no private state, no real network.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P67_CITATIONS_UI_FIXTURE
if(!out||!/^manbo-p67-citations-ui-[a-z\d-]+$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const sessionId='s-demo',checkedAt='2026-12-24T06:12:00Z'
const source=(turnId,id,title,extra={})=>({sessionId,turnId,id,title,checkedAt,kind:'repository',site:'github.com',url:'https://github.com/'+title,...extra})
const old={id:'old',role:'assistant',text:'旧消息 [S1] [S99]'}
const first={id:'first',turnId:'turn-a',role:'assistant',text:'样例 Orca：模型声称上一次的仓库有 20 万星 [S1]。',sources:[source('turn-a','S1','demo-a/orca',{repo:{fullName:'demo-a/orca',stars:3}})]}
const second={id:'second',turnId:'turn-b',role:'assistant',text:[
  '这一次调研针对 demo-b/orca。仓库星标 0 [S1]。项目自述是本地研究工具 [S2]。',
  '',
  '示例：无法匹配的编号 [S99]、[S3] 不应成为来源。**待人工确认 [S1]**。',
  '',
  '[S1](https://model.example.test/not-evidence) 是模型撰写的普通链接。行内代码：'+String.fromCharCode(96)+'[S1]'+String.fromCharCode(96)+'。',
  '',
  '~~~text',
  '[S1]',
  '~~~',
  '',
  '<span data-source-citation="S1"></span>',
  '',
  '以上是根据已取得资料的分析，不能证明代码质量。'
].join('\n'),sources:[
  source('turn-b','S1','demo-b/orca',{repo:{fullName:'demo-b/orca',stars:0,language:'Rust',license:'MIT'}}),
  source('turn-b','S2','demo-b/orca · README',{kind:'readme',url:'https://github.com/demo-b/orca#readme',excerpt:'项目作者自述：本地研究工具。'}),
  source('turn-a','S3','wrong/orca')
]}
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false}
const state={revision:0,logged:true,account:'离线示例',active:sessionId,sessions:[{id:sessionId,title:'项目调研示例',model:'示例模型',messages:[old,first,second],messageCount:3}],projects:[],models:['示例模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser,computer:{windows:[],supported:true,target:null}}}
const calls=[],network=[],errors=[];let win
const snap=()=>({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  assert.equal(owner,state.active);calls.push({t,v})
  if(t==='interactionBrowser'){assert.equal(v.action,'open');assert.equal(v.url,'https://model.example.test/not-evidence')
    Object.assign(browser,{open:true,visible:true,activeTab:'one',origin:'https://model.example.test',tabs:[{id:'one',title:'普通模型链接',origin:'https://model.example.test',active:true}]})
  }else if(t==='interactionBrowserViewport'){browser.nativeVisible=!!v.visible}
  else throw Error('Unexpected action '+t)
  return {state:snap()}
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
const firstSection='[data-run="turn-a"]',secondSection='[data-run="turn-b"]'
const cite=section=>section+' .source-citation'
const detail=section=>section+' .research-sources'
const card=(section,id)=>section+' [data-source="'+id+'"]'
async function key(code,vk){
  const d=win.webContents.debugger,k=code==='Space'?' ':code
  await d.sendCommand('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:vk})
  await d.sendCommand('Input.dispatchKeyEvent',{type:'char',text:code==='Enter'?'\r':' ',key:k,code,windowsVirtualKeyCode:vk})
  await d.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:vk})
}
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(90)}
async function capture(name){
  win.webContents.invalidate();await wait(180);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000,'non-blank source fixture');fs.writeFileSync(path.join(out,name+'.png'),buf)
}
function assertLocal(){assert.deepEqual(calls,[]);assert.deepEqual(network,[])}
;(async()=>{
  await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:850,useContentSize:true,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'))
  await until(()=>js('!!'+sel(cite(secondSection))),'citation rendered')
  assert.equal(await js('document.querySelectorAll(".source-citation").length'),4)
  assert.match(await js(sel('.answer:first-child')+'.innerText'),/旧消息 \[S1\] \[S99\]/)
  assert.match(await js(sel(secondSection+' .message-text')+'.innerText'),/\[S99\]、\[S3\]/)
  assert.equal(await js(sel(secondSection+' .message-browser-link')+'.innerText'),'S1')
  assert.equal(await js('document.querySelectorAll("code .source-citation, pre .source-citation, .message-browser-link .source-citation").length'),0)
  assert.match(await js(sel(secondSection+' pre')+'.innerText'),/\[S1\]/)
  assert.equal(await js(sel(detail(firstSection))+'.open||'+sel(detail(secondSection))+'.open'),false)
  assertLocal()
  win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  const s1=card(secondSection,'S1'),s2=card(secondSection,'S2')
  await js(sel(cite(secondSection))+'.focus()');await key('Enter',13)
  await until(()=>js('document.activeElement==='+sel(s1)),'focus second turn S1')
  assert.ok(await js(sel(detail(secondSection))+'.open'));assert.equal(await js(sel(detail(firstSection))+'.open'),false)
  assert.equal(await js(sel(s1+' .source-metrics dd')+'.innerText'),'0')
  await click(cite(secondSection)+':nth-of-type(2)');await until(()=>js('document.activeElement==='+sel(s2)),'focus S2')
  await click(cite(firstSection));await until(()=>js('document.activeElement==='+sel(card(firstSection,'S1'))),'focus first turn S1')
  assert.equal(await js(sel(card(firstSection,'S1')+' .source-metrics dd')+'.innerText'),'3')
  assert.match(await js(sel(firstSection+' .message-text')+'.innerText'),/20 万星/)
  assert.match(await js(sel(card(firstSection,'S1'))+'.innerText'),/获取于/)
  assert.match(await js(sel(detail(secondSection)+' .source-disclaimer')+'.innerText'),/不代表所有结论已通过事实核验/)
  assertLocal()
  // Visual evidence: realistic report + opened card in all three chat widths.
  state.sessions[0].messages=[{id:'question',role:'user',text:'调研一下 demo-b/orca。'},
    {...second,text:'## 项目用途与适用性\n\ndemo-b/orca 是一个本地研究工具。仓库星标为 0 [S1]，仓库资料显示使用 Rust 和 MIT 许可证。\n\nREADME 自述支持本地组织调研任务 [S2]。未审阅源码，项目质量仍需进一步核对。'}]
  state.sessions[0].messageCount=2;update()
  await until(()=>js('document.querySelectorAll(".source-citation").length===2'),'clean report')
  for(const width of [850,1240,1600]){
    await resize(width);await click(cite(secondSection));await js('document.querySelector(".feed").scrollTop=0')
    assert.ok(await js('document.body.scrollWidth<=innerWidth && document.querySelector(".feed").scrollWidth<=document.querySelector(".feed").clientWidth+1 && document.querySelector(".feed").getBoundingClientRect().bottom<=document.querySelector(".composer").getBoundingClientRect().top+1'))
    await capture('p67-2-citations-'+width)
  }
  const web={id:'web',turnId:'turn-web',role:'assistant',text:[
    '搜索摘录为 **15%**。[S1-aaaaaaaaaa]',
    '对照示例：5% [S1-aaaaaaaaaa]，旧轮引用 [S1-bbbbbbbbbb]，无标识 [S1]。',
    'DOI 10.1234/other [S1-aaaaaaaaaa]',
    '仅有标题 [S2-cccccccccc]'
  ].join('\n\n'),sources:[
    source('turn-web','S1','Synthetic study',{kind:'web',citeAs:'S1-aaaaaaaaaa',site:'doi.org',url:'https://doi.org/10.1234/sample',excerpt:'Only 15% of participants returned.'}),
    source('turn-web','S2','仅有检索标题',{kind:'web',citeAs:'S2-cccccccccc',site:'example.org',url:'https://example.org/study'})
  ]}
  state.sessions[0].messages=[web];state.sessions[0].messageCount=1;update()
  await until(()=>js('document.querySelectorAll(".source-citation").length===4'),'scoped web results')
  assert.equal(await js('document.querySelectorAll(".citation-unbound").length'),2)
  assert.ok(await js('!document.querySelector(".source-citation").classList.contains("citation-review")'))
  const prose=await js('document.querySelector(".message-text").innerText')
  assert.match(prose,/比例/);assert.match(prose,/DOI 与来源链接不符/);assert.match(prose,/仅标题/)
  assert.doesNotMatch(prose,/aaaaaaaaaa|bbbbbbbbbb|cccccccccc/)
  await click('.source-citation')
  await until(()=>js('document.activeElement?.dataset.source==="S1"'),'local web reference focus')
  assert.match(await js('document.querySelector(".research-sources").innerText'),/未读取全文/)
  await capture('web-evidence')
  assertLocal()
  // A source tag change with identical text invalidates the parsed binding.
  web.sources[0].citeAs='S1-dddddddddd';update()
  await until(()=>js('document.querySelectorAll(".source-citation").length===1'),'revoke stale scoped token')
  assertLocal()
  // A model-authored URL remains a normal link, never a registered citation.
  state.sessions[0].messages=[second];state.sessions[0].messageCount=1;update()
  await until(()=>js('!!'+sel('.message-browser-link')),'normal hyperlink')
  assertLocal();await click('.message-browser-link')
  await until(()=>js('!!'+sel('#browser-dock')),'visible browser')
  assert.equal(calls.filter(x=>x.t==='interactionBrowser').length,1)
  assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  console.log('P67 CITATIONS RENDERER OK: message-local trusted IDs, same-ID distinct turns, unknown/legacy text, normal model link, code and raw HTML, keyboard-to-local detail without IPC, 850/1240/1600 widths.')
  win.webContents.debugger.detach();app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})