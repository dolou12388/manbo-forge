// Actual Electron utility acceptance, using a copy of the production-shaped
// worker in a fresh D: TEMP profile (does not resolve repo native dependencies).
const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const fixture=process.argv[2]
if(!fixture||path.dirname(path.resolve(fixture)).toLowerCase()!==path.resolve(os.tmpdir()).toLowerCase()||!path.basename(fixture).startsWith('manbo-doc-fixture-'))throw Error('isolated fixture required')
app.setPath('userData',fixture);app.disableHardwareAcceleration()
app.whenReady().then(async()=>{
  const {inspectDocumentIsolated}=await import('./document-client.mjs'),{records,zipFixture,pdfFixture,pdfChineseFixture}=await import('./document-fixtures.mjs')
  const workerPath=path.join(fixture,'document-worker.cjs'),src=path.resolve(__dirname,'../../build/document-worker.cjs')
  await fs.copyFile(src,workerPath)
  const x=await inspectDocumentIsolated({name:'real.pdf',bytes:pdfFixture()},{workerPath});assert.equal(x.sections.length,2);assert.match(x.sections[0].text,/PDF page one 8174/);assert.equal(x.sections[1].text,'');assert.ok(x.warnings.some(w=>w.includes('未执行 OCR')))
  const chinese=await inspectDocumentIsolated({name:'cjk.pdf',bytes:pdfChineseFixture()},{workerPath});assert.match(chinese.sections[0].text,/中文测试/)
  console.log('real utility: embedded CMap Chinese extraction')
  for(const [kind,make] of Object.entries(records)){
    const d=await inspectDocumentIsolated({name:'sample.'+kind,bytes:zipFixture(make())},{workerPath});assert.equal(d.kind,kind);assert.ok(d.sections[0].text.length>3)
    console.log('real utility: '+kind+', sections: '+d.sections.length)
  }
  await assert.rejects(inspectDocumentIsolated({name:'bad.docx',bytes:zipFixture([...records.docx(),['word/vbaProject.bin','fail']])},{workerPath}),/宏/)
  const stopped=new AbortController();const active=inspectDocumentIsolated({name:'cancel.txt',bytes:Buffer.from('safe text')},{workerPath,signal:stopped.signal})
  stopped.abort();await assert.rejects(active,/取消/)
  console.log('real utility: PDF mixed page, macro rejection, cancellation')
  console.log('P68 DOCUMENT CODEC PASS');app.exit(0)
}).catch(e=>{console.error(e.message);app.exit(1)})
