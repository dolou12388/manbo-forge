import {test,expect} from 'bun:test'
import {inspectLegacyDoc} from './document-legacy-doc.mjs'
import {readLegacyCfb} from './document-cfb.mjs'
import {cfbFixtureDetailed} from './document-cfb-fixtures.mjs'
import actual from '../verify-workspace-document-fixture.json'

function streams(parts=[{text:'中文 8174\r'}],options={}){
  const w=Buffer.alloc(4096),p=Buffer.alloc(4+12*parts.length)
  w.writeUInt16LE(0xa5ec,0);w.writeUInt16LE(0xc1,2);w.writeUInt16LE(0x1200|(options.flags||0),10)
  w.writeUInt16LE(14,32);w.writeUInt16LE(22,62);w.writeUInt32LE(w.length,64)
  w.writeUInt16LE(0x5d,152)
  let cp=0
  for(let i=0;i<parts.length;i++){
    const part=parts[i],at=1024+i*512,ix=(parts.length+1)*4+i*8
    const b=part.compressed?Buffer.from(part.text,'latin1'):Buffer.from(part.text,'utf16le')
    b.copy(w,at);cp+=part.text.length;p.writeUInt32LE(cp,(i+1)*4)
    p.writeUInt32LE(part.compressed?0x40000000+at*2:at,ix+2)
    if(options.prm!==undefined)p.writeUInt16LE(options.prm,ix+6)
  }
  Buffer.from('DEAD UNUSED EDIT MUST NEVER APPEAR','utf16le').copy(w,3072)
  w.writeUInt32LE(cp,76)
  const h=Buffer.alloc(5);h[0]=2;h.writeUInt32LE(p.length,1)
  const clx=Buffer.concat([options.prc||Buffer.alloc(0),h,p]),extras=[]
  const pair=(i,buf)=>{const at=clx.length+extras.reduce((a,b)=>a+b.length,0);w.writeUInt32LE(at,154+i*8);w.writeUInt32LE(buf.length,158+i*8);extras.push(buf)}
  w.writeUInt32LE(clx.length,158+33*8)
  if(options.assoc)pair(32,options.assoc)
  if(options.hidden){
    const page=w.subarray(3584),table=Buffer.alloc(12)
    table.writeUInt32LE(1024,0);table.writeUInt32LE(1024+parts[0].text.length*2,4);table.writeUInt32LE(7,8);pair(12,table)
    page.writeUInt32LE(1024,0);page.writeUInt32LE(1024+parts[0].text.length*2,4);page[8]=5;page[10]=3;page.writeUInt16LE(0x083c,11);page[13]=1;page[511]=1
  }
  if(options.external)pair(72,Buffer.from([1]))
  return new Map([['WordDocument',w],['1Table',Buffer.concat([clx,...extras])]])
}
const result=m=>inspectLegacyDoc(m).sections.map(x=>x.text).join('\n')
test('real LibreOffice-produced Word binary from synthetic source extracts current Chinese body/table; no external dependency',()=>{
  const m=readLegacyCfb('doc',Buffer.from(actual.doc,'base64')),r=inspectLegacyDoc(m),t=r.sections.map(s=>s.text).join('\n')
  expect(t).toContain('FORGE LEGACY DOC 中文正文')
  expect(t).toContain('Synthetic report 8174, café');expect(t).toContain('合成行\t42')
  expect(t).toContain('END DOC SYNTHETIC');expect(r.truncated).toBe(false)
})
test('MS-DOC active piece chain only, Unicode split across pieces, compressed text and inert cached local field',()=>{
  const m=streams([{text:'当前\ud83c'},{text:'\udf32\r'},{text:'café Page \x13PAGE \\* MERGEFORMAT\x145\x15\r',compressed:true}])
  const t=result(m);expect(t).toContain('当前🌲\ncafé Page 5');expect(t).not.toContain('DEAD UNUSED EDIT');expect(t).not.toContain('MERGEFORMAT')
  const bytes=cfbFixtureDetailed(m).bytes
  // The underlying fixture builder returns a real compound file as well.
  expect(result(readLegacyCfb('doc',bytes))).toBe(t)
})
test('DOC rejects encryption, external names/templates, dynamic fields, explicit hidden revision or embedding properties and malformed piece tables',()=>{
  const fail=(m,pattern)=>expect(()=>inspectLegacyDoc(m)).toThrow(pattern)
  fail(streams(undefined,{flags:0x0100}),/拒绝/);fail(streams(undefined,{external:true}),/拒绝/)
  for(const f of ['HYPERLINK "https://invalid.example/a"','DDE foo','INCLUDETEXT a.doc','EMBED Word.Document','MACROBUTTON abc'])fail(streams([{text:'test \x13'+f+'\x14cache\x15\r'}]),/拒绝/)
  fail(streams(undefined,{hidden:true}),/隐藏/)
  fail(streams(undefined,{prc:Buffer.from([1,3,0,0x0a,0x08,1]),prm:1}),/拒绝/)
  fail(streams(undefined,{prm:(1<<8)|(0x41<<1)}),/隐藏/)
  const assoc=Buffer.concat([Buffer.from([0xff,0xff,18,0,0,0,0,0,3,0]),Buffer.from('UNC','utf16le'),Buffer.alloc(16*2)])
  fail(streams(undefined,{assoc}),/拒绝/)
  const malformed=streams();malformed.get('1Table').writeUInt32LE(5,5)
  fail(malformed,/损坏/)
  const invalid=streams();invalid.get('1Table').writeUInt32LE(0xf0000000,5+8+2)
  fail(invalid,/损坏/)
  const large=streams();large.get('WordDocument').writeUInt32LE(1_000_001,76)
  fail(large,/损坏/)
})

test('document part sizes label header and footnote, and validate a skipped comment instead of leaking its field',()=>{
  const main='正文\r',foot='脚注\r',header='页眉\r',comment='批注私有\r',end='\r'
  const m=streams([{text:main+foot+header+comment+end}]),w=m.get('WordDocument')
  w.writeUInt32LE(main.length,76);w.writeUInt32LE(foot.length,80);w.writeUInt32LE(header.length,84);w.writeUInt32LE(comment.length,92)
  const r=inspectLegacyDoc(m)
  expect(r.sections.map(s=>s.label)).toEqual(['正文','脚注','页眉与页脚'])
  expect(r.sections.map(s=>s.text)).toEqual(['正文','脚注','页眉'])
  expect(JSON.stringify(r.sections)).not.toContain('批注私有')
  const danger='\x13DDE unsafe\x14cache\x15\r',bad=streams([{text:main+danger+end}]),b=bad.get('WordDocument')
  b.writeUInt32LE(main.length,76);b.writeUInt32LE(danger.length,92)
  expect(()=>inspectLegacyDoc(bad)).toThrow('拒绝')
})