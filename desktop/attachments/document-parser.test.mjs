import {test,expect} from 'bun:test'
import {inspectDocument,documentKind,documentLimits as L,validateDocumentOutput} from './document-parser.mjs'
import {pdfFixture,zipFixture,records} from './document-fixtures.mjs'
const inspect=(name,bytes)=>inspectDocument({name,bytes:typeof bytes==='string'?Buffer.from(bytes):bytes})
test('strict text, common encodings, code/formulas are literal and bounded',async()=>{
  const x=await inspect('code.ts','const a=1;\nfetch("https://example.invalid/")\n中文')
  expect(x.kind).toBe('text');expect(x.sections[0].text).toContain('fetch(')
  const u=await inspect('data.csv',Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from('测试,=1+2','utf16le')]));expect(u.sections[0].text).toBe('测试,=1+2')
  const big=await inspect('readme.md','😀中 a\n'.repeat(90000));expect(big.truncated).toBe(true);expect(big.sections.reduce((n,s)=>n+s.text.length,0)).toBeLessThanOrEqual(L.chars)
  for(const name of ['../bad.txt','x\\y.txt','C:bad.txt','https://x.txt','bad.docm','bad.xlsm','bad.png','bad.','bad.exe','file.txt\u202eexe'])expect(()=>documentKind(name)).toThrow()
  await expect(inspect('x.txt',Buffer.from([0x00,0x02,0x03]))).rejects.toThrow('二进制')
  await expect(inspect('x.txt',Buffer.from([0xff,0x01]))).rejects.toThrow('UTF-8')
})
test('real ZIP/OOXML relationships, word tables, workbook and slide order, cached formulas only',async()=>{
  for(const [kind,make] of Object.entries(records)){
    const entries=make();if(kind==='pptx')entries.push(['ppt/printerSettings/printerSettings1.bin',Buffer.from([0x00,0x01])])
    const x=await inspect('sample.'+kind,zipFixture(entries,{descriptor:true}));expect(x.kind).toBe(kind)
    if(kind==='docx'){expect(x.sections[0].text).toContain('DOCX 42 & 中文');expect(x.sections[0].text).toContain('Table cell')}
    else if(kind==='xlsx'){expect(x.sections[0].label).toContain('Budget');expect(x.sections[0].text).toContain('Shared 中文');expect(x.sections[0].text).toContain('SUM(2,3)');expect(x.sections[0].text).toContain('缓存值: 5');expect(x.sections[1].text).toContain('Second Sheet')}
    else{expect(x.sections[0].text).toContain('Slide A 中文');expect(x.sections[1].text).toContain('Line B')}
    expect(validateDocumentOutput(x)).toEqual(x)
  }
})
test('macro/DTD/XML namespace, bad CRC/traversal/alias/format, bomb and external resource fail closed',async()=>{
  const original=records.docx()
  for(const entries of [
    [['../out.xml','x'],...original],[['word/vbaProject.bin','x'],...original],[['word/activeX/a.xml','x'],...original],
    [...original,['WORD/DOCUMENT.XML','x']],
    original.map(([n,s])=>[n,n==='word/document.xml'?'<!DOCTYPE doc [<!ENTITY x SYSTEM "file:///private">]>'+s:s]),
    original.map(([n,s])=>[n,n==='word/document.xml'?s.replace('DOCX 42 &amp; 中文','&unknown;'):s]),
    original.map(([n,s])=>[n,n==='[Content_Types].xml'?s.replace('wordprocessingml.document','wordprocessingml.document.macroEnabled'):s]),
    [...original,['word/_rels/document.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="x" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.invalid/image" TargetMode="External"/></Relationships>']],
    [...original,['word/unused.xml','x'.repeat(9*1024*1024)]],
    [...original,['word/big.dat',Buffer.alloc(10*1024*1024)]]
  ])await expect(inspect('file.docx',zipFixture(entries))).rejects.toThrow()
  const bad=zipFixture(original,{deflate:false});bad[80]^=1;await expect(inspect('file.docx',bad)).rejects.toThrow()
  await expect(inspect('file.xlsx',zipFixture(original))).rejects.toThrow()
  await expect(inspect('fake.pdf','%PDF-1.4\ninvalid')).rejects.toThrow()
})
test('real PDF parsing, page boundaries and raster-only page explicit not OCR',async()=>{
 const x=await inspect('fixture.pdf',pdfFixture())
 expect(x.sections.map(s=>s.label)).toEqual(['第 1 页','第 2 页'])
 expect(x.sections[0].text).toContain('PDF page one 8174');expect(x.sections[1].text).toBe('')
 expect(x.warnings.some(w=>w.includes('第 2 页')&&w.includes('未执行 OCR'))).toBe(true)
},30000)

test('DOCX splits body only at recognized heading or outline paragraphs',async()=>{
  const extra=['<w:pStyle w:val="Heading2"/>','<w:outlineLvl w:val="0"/>','<w:pStyle w:val="Normal"/>'].map((style,i)=>
    '<w:p><w:pPr>'+style+'</w:pPr><w:r><w:t>Paragraph '+i+'</w:t></w:r></w:p>').join('')
  const fixture=records.docx().map(([k,v])=>[k,v.replace('</w:body>',extra+'</w:body>')])
  const result=await inspect('sample.docx',zipFixture(fixture))
  expect(result.sections.map(s=>s.label)).toEqual(['正文','Paragraph 0','Paragraph 1'])
  expect(result.sections[2].text).toBe('Paragraph 1\nParagraph 2')
  expect(result.sections[0].text).toContain('Table cell')
})
