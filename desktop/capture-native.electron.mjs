// Optional Windows acceptance, on a private desktop created by the fixture runner.
// This binary never selects a monitor; it can only read a window it created.
import {app,BrowserWindow,desktopCapturer,session,screen,nativeImage} from 'electron'
import {createCapturePlatform} from './capture-platform.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const dir=process.env.FORGE_CAPTURE_FIXTURE_DIR
if(!dir||!fs.existsSync(dir))throw Error('Isolated fixture directory required')
app.setPath('userData',dir)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-crash-reporter')
const save=x=>fs.writeFileSync(dir+'/native-result.json',JSON.stringify(x,null,2))
const delay=ms=>new Promise(r=>setTimeout(r,ms)),marks=[]
const limit=setTimeout(()=>{save({ok:false,marks,reason:'timeout'});app.exit(1)},35000)
;(async()=>{try{
 await app.whenReady()
 const factory=process.env.FORGE_CAPTURE_FIXTURE_BUNDLE?(await import(pathToFileURL(process.env.FORGE_CAPTURE_FIXTURE_BUNDLE).href)).createCapturePlatform:createCapturePlatform
 // The out-of-process runner verifies the actual Electron HWND desktop (not
 // merely an environment variable) before releasing this gate. No SwitchDesktop.
 const title='Forge owned fixture '+process.pid
 const own=new BrowserWindow({show:false,width:420,height:300,useContentSize:true,title,webPreferences:{sandbox:true,backgroundThrottling:false}})
 await own.loadURL('data:text/html,'+encodeURIComponent('<title>'+title+'</title><style>*{margin:0}html,body{height:100%;background:#2094df}</style><body></body>'))
 const handle=own.getNativeWindowHandle()
 const uint=handle.length===8?handle.readBigUInt64LE().toString():String(handle.readUInt32LE())
 fs.writeFileSync(dir+'/owned-window.json',JSON.stringify({pid:process.pid,hwnd:uint}))
 for(let i=0;i<130&&!fs.existsSync(dir+'/private-desktop.json');i++)await delay(100)
 const guard=JSON.parse(fs.readFileSync(dir+'/private-desktop.json','utf8'))
 assert.equal(guard.pid,process.pid);assert.match(guard.desktop,/^ForgeCaptureTest[a-f0-9]{16}$/)
 own.removeMenu();own.show();await delay(700)
 const metaOnly=factory({BrowserWindow,parent:()=>own,session,screen,desktopCapturer:{getSources:o=>{
   assert.deepEqual(o.thumbnailSize,{width:0,height:0});return desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false})
 }}})
 const {sources:monitors}=await metaOnly.list({signal:new AbortController().signal})
 if(!monitors.some(x=>x.kind==='region'))throw Error('No Windows display ID matched region mapping; no screen pixels requested')
 const scale=screen.getDisplayMatching(own.getBounds()).scaleFactor
 marks.push('OS monitor metadata mapping available; Windows native display scale '+scale+'; no monitor frames')
 const hwnd=own.getMediaSourceId().split(':')[1]
 class TestCaptureWindow extends BrowserWindow { static getAllWindows(){return BrowserWindow.getAllWindows().filter(w=>w!==own)} }
 const platform=factory({BrowserWindow:TestCaptureWindow,parent:()=>own,screen:{getAllDisplays:()=>[]},session,desktopCapturer:{getSources:async opt=>{
   assert.equal(opt.thumbnailSize.width,0);assert.equal(opt.thumbnailSize.height,0)
   const a=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false})
   return a.filter(o=>o.id.split(':')[0]==='window'&&o.id.split(':')[1]===hwnd&&o.name===title)
 }}})
 const ac=new AbortController(),{sources:items}=await platform.list({signal:ac.signal})
 if(items.length!==1)throw Error('Off-input desktop Windows enumerator did not expose the owned synthetic window')
 marks.push('Zero-thumbnail HWND and private title matched');save({ok:false,marks})
 const pic=await platform.take(items[0],{signal:ac.signal}),img=nativeImage.createFromBuffer(Buffer.from(pic.bytes)),buf=img.toBitmap()
 const c=4*(Math.floor(pic.width/2)+Math.floor(pic.height/2)*pic.width)
 assert.ok(pic.width>=200&&pic.height>=190&&buf[c]>160&&buf[c+1]>100&&buf[c+2]<65)
 marks.push('Owned native HWND, real Windows media source -> '+pic.width+'x'+pic.height+', synthetic blue center verified')
 save({ok:true,marks});clearTimeout(limit);app.exit(0)
}catch(e){save({ok:false,marks,reason:String(e?.message||e)});clearTimeout(limit);app.exit(1)}})()
