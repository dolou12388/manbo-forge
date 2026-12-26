// P74.1 isolated feasibility probe, not the product's P74.2 Electron E2E.
const {app,BrowserWindow}=require('electron'),{spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url')
assert.match(process.env.TEMP,/^D:[\\/]/i)
const dir=fs.mkdtempSync(path.join(process.env.TEMP,'p74-electron-proof-'))
app.setPath('userData',dir)
app.commandLine.appendSwitch('disable-background-networking')
app.whenReady().then(async()=>{
 let child,timer
 try{
 const win=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 const page=path.join(dir,'probe.html');fs.writeFileSync(page,'<!doctype html><title>Offline SDK probe</title><main aria-live="polite"></main>')
 await win.loadURL(pathToFileURL(page).href)
 const js=s=>win.webContents.executeJavaScript(s), update=async s=>js('document.querySelector("main").textContent='+JSON.stringify(s))
 await update('Verifying scoped delayed native session')
 const bun=process.env.P74_FIXTURE_BUN
 assert.ok(path.isAbsolute(bun)&&fs.statSync(bun).isFile())
 child=spawn(bun,[path.join(__dirname,'verify-p74-sdk-proof.mjs')],{cwd:path.dirname(__dirname),windowsHide:true,stdio:['ignore','pipe','pipe']})
 let out='',err='';child.stdout.on('data',v=>out+=v);child.stderr.on('data',v=>err+=v)
 timer=setTimeout(()=>{if(child.exitCode===null)child.kill()},65000)
 const code=await new Promise((r,j)=>{child.once('exit',r);child.once('error',j)})
 assert.equal(code,0,err.slice(-600));const loc=/P74\.1 NATIVE PROOF PASS (D:\\[^\r\n]*?\\p74-native-proof-[a-zA-Z0-9]+) /.exec(out)?.[1];assert.ok(loc,out.slice(-700));const data=JSON.parse(fs.readFileSync(path.join(loc,'proof.json'),'utf8'))
 assert.equal(data.started,1);assert.equal(data.summaryCalls,1);assert.equal(data.traces.at(-1).userCount,3)
 await update('ONE_RESULT_ONE_SUMMARY');assert.equal(await js('document.querySelector("main").textContent'),'ONE_RESULT_ONE_SUMMARY')
 fs.writeFileSync(path.join(dir,'acceptance.json'),JSON.stringify({probe:'standalone Electron renderer + child native SDK feasibility only',nativeEvidence:loc,electron:process.versions.electron,checks:data.traces},null,2))
 console.log('P74.1 ELECTRON NATIVE PROOF PASS '+dir);clearTimeout(timer);app.exit(0)
 }catch(e){console.error(e.stack);clearTimeout(timer);if(child&&child.exitCode===null)child.kill();app.exit(1)}
}).catch(e=>{console.error(e.stack);app.exit(1)})
