import {test,expect} from 'bun:test'
import {buildArtifactPreview,artifactPreviewLimits} from './artifact-preview.mjs'
import {inspectDocument} from './attachments/document-parser.mjs'
import {pdfFixture,zipFixture,records} from './attachments/document-fixtures.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const b=s=>Buffer.from(s)
const view=(name,bytes,args={},services)=>buildArtifactPreview({name,bytes,...args},services)

test('safe labels, extension allowlist, bytes, page and shared-memory gates',async()=>{
  for(const name of ['a/ok.md','file:///test.txt','../ok.md','a.b\u202ed.txt','evil.svg','bad.docm','bad.xls','bad.doc','noext','x.exe','x.','ok.txt '])await expect(view(name,b('source'))).rejects.toThrow()
  for(const bytes of [null,{},'https://example.org/',new Uint8Array(new SharedArrayBuffer(1)),new Uint8Array(artifactPreviewLimits.bytes+1)])await expect(view('a.md',bytes)).rejects.toThrow()
  for(const page of [0,1.5,10001,'1',{},2])await expect(view('a.md',b('x'),{page})).rejects.toThrow()
  await expect(view('a.js',b('x'),{signal:AbortSignal.abort()})).rejects.toThrow()
  expect((await view('empty.txt',b(''))).text).toBe('')
})
test('literal code, Unicode text and bounded preview, not a binary or path loader',async()=>{
  const code='fetch("https://external.invalid")\n<script>window.owned=true</script>'
  expect(await view('source.JS',b(code))).toMatchObject({kind:'code',text:code,format:'js',truncated:false})
  expect((await view('memo.md',Buffer.concat([Buffer.from([255,254]),Buffer.from('中文😀','utf16le')]))).text).toBe('中文😀')
  const bounded=await view('a.txt',b('a'.repeat(131071)+'😀more'));expect(bounded.truncated).toBe(true);expect(bounded.text.length).toBe(131071)
  for(const raw of [b('x\0y'),Buffer.from([255,145]),pdfFixture(),zipFixture(records.docx()),Buffer.alloc(artifactPreviewLimits.textSourceBytes+1,97)])await expect(view('bad.txt',raw)).rejects.toThrow()
})
test('HTML becomes structural content with bounded nested lists, rows, cells, paragraph and inline semantics',async()=>{
  const p=await view('report.html',b('<article><h1>Q &amp; A</h1><ul><li>one <strong>bold</strong><ol><li>two</li></ol></li></ul><table><caption>Ledger</caption><thead><tr><th>Name</th><th>Score</th></tr></thead><tbody><tr><td>Li</td><td>92</td></tr></tbody></table><pre>x\n y</pre></article>'))
  expect(p.kind).toBe('html');expect(p.tree[0].tag).toBe('article')
  const [head,list,table,pre]=p.tree[0].children;expect(head.children[0].text).toBe('Q & A');expect(list.children[0].children[2].tag).toBe('ol')
  expect(table.children[1].children[0].children[1].tag).toBe('th');expect(table.children[2].children[0].children[1].children[0].text).toBe('92');expect(pre.children[0].text).toBe('x\n y')
  expect(p.blocks.find(x=>x.type==='row'&&x.text.includes('Name')).text).toBe('Name | Score')
})
test('HTML has no active content, URL/attribute channel, style or resource; escaped markup stays text',async()=>{
  const p=await view('danger.htm',b('<head><title>secret1</title><style>secret2</style></head><body onload="secret3"><div id="secret4" style="color:red"><a href="https://example.invalid/secret5">read</a><iframe srcdoc="secret6">inside-frame</iframe><img src="file:///secret7"><form><button>secret8</button></form><p aria-hidden="true">secret9</p><svg><text>secret10</text></svg><math><mi>secret11</mi></math><script>secret12</script><p>&lt;img onerror=literal&gt;</p></div></body>'))
  expect(JSON.stringify(p.tree)).not.toMatch(/secret|inside-frame|https?:|file:/)
  expect(JSON.stringify(p.tree)).toContain('read');expect(JSON.stringify(p.tree)).toContain('<img onerror=literal>')
  const walk=nodes=>nodes.forEach(n=>{expect(Object.keys(n).sort()).toEqual(n.tag==='text'?['tag','text']:['children','tag']);if(n.children)walk(n.children)})
  walk(p.tree)
})
test('html nesting and output budgets apply before returning structured content',async()=>{
  await expect(view('bad.html',b('<div>'.repeat(81)+'abc'+'</div>'.repeat(81)))).rejects.toThrow()
  await expect(view('attrs.html',b('<p '+Array.from({length:160},(_,i)=>'a'+i+'=""').join(' ')+'>test</p>'))).rejects.toThrow()
  const p=await view('long.html',b('<p>'+('文'.repeat(70000))+'</p>'));expect(p.truncated).toBe(true);expect(p.tree[0].children[0].text.length).toBe(65536)
  const many=await view('nodes.html',b('<p>x</p>'.repeat(9000)));expect(many.truncated).toBe(true);expect(many.tree.length).toBeLessThanOrEqual(4096)
})
test('PNG/JPEG/WebP format admission + revalidation after isolated codec, no original byte exposure',async()=>{
  const bytes=syntheticPair()[0]
  const normalize=async i=>({full:{mime:'image/png',width:i.width,height:i.height,data:i.clean.toString('base64')}})
  const v=await view('image.PNG',bytes,{}, {normalize})
  expect(v).toMatchObject({kind:'image',width:72,height:42});expect(v.dataUrl).toMatch(/^data:image\/png;base64,/)
  for(const n of ['wrong.jpg','wrong.webp'])await expect(view(n,bytes,{}, {normalize})).rejects.toThrow()
  await expect(view('fake.png',b('<svg/>'),{}, {normalize})).rejects.toThrow()
  for(const full of [{mime:'image/svg+xml',width:1,height:1,data:'AAAA'},{mime:'image/png',width:4,height:4,data:bytes.toString('base64')},{mime:'image/png',width:72,height:42,data:'%%%'}])await expect(view('x.png',bytes,{}, {normalize:async()=>({full})})).rejects.toThrow()
})
test('PDF result uses one validated, inert raster and only the requested page; malformed or swapped responses fail',async()=>{
  const bytes=pdfFixture(),pixels=syntheticPair()[0],row={data:pixels.toString('base64'),width:72,height:42,page:2,pageCount:2,text:'',truncated:false,textUnavailable:false}
  const result=await view('r.pdf',bytes,{page:2},{renderPdf:async p=>{expect(p.page).toBe(2);return {...row,url:'file:///never',actions:['invalid']}}})
  expect(result).toMatchObject({kind:'pdf',page:2,pageCount:2});expect(result.url).toBeUndefined();expect(result.actions).toBeUndefined()
  for(const overrides of [{width:999999},{page:1},{pageCount:1},{pageCount:10001},{text:'a'.repeat(16001)},{data:b('<script>').toString('base64')}])await expect(view('r.pdf',bytes,{page:2},{renderPdf:async()=>({...row,...overrides})})).rejects.toThrow()
  await expect(view('r.pdf',b('%PDF-1.4\njunk'),{}, {renderPdf:async()=>row})).rejects.toThrow()
})
test('actual P68 Office extraction with macro/format checks; names and bytes only reach injected parser',async()=>{
  for(const ext of ['docx','xlsx','pptx']){
    const input=zipFixture(records[ext]()),opts={inspectDocument:async x=>{expect(Object.keys(x).sort()).toEqual(['bytes','name']);return inspectDocument(x)}}
    const got=await view('report.'+ext,input,{},opts);expect(got.kind).toBe('document');expect(got.sections[0].text.length).toBeGreaterThan(4)
    await expect(view('wrong.'+(ext==='xlsx'?'pptx':'xlsx'),input,{},opts)).rejects.toThrow()
  }
  const macro=records.docx().concat([['word/vbaProject.bin','no']]);await expect(view('x.docx',zipFixture(macro),{}, {inspectDocument})).rejects.toThrow()
  await expect(view('x.docx',b('linked to other files'),{}, {inspectDocument})).rejects.toThrow()
})
