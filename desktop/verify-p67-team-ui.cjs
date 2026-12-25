// Real Electron renderer/preload on synthetic collaboration records.
// Runtime assignment and model/tool isolation are covered separately by SDK fixtures.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const out=process.env.MANBO_P67_TEAM_UI_FIXTURE
if(!out||!/^manbo-p67-team-ui-[a-z\d-]+$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const sessionId='team-demo',checkedAt='2026-12-24T07:20:00Z'
const source=(turnId,id,title,extra={})=>({sessionId,turnId,id,title,checkedAt,kind:'repository',site:'github.com',url:'https://github.com/'+title,...extra})
const member=(name,model,task,result,researchEvidence,extra={})=>({name,model,task,result,status:'已完成',reads:[],...(researchEvidence?{researchEvidence}:{}),...extra})
const auto={id:'auto',turnId:'auto-turn',role:'assistant',model:'示例主模型',runState:'succeeded',text:'仓库星标为 0 [S1]。README 只提供作者自述 [S2]。仍需进一步核对代码；未知编号 [S99]。',sources:[
  source('auto-turn','S1','sample-research/orca',{repo:{fullName:'sample-research/orca',stars:0,language:'TypeScript'}}),
  source('auto-turn','S2','sample-research/orca · README',{kind:'readme',url:'https://github.com/sample-research/orca#readme',excerpt:'组织 research task'}),source('other','S3','wrong/orca')
],team:[
  member('架构分析','demo-architecture','根据本轮资料分析架构可能性','项目描述提示采用任务编排 [S2]，但 README 不能证明实际依赖和实现。还需要源码核对。',{status:'available',ids:['S1','S2']},{phase:'review',rounds:[{phase:'initial',status:'已完成',result:'模型报告曾声称 [S99]，待核查。'}]}),
  member('适用性评估','demo-suitability','评估适用性与反证','曾推测有 20 万星 [S99]。应以仓库实际星标 0 [S1] 为准。 [S1](https://model.example.test/fake)',{status:'available',ids:['S1','S2','S3','S99']})
],peerCollaboration:true,peerStatus:'completed',peerMessages:[
  {id:'q1',kind:'question',fromName:'架构分析',toName:'适用性评估',status:'answered',text:'是否能从 [S2] 证明实现？'},
  {id:'r1',kind:'reply',replyTo:'q1',fromName:'适用性评估',toName:'架构分析',status:'delivered',text:'不能，未知编号 [S99] 不可作为资料。'}
]}
const manual={id:'manual',turnId:'manual-turn',role:'assistant',model:'示例主模型',text:'主模型在成员分析后才获得数据 [S1]。',runState:'succeeded',sources:[source('manual-turn','S1','later/orca')],team:[
  member('手动架构','demo-architecture','先分析项目架构','本轮证据不足，不应假定实现。',{status:'unavailable',ids:[]}),
  member('手动评估','demo-suitability','先分析使用场景','尚未取得资料。',{status:'unavailable',ids:[]})
]}
const legacy={id:'legacy',turnId:'legacy-turn',role:'assistant',text:'旧协同消息 [S1]',team:[member('旧助手','demo-old','旧分工','旧分析')] }
const ordinary={id:'ordinary',turnId:'ordinary-turn',role:'assistant',text:'协同关闭：普通助手答复 [S1]。',sources:[source('ordinary-turn','S1','ordinary/orca')]}
const browser={allowed:true,enabled:true,embedded:true,open:false,visible:false,nativeVisible:false,hostObscured:false,viewportEpoch:0,vision:false,runAccess:false,tabs:[],activeTab:null,origin:'',takeover:false,canBack:false,canForward:false}
const state={revision:0,logged:true,account:'离线示例',active:sessionId,sessions:[{id:sessionId,title:'项目调研协同',model:'示例主模型',messages:[ordinary,legacy,auto,manual],messageCount:4}],projects:[],models:['示例主模型'],agentProfiles:[],taskLimit:3,tasks:[],recentTasks:[],permission:{mode:'default',available:false},skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser,computer:{windows:[],supported:true,target:null}}}
const calls=[],network=[],errors=[];let win
const snap=()=>({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',(e,t,v,owner)=>{
  assert.equal(e.sender,win.webContents)
  if(t==='state')return {state:snap()}
  calls.push({t,v});throw Error('Unexpected action '+t)
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),sel=s=>'document.querySelector('+JSON.stringify(s)+')'
const until=async(fn,what)=>{for(let i=0;i<100;i++){if(await fn())return;await wait(50)}throw Error('Timed out: '+what)}
async function click(selector){await js(sel(selector)+'.click()');await wait(70)}
async function resize(width){win.setContentSize(width,850);await until(()=>js('innerWidth==='+width),'resize '+width);await wait(90)}
async function capture(name){
  win.webContents.invalidate();await wait(180);const img=await win.webContents.capturePage()
  assert.ok(!img.isEmpty());const buf=img.toPNG();assert.ok(buf.length>9000);fs.writeFileSync(path.join(out,name+'.png'),buf)
}
const run=turn=>'[data-run="'+turn+'"]'
const evidence=section=>section+' .tw-evidence'
const tab=(section,index)=>section+' [data-member="'+index+'"]'
const autoSel=run('auto-turn'),manualSel=run('manual-turn'),legacySel=run('legacy-turn')
async function read(s){return js(sel(s)+'?.innerText||""')}
async function memberUI(s,i){if(!await js(sel(s+' .tw-shell')+'.open'))await click(s+' .tw-launch');await click(tab(s,i))}
async function assertNoAlias(s){assert.equal(await js('document.querySelectorAll('+JSON.stringify(s+' .tw-shell .source-citation, '+s+' .tw-shell .message-browser-link')+').length'),0)}
;(async()=>{
  await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{network.push(details.url);cb({cancel:true})})
  win=new BrowserWindow({show:false,width:1240,height:850,useContentSize:true,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(out,'preload.cjs')}})
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
  await win.loadFile(path.join(out,'index.html'));await until(()=>js('!!'+sel(autoSel+' .tw-launch')),'collaboration rendered')
  assert.equal(await js('!!'+sel(run('ordinary-turn')+' .tw-shell')),false)
  assert.equal(await js('document.querySelectorAll(".tw-evidence").length'),0)
  assert.equal(await js(sel(autoSel+' .tw-shell')+'.open'),false)
  assert.equal(await js('document.querySelectorAll('+JSON.stringify(autoSel+' .message-text .source-citation')+').length'),2)
  await memberUI(autoSel,0)
  assert.match(await read(evidence(autoSel)),/主 Agent 提供资料：S1、S2。助手未独立联网核验/)
  assert.match(await read(autoSel+' .tw-report'),/\[S2\]/);await assertNoAlias(autoSel)
  await memberUI(autoSel,1)
  assert.match(await read(evidence(autoSel)),/部分编号未匹配/)
  assert.doesNotMatch(await read(evidence(autoSel)),/S3|S99/)
  assert.match(await read(autoSel+' .tw-report'),/20 万星 \[S99\]/);await assertNoAlias(autoSel)
  await click(autoSel+' .source-citation');assert.equal(await read(autoSel+' [data-source="S1"] .source-metrics dd'),'0')
  await click(tab(autoSel,-2));assert.match(await read(autoSel+' .tw-peer-list'),/未知编号 \[S99\]/);await assertNoAlias(autoSel)
  await memberUI(manualSel,0);assert.match(await read(evidence(manualSel)),/没有已匹配的调研资料/)
  assert.doesNotMatch(await read(evidence(manualSel)),/S1/,'later primary results must not relabel manual members')
  await memberUI(legacySel,0);assert.equal(await js('!!'+sel(evidence(legacySel))),false)
  // Existing team workspace stays collapsed after click, ordinary chat has none.
  await click(legacySel+' .tw-launch');assert.equal(await js(sel(legacySel+' .tw-shell')+'.open'),false)
  assert.deepEqual(calls,[])
  // Screenshots using only consistent synthetic assigned evidence.
  state.sessions[0].messages=[{id:'question',role:'user',text:'协同研究一下 sample-research/orca，分析用途和风险。'},{...auto,team:[auto.team[0],{...auto.team[1],researchEvidence:{status:'available',ids:['S1','S2']},result:'资料只说明项目方向；仓库星标 0 [S1]，不评价源码质量。'}],text:'现有资料支持初步分析，尚需进一步核对。仓库数据 [S1] 与 README 自述 [S2] 是不同证据。'}]
  state.sessions[0].messageCount=2;update();await until(()=>js('document.querySelectorAll(".tw-shell").length===1'),'clean report');await memberUI(autoSel,0)
  for(const width of [850,1240,1600]){
    await resize(width);await js('document.querySelector(".feed").scrollTop=0')
    assert.ok(await js('document.body.scrollWidth<=innerWidth && document.querySelector(".feed").scrollWidth<=document.querySelector(".feed").clientWidth+1 && document.querySelector(".feed").getBoundingClientRect().bottom<=document.querySelector(".composer").getBoundingClientRect().top+1'))
    await capture('p67-3-team-'+width)
  }
  state.sessions[0].messages=[{id:'question2',role:'user',text:'手动让两位助手先分析，再收集资料。'},manual];update();await until(()=>js('!!'+sel(manualSel+' .tw-launch')),'manual view');await memberUI(manualSel,0);await resize(1240);await capture('p67-3-team-insufficient')
  assert.deepEqual(calls,[]);assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  console.log('P67 TEAM RENDERER OK: actual member material vs evidence insufficient, manual late-source not attributed, old/closed layout, same-turn IDs, reports/peer untrusted plain, real source data preserved, 850/1240/1600 layout without IPC or network.')
  app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})