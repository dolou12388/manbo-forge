// Instrument only a disposable development copy: hold an actual native export's return to the host.
// Does not alter product checkout / production workers, open sockets, or read account files.
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const stage=path.resolve(process.argv[2]||'')
assert.match(stage,/^D:\\Manbo-Test-Archive\\p74-temp\\p74-build-[a-f0-9]{32}$/i)
assert.equal(fs.realpathSync.native(stage).toLowerCase(),stage.toLowerCase())
const wp=path.join(stage,'desktop','worker.ts'),hooks=path.join(stage,'p74-export-hooks')
fs.mkdirSync(hooks,{recursive:true})
const source=fs.readFileSync(wp,'utf8')
const anchor='snapshot=await h.experimental.session.export({sessionID:nativeID})\n    finalUsage=await readUsage()'
const s=source.replaceAll('\r\n','\n');assert.equal(s.split(anchor).length,2,'ambiguous export injection')
const receipt=JSON.stringify(hooks+'/'),gate=`if(input.model==='fixture-p74-background'&&input.text==='P74_EXPORT_A'){
      const prefix=${receipt}+input.runId
      await Bun.write(prefix+'.opening','1')
      const transfer=h.experimental.session.export({sessionID:nativeID})
      const native=await transfer
      await Bun.write(prefix+'.exported',native.info.id)
      const until=Date.now()+25000
      while(!await Bun.file(prefix+'.release').exists()&&Date.now()<until)await Bun.sleep(30)
      if(!await Bun.file(prefix+'.release').exists())throw Error('P74 controlled fixture export deadline')
      snapshot=native
    }else `+anchor
// Inject one duplicate IPC frame in the disposable delivery fixture.
const toolFrame="emit({type:'tool',runId:a.input.runId,id,name,args})"
assert.equal(s.split(toolFrame).length,2)
fs.writeFileSync(wp,s.replace(anchor,gate).replace(toolFrame,toolFrame+";if(a.input.text==='P743_DELIVERY_FRESH')"+toolFrame))

// Intercept only the final native OS shell/clipboard adapter in the disposable
// stage. All gestures, main IPC checks, receipts, SDK and actual file IO stay real.
const mp=path.join(stage,'desktop','main.mjs'),main=fs.readFileSync(mp,'utf8').replaceAll('\r\n','\n')
const routes="open:file=>shell.openPath(file),copy:file=>clipboard.writeText(file),reveal:file=>shell.showItemInFolder(file),\n      openWith:file=>{const b=win.getNativeWindowHandle(),hwnd=b.length>=8?b.readBigUInt64LE(0):BigInt(b.readUInt32LE(0));return windowsOpenWith(file,String(hwnd))}"
assert.equal(main.split(routes).length,2,'ambiguous native delivery-test routes')
const fullSuffix=JSON.stringify('-workspace-B'+path.sep+'外部 验收.md'),deliverySuffix=JSON.stringify('-workspace'+path.sep+'离线验收报告（详细版）.docx')
const spy=(op,ret)=>"file=>{const phase=process.env.MANBO_V6_TEST_PHASE,full=phase==='p74-e2e-shell-full'&&file===store+"+fullSuffix+",delivery=['p74-e2e-shell-delivery','p74-e2e-shell-delivery-reopen'].includes(phase)&&file===store+"+deliverySuffix+";if(!full&&!delivery)throw Error('outside delivery fixture');fs.appendFileSync(path.join(store+'-evidence','delivery-actions.jsonl'),JSON.stringify(["+JSON.stringify(op)+",file])+"+JSON.stringify(String.fromCharCode(10))+");return "+ret+"}"
fs.writeFileSync(mp,main.replace(routes,['open:'+spy('open',"''"),'openWith:'+spy('openWith','{cancelled:true}'),'copy:'+spy('copy','undefined'),'reveal:'+spy('reveal','undefined')].join(',')))

// A single known synthetic file deliberately holds only the isolated parser
// in this disposable test stage. The host records its actual PID so the real
// renderer Stop can be asserted at the process boundary. No production hook.
const dw=path.join(stage,'desktop','attachments','document-worker.mjs'),dc=path.join(stage,'desktop','attachments','document-client.mjs')
const dws=fs.readFileSync(dw,'utf8'),dcs=fs.readFileSync(dc,'utf8')
const parseAnchor='const value=await inspectDocument(input)',pidAnchor="child.once('message',m=>{"
assert.equal(dws.split(parseAnchor).length,2);assert.equal(dcs.split(pidAnchor).length,2)
fs.writeFileSync(dw,dws.replace(parseAnchor,"if(input.name==='P743-CANCEL-TEST.docx')await new Promise(r=>setTimeout(r,15000))\n    "+parseAnchor))
fs.writeFileSync(dc,dcs.replace(pidAnchor,"if(name==='P743-CANCEL-TEST.docx')child.once('spawn',()=>{globalThis.__p743DocParsingPid=child.pid})\n        "+pidAnchor))