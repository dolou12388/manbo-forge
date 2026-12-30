import {test,expect} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import {inspectLegacyPpt} from './document-legacy-ppt.mjs'
import {documentLimits as L} from './document-limits.mjs'
import {pptU32,pptRecord,pptContainer,pptShape,pptSlide,pptDocument,pptStreamFixture,simplePptFixture} from './document-legacy-ppt-fixtures.mjs'

const read=f=>inspectLegacyPpt(f.streams)
const text=r=>r.sections.map(s=>s.text).join('\n')
const data=(f,name='PowerPoint Document')=>f.streams.get(name)
test('real presentation list order, outline references, shape text and Latin1 bytes without duplicate placeholder text',()=>{
 const r=read(simplePptFixture([{id:0x103,ref:8,outline:['当前标题'],shapes:[pptShape(1,{outline:0}),pptShape(2,{text:'café',ansi:true})]},
  {id:0x101,ref:3,shapes:[pptShape(3,{text:'第二张幻灯片 😀'})]}]))
 expect(r.kind).toBe('ppt')
 expect(r.sections).toEqual([{label:'幻灯片 1',text:'当前标题\ncafé'},{label:'幻灯片 2',text:'第二张幻灯片 😀'}])
 expect(r.truncated).toBe(false)
 expect(r.warnings.join('')).toContain('不渲染')
})
test('latest persistent records replace old ones; deleted slides, masters, notes and orphan placeholders never leak',()=>{
 const old=[{id:0x100,ref:2},{id:0x101,ref:3}]
 const newer=[{id:0x100,ref:2,outline:['孤立占位草稿 NOT_LIVE']}]
 const f=pptStreamFixture([
 [[1,pptDocument(old)],[2,pptSlide({shapes:[pptShape(1,{text:'STALE_OLD_EDIT'})]})],[3,pptSlide({shapes:[pptShape(2,{text:'STALE_DELETED_SLIDE'})]})]],
 [[1,pptDocument(newer,{masters:[{id:0x80000000,ref:4}],notes:[{id:0x100,ref:5}]})],
 [2,pptSlide({shapes:[pptShape(3,{text:'LIVE_CURRENT'}),pptShape(4,{text:'DELETED_SHAPE',deleted:true}),
    pptContainer(0xf003,[pptShape(5,{text:'DELETED_GROUP',group:true,deleted:true}),pptShape(6,{text:'DELETED_GROUP_CHILD'})])]})],
 [4,pptContainer(0x03f8,[pptShape(7,{text:'MASTER_NOT_EXTRACTED'})])],
 [5,pptContainer(0x03f0,[pptShape(8,{text:'NOTES_NOT_EXTRACTED'})])]]
 ])
 expect(data(f).includes(Buffer.from('STALE_OLD_EDIT','utf16le'))).toBe(true)
 const r=read(f)
 expect(r.sections.length).toBe(1);expect(text(r)).toBe('LIVE_CURRENT')
 expect(text(r)).not.toMatch(/STALE|DELETED|NOT_LIVE|MASTER_|NOTES_/)
 expect(r.warnings.join('')).toContain('未被当前幻灯片形状引用')
})
test('reject corrupted current user, encrypted documents and wrong edit graph',()=>{
 for(const f of [simplePptFixture([{text:'secret'}],{token:0xf3d1c4df}),simplePptFixture([{text:'secret'}],{encryptedEdit:true})])expect(()=>read(f)).toThrow()
 for(const change of [
  f=>data(f,'Current User').writeUInt32LE(0xffffffff,16),
  f=>data(f,'Current User').writeUInt16LE(0x03e8,2),
  f=>data(f).writeUInt32LE(f.positions[0].edit,f.positions[0].edit+16),
  f=>data(f).writeUInt32LE(f.positions[0].edit,f.positions[0].edit+20),
  f=>data(f).writeUInt32LE(0xffffff00,f.positions[0].dir+8),
  f=>data(f).writeUInt32LE(1,f.positions[0].dir+12), // interior offset, not a record
  f=>data(f).writeUInt32LE(0xffffffff,4)
 ]){
  const f=simplePptFixture([{text:'valid'}]);change(f);expect(()=>read(f)).toThrow()
 }
 const missing=new Map([['PowerPoint Document',Buffer.alloc(8)]])
 expect(()=>inspectLegacyPpt(missing)).toThrow()
})
test('Current User optional UTF16 name tail, including POI length convention, is never interpreted as another record or emitted',()=>{
 const name='测试',n=name.length
 for(const includeTail of [false,true]){
   const f=simplePptFixture([{text:'current visible'}]),base=data(f,'Current User')
   const b=Buffer.concat([base.subarray(0,28),Buffer.from('xx'),pptU32(8),Buffer.from(name,'utf16le')])
   b.writeUInt16LE(n,20);b.writeUInt32LE(24+(includeTail?3*n:n),4)
   f.streams.set('Current User',b)
   expect(text(read(f))).toBe('current visible')
   expect(text(read(f))).not.toContain(name)
   f.streams.set('Current User',Buffer.concat([b,Buffer.of(0)]))
   expect(()=>read(f)).toThrow()
 }
})
test('reject malformed or ambiguous live texts, shapes, and slide IDs',()=>{
 for(const s of [
 {outline:['valid'],shapes:[pptShape(1,{outline:9})]},
 {outline:['valid'],shapes:[pptShape(1,{outline:0}),pptShape(2,{outline:0})]},
 {shapes:[pptShape(1,{text:'valid'}),pptShape(1,{text:'duplicate shape id'})]},
 {shapes:[pptShape(1,{text:'valid',textExtra:[pptRecord(0x0fa0,Buffer.from('duplicate','utf16le'))]})]},
 {shapes:[pptShape(1,{textExtra:[pptRecord(0x0f9f,pptU32(4)),pptRecord(0x0fa0,Buffer.from([0,0xd8]))]})]},
 {shapes:[pptShape(1,{text:'bad\0NUL'})]},
 {shapes:[pptShape(1,{textExtra:[pptRecord(0x0fa8,Buffer.from('unbound'))]})]},
 {shapes:[pptShape(1,{textExtra:[pptRecord(0x0f9f,pptU32(4)),pptRecord(0x0fa0,Buffer.from([1]))]})]}
 ])expect(()=>read(simplePptFixture([s]))).toThrow()
 expect(()=>read(simplePptFixture([{id:0x100,text:'one'},{id:0x100,text:'duplicate slide'}]))).toThrow()
})
test('active content is rejected even when it occurs outside extracted text; unsupported atom payload is never string-scanned',()=>{
 const macro=Buffer.concat([pptU32(2),pptU32(1),pptU32(2)])
 const zeroMacro=Buffer.concat([pptU32(0),pptU32(0),pptU32(1)])
 expect(text(read(simplePptFixture([{text:'safe'}],{documentExtra:[pptContainer(0x03ff,[pptRecord(0x0400,zeroMacro,2)])]})))).toBe('safe')
 for(const docExtra of [
   [pptContainer(0x03ff,[pptRecord(0x0400,macro,2)])],
   [pptContainer(0x03ff,[])],
   [pptContainer(0x0409,[pptContainer(0x0fd7,[])])],
   [pptContainer(0x0fcc,[])],[pptContainer(0x0fce,[])],[pptContainer(0x0fee,[])],
   [pptContainer(0x2f14,[])],[pptContainer(0xf132,[])],[pptRecord(0xf13b)],
   [pptContainer(0x7777,[pptRecord(0x0fa8,Buffer.from('arbitrary'))])]
 ])expect(()=>read(simplePptFixture([{text:'valid'}],{documentExtra:docExtra}))).toThrow()
 expect(()=>read(simplePptFixture([{text:'valid'}],{extraObjects:[[9,pptRecord(0x1011)]]}))).toThrow()
 const fn=Buffer.alloc(16);fn[8]=2
 expect(()=>read(simplePptFixture([{shapes:[pptShape(1,{text:'visible',extra:[pptContainer(0xf011,[pptContainer(0x0ff2,[pptRecord(0x0ff3,fn)])])]})]}]))).toThrow()
 expect(()=>read(simplePptFixture([{shapes:[pptShape(1,{text:'visible',ole:true})]}]))).toThrow()
 const fopt=Buffer.concat([Buffer.from([0xa9,0x83]),pptU32(4),Buffer.from('data')])
 expect(()=>read(simplePptFixture([{shapes:[pptShape(1,{text:'old fallback',extra:[pptRecord(0xf122,fopt,3,1)]})]}]))).toThrow()
 const linked=Buffer.concat([Buffer.from([6,1]),pptU32(8)])
 expect(()=>read(simplePptFixture([{shapes:[pptShape(1,{text:'linked shape',extra:[pptRecord(0xf00b,linked,3,1)]})]}]))).toThrow()
 const f=simplePptFixture([{text:'only live',extra:[pptRecord(0x7777,Buffer.concat([pptRecord(0x0f9f,pptU32(4)),pptRecord(0x0fa8,Buffer.from('NOT_TEXT'))]))]}])
 expect(text(read(f))).toBe('only live')
})
test('output, sections and Unicode are bounded; late forbidden slide is still refused',()=>{
 const r=read(simplePptFixture(Array.from({length:L.sections+1},(_,i)=>({text:i===0?'中😀'.repeat(9000):'page '+i}))))
 expect(r.sections.length).toBe(L.sections)
 expect(r.truncated).toBe(true)
 expect(r.sections[0].text.length).toBeLessThanOrEqual(L.sectionChars)
 expect(r.sections[0].text).not.toMatch(/[\ud800-\udbff]$/)
 expect(Buffer.byteLength(r.sections[0].text)).toBeLessThanOrEqual(L.sectionBytes)
 expect(r.warnings.join('')).toContain('截断')
 const slides=Array.from({length:L.sections+1},(_,i)=>({text:'ordinary '+i}))
 slides.at(-1).extra=[pptContainer(0x0fcc,[])]
 expect(()=>read(simplePptFixture(slides))).toThrow()
})
test('input streams stay unchanged and an empty valid deck is explicitly nonextractable',()=>{
 const f=simplePptFixture([{text:'literal input'}]);const before=[...f.streams].map(([k,v])=>[k,Buffer.from(v)])
 expect(text(read(f))).toBe('literal input')
 expect([...f.streams]).toEqual(before)
 const empty=read(simplePptFixture([]));expect(empty.sections).toEqual([]);expect(empty.warnings.join('')).toContain('未包含可提取')
})
if(process.env.MANBO_LEGACY_PPT_STREAM_FIXTURE){
 test('external supplied synthetic real .ppt stream fixture retains exact Chinese, accent and two slide boundaries',()=>{
   const root=process.env.MANBO_LEGACY_PPT_STREAM_FIXTURE
   const streams=new Map(['Current User','PowerPoint Document'].map(n=>[n,fs.readFileSync(path.join(root,n))]))
   const r=inspectLegacyPpt(streams)
   expect(r.sections).toEqual([{label:'幻灯片 1',text:'FORGE_PPT_TITLE_1\nFORGE_BODY_1 中文正文\nFORGE_FREE_1 文本框'},
    {label:'幻灯片 2',text:'FORGE_PPT_TITLE_2\nFORGE_BODY_2 café\nFORGE_FREE_2 第二页'}])
   expect(r.truncated).toBe(false)
 })
}
