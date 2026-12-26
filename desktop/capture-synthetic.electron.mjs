// Offline release gate. Uses only an app-owned synthetic WebContents as the
// video source. Does not enumerate the user's windows, desktop or input devices.
import {app,BrowserWindow,nativeImage,session} from 'electron'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import {createCaptureBroker} from './capture-broker.mjs'
import {createCapturePlatform} from './capture-platform.mjs'
const dir=process.env.FORGE_CAPTURE_FIXTURE_DIR
if(!dir||!fs.existsSync(dir))throw Error('Set FORGE_CAPTURE_FIXTURE_DIR to an isolated test directory')
app.setPath('userData',dir)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-crash-reporter')
if(['1','1.5'].includes(process.env.FORGE_CAPTURE_FIXTURE_SCALE))app.commandLine.appendSwitch('force-device-scale-factor',process.env.FORGE_CAPTURE_FIXTURE_SCALE)
const output=dir+'/result.json',checks=[],report={checks,ok:false}
const watchdog=setTimeout(()=>{fs.writeFileSync(output,JSON.stringify({...report,reason:'timeout'}));app.exit(1)},45000)
const mark=s=>{checks.push(s);fs.writeFileSync(output,JSON.stringify(report))}
;(async()=>{try{
 await app.whenReady()
 const factory=process.env.FORGE_CAPTURE_FIXTURE_BUNDLE?(await import(pathToFileURL(process.env.FORGE_CAPTURE_FIXTURE_BUNDLE).href)).createCapturePlatform:createCapturePlatform
 const sw=new BrowserWindow({show:false,width:256,height:144,useContentSize:true,webPreferences:{sandbox:true,backgroundThrottling:false,offscreen:!process.env.FORGE_CAPTURE_FIXTURE_SCALE}})
 const cs='<!doctype html><style>*{margin:0}html,body{height:100%;background:linear-gradient(90deg,#de299b 0% 25%,#2094df 25% 75%,#de299b 75% 100%)}</style><body></body>'
 await sw.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(cs))
 await sw.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
 report.deviceScaleFactor=await sw.webContents.executeJavaScript('devicePixelRatio')
 const key=sw.getMediaSourceId(),synt={id:key,name:'Test-only blue window',thumbnail:nativeImage.createEmpty(),display_id:''}
 const checkBlue=(img,desc)=>{
   assert.equal(img.mime,'image/png');assert.ok(img.bytes instanceof Uint8Array)
   const n=nativeImage.createFromBuffer(Buffer.from(img.bytes))
   const b=n.toBitmap();const c=Math.floor(img.width/2)+Math.floor(img.height/2)*img.width
   assert.ok(b[c*4]>165&&b[c*4+1]>110&&b[c*4+2]<65,desc+' color')
   assert.ok(img.width>=60&&img.height>=60);mark(desc+' '+img.width+'x'+img.height)
 }
 const h={parent:()=>sw,context:sid=>sid==='fixture'?'test-only':null,browser:()=>({id:'owned-blue',capture:()=>sw.webContents.capturePage()})}
 const broker=createCaptureBroker({...h,platform:{list:async()=>[],take:()=>{throw Error('not used')}}})
 const x=await broker.perform('list','fixture')
 checkBlue(await broker.perform('take','fixture',{ticket:x.ticket,id:x.sources[0].id}),'browser.capturePage')
 // Substitute only the grant's media source with our owned frame. Keep the real
 // private session, security checks, allow/deny callback, getDisplayMedia, frame
 // projection, encoding and broker validation. Never request a native screen.
 let grants=0,lists=0,grantSource=synt
 const ses={fromPartition:(name,opts)=>{
   const s=session.fromPartition(name,opts)
   const install=s.setDisplayMediaRequestHandler.bind(s)
   s.setDisplayMediaRequestHandler=fn=>install((req,cb)=>fn(req,selected=>{report.req={video:req.videoRequested,gesture:req.userGesture,audio:req.audioRequested,selected:!!selected?.video};
      if(selected?.video===grantSource){grants++;cb({video:sw.webContents.mainFrame})}
      else cb({})
   }))
   return s
 }}
 const capt={getSources:async opts=>{assert.deepEqual(opts.thumbnailSize,{width:0,height:0});assert.equal(opts.fetchWindowIcons,false);lists++;return [synt]}}
 class FixtureCaptureWindow extends BrowserWindow { static getAllWindows(){return BrowserWindow.getAllWindows().filter(w=>w!==sw)} }
 const p=factory({BrowserWindow:FixtureCaptureWindow,parent:()=>sw,screen:{getAllDisplays:()=>[]},session:ses,desktopCapturer:capt})
 const ac=new AbortController(),{sources:[s]}=await p.list({signal:ac.signal})
 assert.equal(grants,0);assert.equal(s.id,synt.id);mark('no frames during metadata picker')
 const whole=await p.take(s,{signal:ac.signal});checkBlue(whole,'isolated media stream')
 assert.equal(grants,1);assert.equal(lists,2);mark('one-shot selected-source grant')
 // A real sandboxed selector and actual pointer events; this regression's own
 // overlay remains hidden and the grant is pinned to the synthetic WebFrame.
 // It cannot enumerate or record a physical monitor.
 const redges=await sw.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})')
 const geom={x:0,y:0,...redges}
 const ds={id:441,bounds:geom,scaleFactor:1,rotation:0}
 const sc={id:'screen:951:0',name:'test-only',display_id:'',thumbnail:nativeImage.createEmpty()}
 grantSource=sc
 let pickMode='draw',picks=0
 class HiddenSelector extends FixtureCaptureWindow{
  constructor(opts){super(opts);if(!opts.transparent)return
   this.show=()=>{};this.focus=()=>{}
   this.webContents.on('did-finish-load',()=>{
    const run=async()=>{
     const wc=this.webContents;if(wc.isDestroyed())return
     const r=await wc.executeJavaScript("({ready:document.body.className==='pick',w:innerWidth,h:innerHeight})")
     if(!r.ready){setTimeout(()=>void run().catch(()=>{}),25);return}
     picks++
     if(pickMode==='cancel'){wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});return}
     const x=Math.ceil(r.w*.35),end=Math.floor(r.w*.65),top=Math.ceil(r.h*.25),btm=Math.floor(r.h*.75)
     wc.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x,y:top});wc.sendInputEvent({type:'mouseMove',x:end,y:btm,modifiers:['leftButtonDown']});wc.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:end,y:btm})
    }
    void run().catch(()=>{})
   })
  }
 }
 const rp=factory({BrowserWindow:HiddenSelector,parent:()=>sw,screen:{getAllDisplays:()=>[ds]},session:ses,desktopCapturer:{getSources:async opts=>{assert.deepEqual(opts.thumbnailSize,{width:0,height:0});return [sc]}}})
 const {sources:[region]}=await rp.list({signal:ac.signal})
 const crop=await rp.take(region,{signal:ac.signal});checkBlue(crop,'region pointer selection')
 const bitmap=nativeImage.createFromBuffer(Buffer.from(crop.bytes)).toBitmap()
 for(let i=0;i<bitmap.length;i+=4)assert.ok(bitmap[i]>165&&bitmap[i+1]>110&&bitmap[i+2]<65,'no magenta fringe')
 assert.ok(crop.width<whole.width*.4&&crop.width>whole.width*.23);assert.equal(picks,1);assert.equal(grants,2);mark('no pixels outside selection')
 pickMode='cancel'
 const cancelled=await rp.take(region,{signal:ac.signal});assert.deepEqual(cancelled,{cancelled:true});assert.equal(grants,2);mark('Esc opens no media stream')
 report.ok=true
}catch(e){report.reason=String(e?.message||e);report.trace=String(e?.stack||'').split('\n').slice(0,4)}
finally{clearTimeout(watchdog);fs.writeFileSync(output,JSON.stringify(report,null,2));app.exit(report.ok?0:1)}

})()
