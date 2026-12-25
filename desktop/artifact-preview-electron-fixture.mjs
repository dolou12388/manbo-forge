// Standalone native smoke. Bundle with Bun --target=node --format=cjs
// --external=electron into an isolated temporary folder on D:, alongside
// document-worker.cjs and a local package.json (main=fixture.cjs); run Electron
// on that folder. No installed application or user account is involved.
import {app,nativeImage} from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {buildArtifactPreview} from './artifact-preview.mjs'
import {pdfFixture,pdfChineseFixture,records,zipFixture} from './attachments/document-fixtures.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const home=fs.mkdtempSync(path.join(os.tmpdir(),'forge-artifact-pixels-'))
app.setPath('userData',home);app.setPath('sessionData',home);app.setPath('logs',home)
app.setName('Forge artifact read-only fixture')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND')
// A real desktop keeps its main window; this fixture uses only short-lived
// hidden decoders. Keep the event loop alive between their one-shot jobs.
app.on('window-all-closed',()=>{})
app.on('render-process-gone',(_e,_wc,detail)=>console.error('Fixture renderer exited:',detail.reason,detail.exitCode))
const read=(name,bytes,page=1)=>buildArtifactPreview({name,bytes,page,workerPath:path.join(app.getAppPath(),'document-worker.cjs')})
app.whenReady().then(async()=>{
  try{
    const p1=await read('sample.pdf',pdfFixture())
    assert.equal(p1.pageCount,2);assert.match(p1.text,/PDF page one 8174/);assert.match(p1.dataUrl,/^data:image\/png;base64,/)
    const bitmap=nativeImage.createFromDataURL(p1.dataUrl).toBitmap()
    let ink=0;for(let p=0;p<bitmap.length;p+=4)if(bitmap[p]<220)ink++
    assert.ok(ink>200,'expected actual text glyph pixels')
    const p2=await read('sample.pdf',pdfFixture(),2)
    assert.equal(p2.text,'');assert.notEqual(p1.dataUrl,p2.dataUrl)
    const img=nativeImage.createFromDataURL(p2.dataUrl),rgb=img.toBitmap(),off=(350*p2.width+100)*4
    assert.ok(rgb[off]<70&&rgb[off+1]>100&&rgb[off+1]<155&&rgb[off+2]>240,'expected raster-only page with orange square')
    await assert.rejects(()=>read('sample.pdf',pdfFixture(),3))
    const cjk=await read('cjk.pdf',pdfChineseFixture());assert.match(cjk.text,/中文测试/)
    const photo=await read('image.png',syntheticPair()[0]);assert.equal(photo.kind,'image');assert.equal(photo.width,72);assert.equal(photo.height,42)
    for(const ext of ['docx','xlsx','pptx']){
      const out=await read('sample.'+ext,zipFixture(records[ext]()));assert.equal(out.kind,'document');assert.ok(out.sections[0].text)
    }
    console.log('P72 STATIC PREVIEW NATIVE OK: PDF vector ink, scan color, pagination, CJK CMap text; image normalization; isolated DOCX/XLSX/PPTX')
    app.exit(0)
  }catch(e){console.error(e);app.exit(1)}
})
