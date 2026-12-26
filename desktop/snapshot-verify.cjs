// Run via Electron with an isolated, prebuilt snapshot-lab.jsx fixture directory as the last argument.
const {app,BrowserWindow,session}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const dir=path.resolve(process.argv.at(-1)),run=path.join(dir,'profile')
if(!fs.existsSync(path.join(dir,'snapshot-lab.html')))throw Error('Missing synthetic fixture.')
app.setPath('userData',run);app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('force-device-scale-factor','1.5');app.commandLine.appendSwitch('disable-gpu')
const pause=ms=>new Promise(r=>setTimeout(r,ms)),report=[]
app.whenReady().then(async()=>{
 let win
 try{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,cb)=>cb({cancel:true}))
  win=new BrowserWindow({show:false,width:1100,height:750,useContentSize:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}})
  const wc=win.webContents,errors=[];wc.on('console-message',(d)=>{if(d.level==='error')errors.push(d.message)})
  await win.loadFile(path.join(dir,'snapshot-lab.html'));wc.debugger.attach('1.3')
  const js=s=>wc.executeJavaScript(s); const q=s=>'document.querySelector('+JSON.stringify(s)+')'
  const ready=async(f)=>{const end=Date.now()+7500;while(Date.now()<end){if(await js("Boolean("+f+")"))return;await pause(25)}throw Error('Timed out: '+f)}
  const click=async(s)=>{await ready(q(s)+' && !'+q(s)+'.disabled');await js(q(s)+'.click()');await pause(30)}
  const key=async(k,mods=0)=>{const code=({Enter:13,Escape:27,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Delete:46,'z':90,']':221})[k]||0
    for(const type of ['keyDown','keyUp'])await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:k,windowsVirtualKeyCode:code,modifiers:mods});await pause(25)}
  const pos=async(s)=>js('(()=>{const r='+q(s)+'.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()')
  const canvas='[data-snapshot-canvas]';let rect
  const point=(x,y)=>({x:rect.x+rect.w*x,y:rect.y+rect.h*y})
  const span=async(a,b)=>{
    const cdp=(type,pt,held)=>wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,...pt,button:held?'left':'none',buttons:held?1:0,clickCount:1})
    await cdp('mouseMoved',point(...a),false);await cdp('mousePressed',point(...a),true);await cdp('mouseMoved',point(...b),true)
    await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...point(...b),button:'left',buttons:0,clickCount:1});await pause(35)
  }
  const edit=async(kind)=>{await click('[data-capture-kind="'+kind+'"]');await click('[data-capture-source][data-kind="'+kind+'"]');await ready(q(canvas));rect=await pos(canvas)}
  const reopen=async()=>{await js('snapshotFixture.open()');await ready(q('[data-capture-source]'))}
  const screen=async(name)=>{await pause(1250);fs.writeFileSync(path.join(dir,name+'.png'),(await wc.capturePage()).toPNG())}
  const layout=async(label)=>{const v=await js(`(()=>{const e=document.querySelector('dialog'),c=document.querySelector('canvas'),f=document.querySelector('[data-snapshot-attach]'),r=c.getBoundingClientRect(),b=e.getBoundingClientRect(),btn=f.getBoundingClientRect();return {vw:innerWidth,vh:innerHeight,dpr:devicePixelRatio,width:r.width,height:r.height,overflow:e.scrollWidth-e.clientWidth,inside:btn.bottom<=b.bottom&&btn.right<=b.right,ratio:r.width/r.height}})()`)
    assert.equal(v.dpr,1.5);assert(v.width>=150&&v.height>80&&Math.abs(v.ratio-320/180)<.03);assert(v.overflow<=1&&v.inside);report.push({layout:label,...v})}
  await ready(q('[data-capture-source]'));assert.equal(await js('snapshotFixture.takes'),0);await screen('01-source-list')
  await edit('window');await layout('wide')
  assert.equal(await js('snapshotFixture.raw.every(x=>x===0)'),true)
  await span([.12,.24],[.49,.80]);await click('[data-snapshot-tool="arrow"]');await click('[aria-label="蓝色"]')
  await span([.55,.33],[.82,.68]);await click('[aria-label="撤销标注"]');await click('[aria-label="重做标注"]')
  await click('[data-snapshot-tool="pen"]');await click('[aria-label="深绿"]');await js(q(canvas)+'.focus()')
  await key('Enter');await key('ArrowRight',8);await key('ArrowDown',8);await key('Enter')
  await click('[data-snapshot-tool="select"]');await js(q(canvas)+'.focus()');await key(']');await key('ArrowRight',8);await screen('02-annotated')
  await click('[aria-label="删除标注"]');await click('[aria-label="撤销标注"]')
  assert.equal(await js('snapshotFixture.files.length'),0)
  await js('snapshotFixture.fail=true');await click('[data-snapshot-attach]');await ready(q('[role="alert"]'));assert.equal(await js('snapshotFixture.files.length'),0)
  await click('[data-snapshot-attach]');await ready('snapshotFixture.files.length===1');await ready('!'+q('dialog'))
  const f=await js('snapshotFixture.files[0]');assert.equal(f.name,'截图.png');assert.equal(f.type,'image/png');assert.equal(f.w,320);assert.equal(f.h,180);assert(f.colors.every(x=>x>4),'missing ink: '+JSON.stringify(f));report.push({export:f})
  win.setContentSize(417,600);await reopen();await edit('browser');await layout('narrow');await screen('03-narrow');await key('Escape');await ready('!'+q('dialog'));assert.equal(await js('snapshotFixture.files.length'),1)
  await reopen();await js('snapshotFixture.pause=true');await click('[data-capture-kind="region"]');await click('[data-capture-source][data-kind="region"]')
  await ready('!!snapshotFixture.pending');await js('snapshotFixture.swap()');await ready('!'+q('dialog'));await js('snapshotFixture.pending()')
  await ready('snapshotFixture.raw.every(x=>x===0)');assert.equal(await js('snapshotFixture.files.length'),1);assert((await js('snapshotFixture.cancelled')).some(([s])=>s==='a'));report.push({noSilentAttach:true,scopeRelease:true,importRetry:true})
  assert.deepEqual(errors,[]);console.log(JSON.stringify(report,null,2));fs.writeFileSync(path.join(dir,'snapshot-results.json'),JSON.stringify(report,null,2));win.destroy();app.exit(0)
 }catch(e){console.error(e);if(win)win.destroy();app.exit(1)}
})
