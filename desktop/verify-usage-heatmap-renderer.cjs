// Real production renderer, fake scoped billing only. No installed profile,
// private account data, model requests, or network.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const out=process.env.MANBO_USAGE_UI_FIXTURE
if(!out||!/^D:[\\/]/i.test(out)||path.dirname(path.resolve(out)).toLowerCase()!==fs.realpathSync.native(os.tmpdir()).toLowerCase()||!/^manbo-usage-ui-[a-f\d]{32}$/i.test(path.basename(out))||!fs.existsSync(path.join(out,'ui.js')))throw Error('Isolated D: usage fixture required')
app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('force-device-scale-factor','1.5')
const now=Date.now(),currency={quota_per_unit:500000,quota_display_type:'CNY',usd_exchange_rate:1}
const state={logged:true,revision:0,account:'合成账号 A',active:'a',sessions:[{id:'a',title:'合成会话',model:'fixture-gpt',messages:[],messageCount:0}],projects:[],models:['fixture-gpt'],agentProfiles:[],permission:{mode:'default',globalMode:'default',available:false},tasks:[],recentTasks:[],taskLimit:3,skills:{available:[],selected:[]},mcp:[],searchEngine:'bing',interaction:{browser:{allowed:false,embedded:false,tabs:[]},computer:{windows:[]}}}
let win,network=0,failBilling=false,nextBill=null
const errors=[],calls=[],checks=[]
const snap=()=>structuredClone({...state,revision:++state.revision}),update=()=>win.webContents.send('state',snap())
ipcMain.handle('action',async(_,type,value,owner)=>{
 if(type==='state')return {state:snap()}
 assert.equal(owner,state.active);calls.push(type)
 if(type==='billing'){
  if(failBilling)return {error:'合成账单无权限'}
  state.bill=nextBill;update();return {state:snap()}
 }
 if(type==='redeem'||type==='receipt'){
  assert.equal(value.code,type==='redeem'?'a'.repeat(32):undefined)
  state.bill={...nextBill,checking:type==='redeem',pendingReceipt:type==='redeem'?'0d9de145-2ac9-4227-b757-5441a4c26350':null}
  return {state:snap()}
 }
 throw Error('Unexpected synthetic operation '+type)
})
const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code),node=s=>'document.querySelector('+JSON.stringify(s)+')'
const has=s=>js('!!'+node(s)),contents=s=>js(node(s)+'?.innerText||""')
async function until(fn,name){const end=Date.now()+12000;while(Date.now()<end){if(await fn())return;await wait(40)}throw Error('usage UI timeout '+name)}
async function click(s){await until(()=>js('!!'+node(s)+'&&!'+node(s)+'.disabled'),'click '+s);await js(node(s)+'.click()');await wait(70)}
async function openWallet(){await until(async()=>await has('#wallet')||await has('.sidebar-toggle'),'sidebar availability');if(!await has('#wallet'))await click('.sidebar-toggle');await click('#wallet');await click('#usage-open')}
async function shot(name,w,h){
 win.setContentSize(w,h);await until(()=>js('innerWidth==='+w+'&&innerHeight==='+h),'resize '+name)
 await js(node('.usage-heatmap')+'.scrollIntoView({block:"nearest"})');await wait(200)
 assert.ok(await js('(()=>{const H=document.querySelector(".usage-heatmap"),r=H.getBoundingClientRect(),sc=document.querySelector(".pref-scroll");return r.left>=-1&&r.right<=innerWidth+1&&H.scrollWidth<=H.clientWidth+2&&sc.scrollWidth<=sc.clientWidth+2})()'),'no outer horizontal overflow '+name)
 assert.ok(await js('devicePixelRatio>=1.45'))
 win.webContents.invalidate();await win.webContents.capturePage();await wait(170)
 const img=await win.webContents.capturePage();assert.ok(!img.isEmpty());fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())
}
const hover=async s=>{await until(()=>has(s),'hover target');await js('(()=>{const e='+node(s)+';e.dispatchEvent(new MouseEvent("mouseover",{bubbles:true,relatedTarget:null}))})()');await wait(70)}
const pass=name=>{checks.push(name);console.log('USAGE PASS '+name)}
;(async()=>{
 const {usageLedger,civilDate,timezoneInfo}=await import(require('node:url').pathToFileURL(path.join(__dirname,'usage-aggregate.mjs')).href)
 const today=civilDate(now,timezoneInfo().formatter),earlier=civilDate(now-3*86400000,timezoneInfo().formatter)
 const raw=[{created_at:Math.floor(now/1000)-1,prompt_tokens:40,completion_tokens:10,quota:500000},{created_at:Math.floor(now/1000)-1,prompt_tokens:60,completion_tokens:20,quota:250000},{created_at:Math.floor((now-3*86400000)/1000),prompt_tokens:3,completion_tokens:9,quota:10000}]
 const bill=(rows,scope='account',settings=currency,balance='¥98.50')=>({balance,used:'¥1.50',items:rows.map(row=>({time:row.created_at*1000,model:'fixture-gpt',price:'示例金额',input:row.prompt_tokens??null,output:row.completion_tokens??null})),usage:usageLedger(rows,settings,scope,now)})
 nextBill=bill(raw)
 nextBill.wallet={enabled:true,allowed:true,shop:true,bySource:[{source:'first_login',label:'首次登录',price:'¥1.50'},{source:'streak',label:'连续使用',price:'¥5.00'},{source:'qqbot_binding',label:'QQbot 绑定',price:'¥2.00'}],total:'¥8.50',streak:{days:7,progress:4,today:true,next:'¥1.00'},gifts:[{time:now,label:'QQbot 绑定',price:'¥2.00'}],receipts:[{time:now,label:'兑换码',price:'¥6.50'}]}
 const preload=path.join(out,'ui-preload.cjs')
 fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron')
 contextBridge.exposeInMainWorld('manbo',{invoke:(...args)=>ipcRenderer.invoke('action',...args),subscribe:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('state',h);return()=>ipcRenderer.removeListener('state',h)}})`,{flag:'wx'})
 await app.whenReady();session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>{network++;cb({cancel:true})})
 win=new BrowserWindow({show:false,width:1240,height:790,useContentSize:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false,preload}})
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)})
 await win.loadFile(path.join(out,'index.html'));await until(()=>has('#wallet'),'account footer')
 await openWallet();await until(()=>has('.usage-hm-grid.yearly'),'actual Wallet usage calendar')
 assert.ok((await contents('.wallet')).includes('¥98.50'));assert.equal(await js('document.querySelectorAll(".ledger tbody tr").length'),3)
 assert.equal(await js('document.querySelector(".wallet-topup input").type'),'password')
 assert.ok((await contents('.wallet-rewards')).includes('4 / 7'))
 assert.deepEqual(await js('Array.from(document.querySelectorAll(".wallet-gift-totals dd"),e=>e.textContent)'),['¥1.50','¥5.00','¥2.00'])
 await click('.wallet-tabs button:nth-child(2)');assert.ok((await contents('.ledger')).includes('QQbot 绑定'))
 await click('.wallet-tabs button:nth-child(3)');assert.ok((await contents('.ledger')).includes('兑换码'))
 await click('.wallet-tabs button:first-child')
 for(const width of [1240,760]){
  win.setContentSize(width,790)
  await until(()=>js('innerWidth==='+width),'wallet size')
  await js('document.querySelector(".pref-scroll").scrollTop=0')
  await wait(250)
  assert.ok(await js('document.querySelector(".pref-scroll").scrollWidth<=document.querySelector(".pref-scroll").clientWidth+2'))
  const img=await win.webContents.capturePage()
  fs.writeFileSync(path.join(out,'wallet-'+width+'.png'),img.resize({width}).toPNG())
 }
 pass('wallet sections, masked input, separate consumption, reward and redemption records')
 await js(node('.wallet-topup input')+'.focus()')
 await win.webContents.insertText('a'.repeat(31))
 assert.equal(await js(node('.wallet-topup .primary')+'.disabled'),true)
 await win.webContents.insertText('a')
 await until(()=>js('!'+node('.wallet-topup .primary')+'.disabled'),'complete code')
 for(const type of ['keyDown','char','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Enter'})
 await until(async()=>(await contents('.wallet-topup')).includes('核对结果'),'keyboard submit')
 await click('.wallet-receipt-ref summary')
 await js('Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.fixtureCopied=text}}})')
 await click('.wallet-receipt-ref button')
 assert.equal(await js('window.fixtureCopied'),'0d9de145-2ac9-4227-b757-5441a4c26350')
 assert.equal(await js(node('.wallet-receipt-ref input')+'.readOnly'),true)
 await click('.wallet-topup .wallet-row button')
 await until(()=>has('.wallet-topup input'),'receipt checked')
 assert.equal(await js(node('.wallet-topup input')+'.value'),'')
 pass('keyboard submit once and mouse receipt check without resending code')
 const date=s=>'[data-usage-day="'+s+'"]'
 await hover(date(today));const data=await contents('#usage-day-detail')
 assert.ok(data.includes(today)&&data.includes('2 条')&&data.includes('100 / 30')&&data.includes('130')&&data.includes('¥1.50'),data)
 assert.equal(await js(node(date(today))+'.classList.contains("unknown")'),false)
 assert.ok((await contents('.usage-hm-range')).includes(earlier))
 assert.ok((await contents('.usage-hm-note')).includes('不是完整日账单'))
 await shot('usage-year-1240',1240,790);await shot('usage-year-760',760,560)
 assert.ok(await js('(()=>{const e=document.querySelector(".usage-hm-viewport");return e.scrollWidth<=e.clientWidth||e.scrollLeft>=e.scrollWidth-e.clientWidth-2})()'),'narrow year fits or starts at the latest dates')
 await click('.usage-hm-grid .usage-hm-cell.unknown')
 assert.ok((await contents('#usage-day-detail')).includes('不代表零使用'));assert.ok(!(await contents('#usage-day-detail')).includes('0 条'))
 pass('actual Wallet balance and daily sample hover, real annual grid with unknown days and bounded horizontal scrolling at 1240/760')
 await click('#usage-period-month');assert.ok(await has('#usage-month'));await click(date(today))
 assert.ok((await contents('#usage-day-detail')).includes('¥1.50'))
 await shot('usage-month-760',760,560)
 const menuValue=await js(node('#usage-month')+'.value'),options=await js('Array.from('+node('#usage-month')+'.options).map(o=>o.value)')
 const emptyMonth=options.find(m=>m!==menuValue&&!m.startsWith(earlier.slice(0,7)))
 assert.ok(emptyMonth)
 await js('(()=>{const e='+node('#usage-month')+';e.value='+JSON.stringify(emptyMonth)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()')
 await until(()=>js('Array.from(document.querySelectorAll(".usage-hm-grid.monthly button")).every(e=>e.classList.contains("unknown"))'),'old month only unknown')
 assert.ok((await contents('#usage-day-detail')).includes('未返回可核实'))
 pass('month selection and unknown past month never invent zero usage')
 // Switch actual synthetic state. The component derives data from the
 // current scoped response, not a cached copy of old account rows.
 win.setContentSize(1240,790);await until(()=>js('innerWidth===1240'),'wide login mode');state.account=null;update()
 await until(async()=>!(await has('.usage-heatmap')),'login mode remount closes previous wallet')
 await openWallet()
 await until(()=>has('.usage-hm-unavailable'),'mismatched account/key metadata ignored')
 assert.ok(!(await contents('.wallet')).includes('¥1.50'));assert.ok(!(await contents('.wallet')).includes('¥98.50'))
 nextBill=bill([{created_at:Math.floor(now/1000)-1,prompt_tokens:2,quota:0}],'key',{},'不限额')
 await click('.wallet [title="刷新账单"]');await until(()=>has('.usage-hm-grid'),'key billing refreshed')
 await click('#usage-period-year');await click(date(today))
 const keyDetail=await contents('#usage-day-detail')
 assert.ok(keyDetail.includes('1 条')&&keyDetail.includes('未核实')&&keyDetail.includes('部分'),keyDetail)
 assert.ok(!keyDetail.includes('¥1.50'));assert.ok((await contents('.wallet')).includes('不限额'))
 assert.ok((await contents('.usage-hm-note')).includes('费用换算未核实'))
 await shot('usage-key-partial-1240',1240,790)
 state.account='合成账号 B';nextBill=bill([],'account',currency,'¥2.00');state.bill=nextBill;update()
 await until(async()=>!(await has('.usage-heatmap')),'new account remount closes old wallet');await openWallet()
 await until(()=>has('.usage-hm-grid.yearly'),'new account empty sample')
 assert.ok(await js('Array.from(document.querySelectorAll(".usage-hm-grid button")).every(b=>b.classList.contains("unknown"))'))
 assert.ok((await contents('.usage-hm-range')).includes('没有可按日期归类'))
 assert.ok((await contents('.wallet')).includes('¥2.00'));assert.ok(!(await contents('.wallet')).includes('¥98.50'))
 pass('scope mismatch, API key partial/unknown currency, new account empty loads without prior balance/day data')
 failBilling=true;await click('.wallet [title="刷新账单"]');await until(()=>has('.usage-hm-unavailable'),'billing error safe unavailable')
 assert.ok((await contents('.usage-hm-unavailable')).includes('无权限'));assert.equal(await has('.usage-hm-grid'),false)
 assert.equal(network,0);assert.deepEqual(errors,[]);assert.deepEqual(calls.filter(c=>c!=='billing'),['redeem','receipt'])
 pass('unavailable credentials hide calendar/previous day detail; no network or automatic extra endpoints')
 fs.writeFileSync(path.join(out,'usage-renderer.json'),JSON.stringify({checks,network,calls:calls.length},null,2))
 console.log('USAGE HEATMAP RENDERER OK');app.quit()
})().catch(e=>{console.error(e.stack);app.exit(1)})
