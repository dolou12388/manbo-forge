import {test,expect} from 'bun:test'
import {readLegacyCfb} from './document-cfb.mjs'
import {cfbFixture,cfbFixtureDetailed} from './document-cfb-fixtures.mjs'
const str=s=>new TextEncoder().encode(s)
const set32=(x,o,v)=>new DataView(x.buffer,x.byteOffset,x.byteLength).setUint32(o,v,true)
const set16=(x,o,v)=>new DataView(x.buffer,x.byteOffset,x.byteLength).setUint16(o,v,true)
const names={WordDocument:str('main'), '1Table':new Uint8Array(4100).fill(0x79),Data:str('other safe bytes'),'\u0005SummaryInformation':str('metadata')}
function mutation(change,streams=names,kind='doc',options){const f=cfbFixtureDetailed(streams,options);change(f);expect(()=>readLegacyCfb(kind,f.bytes)).toThrow()}
test('real v3/v4 CFB streams across mini sectors, normal sectors and canonical names',()=>{
  for(const major of [3,4]){
    const x=readLegacyCfb('doc',cfbFixture(names,{major}))
    expect([...x.keys()].sort()).toEqual(Object.keys(names).sort())
    for(const [name,bytes] of Object.entries(names))expect(x.get(name)).toEqual(bytes)
    expect(readLegacyCfb('ppt',cfbFixture({'CURRENT USER':str('u'), 'powerpoint document':str('p')},{major})).get('PowerPoint Document')).toEqual(str('p'))
    expect(readLegacyCfb('xls',cfbFixture({Workbook:str('sheet')},{major})).get('Workbook')).toEqual(str('sheet'))
  }
})
test('real multi-DIFAT v3 chains, logical boundaries and no sector slack leakage',()=>{
  const b=new Uint8Array(8*1024*1024+17).fill(0x2a),f=cfbFixtureDetailed({Workbook:b})
  expect(new DataView(f.bytes.buffer).getUint32(0x48,true)).toBeGreaterThan(0)
  const r=readLegacyCfb('xls',f.bytes).get('Workbook')
  expect(r.length).toBe(b.length);expect(r.at(-1)).toBe(0x2a)
})
test('strict allocation bounds, FAT and mini-FAT shared chain and cycle refusals',()=>{
  mutation(f=>set32(f.bytes,f.fat(f.record(2).start),f.record(2).start))
  mutation(f=>set32(f.bytes,f.miniFat(f.record(1).start),f.record(1).start))
  mutation(f=>set32(f.bytes,f.entry(3)+116,f.record(1).start))
  mutation(f=>set32(f.bytes,f.entry(2)+116,0))
  mutation(f=>set32(f.bytes,f.entry(2)+120,4096*4))
  mutation(f=>set32(f.bytes,f.entry(2)+124,1))
  mutation(f=>set32(f.bytes,f.fat(f.record(2).start),0xfffffffe))
  mutation(f=>set32(f.bytes,0x38,512))
  mutation(f=>set32(f.bytes,0x4c,0xfffffff0))
  mutation(f=>set32(f.bytes,0x44,0))
  mutation(f=>set16(f.bytes,f.entry(1)+64,63))
})
test('directory active ownership, duplicate names, child storage, cyclic edge and wrong format',()=>{
  mutation(f=>set32(f.bytes,f.entry(1)+68,1))
  mutation(f=>set32(f.bytes,f.entry(0)+76,0xffffffff))
  mutation(f=>set32(f.bytes,f.entry(1)+76,3))
  mutation(f=>{f.bytes[f.entry(3)+66]=1})
  expect(()=>readLegacyCfb('doc',cfbFixture({...names,worddocument:str('alias')}))).toThrow()
  expect(()=>readLegacyCfb('ppt',cfbFixture(names))).toThrow()
  expect(()=>readLegacyCfb('doc',cfbFixture(names).subarray(0,1000))).toThrow()
})
test('unknown streams, macros, encrypted package, any object/link stream and missing required streams refused',()=>{
  for(const bad of ['Macros','VBA','_VBA_PROJECT','ObjectPool','EncryptedPackage','EncryptionInfo','\u0001Ole','\u0001Ole10Native','Unknown']){
    expect(()=>readLegacyCfb('doc',cfbFixture({...names,[bad]:str('not opened')}))).toThrow()
  }
  expect(()=>readLegacyCfb('doc',cfbFixture({WordDocument:str('missing table')}))).toThrow()
  expect(()=>readLegacyCfb('xls',cfbFixture({Workbook:new Uint8Array()}))).toThrow()
  expect(()=>readLegacyCfb('ppt',cfbFixture({'Current User':str('missing document')}))).toThrow()
})

test('LibreOffice-compatible root colour and only empty non-link OLEStream descriptors',()=>{
  // LibreOffice root container has red colour and a 20-byte flags-zero
  // OLEStream descriptor. No linked reference or nested object is admitted.
  const ole=new Uint8Array(20);set32(ole,0,0x02000001)
  const f=cfbFixtureDetailed({...names,'\u0001Ole':ole})
  f.bytes[f.entry(0)+67]=0
  expect(readLegacyCfb('doc',f.bytes).get('\u0001Ole')).toEqual(ole)
  for(const off of [4,8,12,16]){
    const bad=ole.slice();set32(bad,off,1)
    expect(()=>readLegacyCfb('doc',cfbFixture({...names,'\u0001Ole':bad}))).toThrow()
  }
  expect(()=>readLegacyCfb('doc',cfbFixture({...names,'\u0001Ole':new Uint8Array(24)}))).toThrow()
})

test('reject extra chain tails, shared regular sectors, orphan allocated sectors and stale reachable storage',()=>{
  mutation(f=>set32(f.bytes,f.entry(3)+116,f.record(2).start),{...names,Data:new Uint8Array(4100).fill(7)})
  mutation(f=>set32(f.bytes,f.entry(2)+120,4096)) // nine allocated sectors, eight advertised
  const f=cfbFixtureDetailed(names)
  const extra=new Uint8Array(f.bytes.length+f.sectorSize);extra.set(f.bytes)
  const orphan=f.bytes.length/f.sectorSize-1
  set32(extra,f.fat(orphan),0xfffffffe)
  expect(()=>readLegacyCfb('doc',extra)).toThrow()
  const mini=cfbFixtureDetailed({...names,Data:new Uint8Array(65)})
  set32(mini.bytes,mini.entry(3)+120,64) // extra mini sector
  expect(()=>readLegacyCfb('doc',mini.bytes)).toThrow()
})
