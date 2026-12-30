import {test,expect} from 'bun:test'
import {inspectLegacyXls} from './document-legacy-xls.mjs'
import {readLegacyCfb} from './document-cfb.mjs'
import {cfbFixture} from './document-cfb-fixtures.mjs'
import {documentLimits as L} from './document-limits.mjs'
const B=(...values)=>Uint8Array.from(values),cat=(...a)=>Buffer.concat(a.map(v=>Buffer.from(v)))
const U16=v=>B(v&255,(v>>>8)&255),U32=v=>cat(U16(v),U16(v>>>16))
const wide=s=>Buffer.from(s,'utf16le'),low=s=>Buffer.from(s,'latin1')
const rec=(id,b=B())=>cat(U16(id),U16(b.length),b)
const BOF=type=>rec(0x809,cat(U16(0x600),U16(type),Buffer.alloc(12)))
const EOF=rec(10)
const WSB=rec(0x81,U16(0))
const BS=(name,offset,state=0,type=0)=>rec(0x85,cat(U32(offset),B(state,type,name.length,1),wide(name)))
const C=(r,c)=>cat(U16(r),U16(c),U16(0))
const labelsst=(r,c,i)=>rec(0xfd,cat(C(r,c),U32(i)))
const n8=n=>{const b=Buffer.alloc(8);b.writeDoubleLE(n);return b}
const num=(r,c,v)=>rec(0x203,cat(C(r,c),n8(v)))
const rk=(r,c,v)=>rec(0x27e,cat(C(r,c),U32(v)))
const formula=(r,c,cache,ptg=B(0x1e,2,0),flags=0)=>rec(6,cat(C(r,c),cache,U16(flags),U32(0),U16(ptg.length),ptg))
const cached=(type,val=0)=>B(type,0,val,0,0,0,255,255)
const strRec=s=>rec(0x207,cat(U16(s.length),B(1),wide(s)))
const workbook=(definitions,{gl=[],physical,tail=B()}={})=>{
  const bodies=definitions.map(s=>cat(BOF(s.bof??0x10),...(s.ws===false?[]:[s.ws??WSB]),...s.records,EOF))
  const order=physical??definitions.map((_,i)=>i)
  const globLen=cat(BOF(5),...definitions.map(s=>BS(s.name,0,s.state,s.type)),...gl,EOF).length
  let off=globLen;const offsets=[]
  for(const i of order){offsets[i]=off;off+=bodies[i].length}
  return cat(BOF(5),...definitions.map((s,i)=>BS(s.name,offsets[i],s.state,s.type)),...gl,EOF,...order.map(i=>bodies[i]),tail)
}
const inspect=w=>inspectLegacyXls(readLegacyCfb('xls',cfbFixture({Workbook:w})))
const basic={name:'预算',records:[num(0,0,42)]}
const plainSst=s=>rec(0xfc,cat(U32(1),U32(1),U16(s.length),B(1),wide(s)))
test('BIFF8 worksheet display order, Chinese names, sparse exact A1, hidden worksheet omitted',()=>{
  const w=workbook([{name:'预算',records:[labelsst(3,255,0),num(0,0,42)]},{name:'Notes',records:[num(65535,25,-1.25)]},{name:'Private',state:2,records:[num(0,0,999)]}],{physical:[1,0,2],gl:[plainSst('中文')],tail:B(0,0,0)})
  const r=inspect(w)
  expect(r.kind).toBe('xls');expect(r.sections.map(x=>x.label)).toEqual(['工作表：预算','工作表：Notes'])
  expect(r.sections[0].text).toBe('A1：42\nIV4："中文"\n')
  expect(r.sections[1].text).toBe('Z65536：-1.25\n')
  expect(r.warnings.join('')).toContain('1 个隐藏');expect(JSON.stringify(r)).not.toContain('999')
})
test('SST character CONTINUE compression transitions, Unicode and rich/ExtRst boundaries',()=>{
  const first=rec(0xfc,cat(U32(3),U32(3),U16(1),B(0),low('a'),U16(3),B(1),wide('中')))
  const next=rec(0x3c,B(0,66))
  const header=cat(B(1),wide('文'),U16(2),B(0x0d),U16(2),U32(6),wide('甲乙'),B(0,0,1))
  const third=rec(0x3c,header)
  const fourth=rec(0x3c,B(0,1,0,2,0,9,8))
  const fifth=rec(0x3c,B(7,6,5,4))
  const r=inspect(workbook([{name:'中文',records:[labelsst(0,0,0),labelsst(0,1,1),labelsst(0,2,2)]}],{gl:[first,next,third,fourth,fifth]}))
  expect(r.sections[0].text).toBe('A1："a"\nB1："中B文"\nC1："甲乙"\n')
  const truncated=rec(0xfc,cat(U32(1),U32(1),U16(2),B(1),B(0x2d)))
  expect(()=>inspect(workbook([basic],{gl:[truncated,rec(0x3c,B(1,0x4e,0x87,0x65))]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[first,rec(0x3c,B(2,66)),third,fourth,fifth]}))).toThrow()
  const splitHeader=rec(0xfc,cat(U32(1),U32(1),B(1,0)))
  expect(()=>inspect(workbook([basic],{gl:[splitHeader,rec(0x3c,B(0,65))]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[rec(0xfc,cat(U32(L.cells+1),U32(L.cells+1)))]}))).toThrow()
})
test('cached numbers, RK/MulRK, UTF-16, Boolean/error/blank and string formula caches; no recomputation',()=>{
  const r=inspect(workbook([{name:'Cells',records:[
    rk(0,0,(17<<2)|2),rk(0,1,(1234<<2)|3),rk(0,2,0x3ff80000),rec(0xbd,cat(U16(1),U16(0),U16(0),U32((4<<2)|2),U16(0),U32((5<<2)|2),U16(1))),
    rec(0x204,cat(C(2,0),U16(2),B(1),wide('汉字'))),
    rec(0x205,cat(C(3,0),B(1,0))),rec(0x205,cat(C(3,1),B(7,1))),
    formula(4,0,n8(123),B(0x1e,2,0)),formula(4,1,cached(1,1)),formula(4,2,cached(2,15)),formula(4,3,cached(3)),
    formula(5,0,cached(0)),strRec('结果'),formula(6,0,n8(321),B(0x1e,3,0),1),
    rec(0x201,C(7,0)),rec(0xbe,cat(U16(8),U16(0),U16(0),U16(0),U16(1)))
  ]}]))
  const s=r.sections[0].text
  for(const token of ['A1：17','B1：12.34','C1：1.5','A2：4','B2：5','A3："汉字"','A4：TRUE','B4：#DIV/0!','A5：123（公式缓存）','B5：TRUE（公式缓存）','C5：#VALUE!（公式缓存）','D5：""（公式缓存）','A6："结果"（公式缓存）','A7：321（公式旧缓存，需重算）'])expect(s).toContain(token)
  expect(s).not.toContain('A8：');expect(r.warnings.join('')).toContain('可能已经过时')
})
test('macros, external/DDE/link/embedded object/unknown and unsafe hidden late records refused',()=>{
  for(const id of [0x2f,0xd3,0x23,0x1b8,0x5d,0x1ba,0x0802,0x7777])expect(()=>inspect(workbook([basic],{gl:[rec(id,B(1))]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[rec(0x1ae,cat(U16(1),U16(0x3a01)))]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[rec(0x1ae,cat(U16(1),U16(0x0401))),rec(0x17,cat(U16(1),U16(0),U16(0),U16(2)))]}))).toThrow()
  for(const bad of [0x5d,0x1b8,0x2f,0x0207,0x7777])expect(()=>inspect(workbook([basic,{name:'hidden',state:1,records:[rec(bad,B(1))]}]))).toThrow()
  expect(()=>inspect(workbook([basic,{name:'macro',type:1,records:[]}]))).toThrow()
  expect(()=>inspect(workbook([{...basic,bof:0x20}]))).toThrow()
  expect(()=>inspect(workbook([{...basic,ws:rec(0x81,U16(0x10))}]))).toThrow()
  expect(()=>inspect(workbook([{...basic,ws:false}]))).toThrow()
  const nameRec=(name,flags)=>rec(0x18,cat(U16(flags),B(0,name.length),U16(3),Buffer.alloc(8),B(0),low(name),B(0x1e,1,0)))
  expect(()=>inspect(workbook([basic],{gl:[nameRec('Auto_Open',0)]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[nameRec('safe',8)]}))).toThrow()
  expect(()=>inspect(workbook([basic],{gl:[nameRec(String.fromCharCode(1),0x20)]}))).toThrow()
})
test('formula external/command/macro tokens, unknown, missing cache String and malformed fields fail closed',()=>{
  for(const ptg of [B(0x39,0,0,0,0,0,0),B(0x21,110,0),B(0x22,1,4,0x80),B(0x21,0x67,1),B(0x21,255,0),B(0x21,148,0),B(0xe1,4,0),B(0x1f,0),B(0x21)])expect(()=>inspect(workbook([{name:'x',records:[formula(0,0,n8(5),ptg)]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[formula(0,0,cached(0))]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[formula(0,0,cached(1,2))]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[formula(0,0,n8(NaN))]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[formula(0,0,n8(4),B(0x1e,2,0),8)]}]))).toThrow()
})
test('invalid sheet offsets/duplicates/trailing records, bad cells and output/resource limits',()=>{
  const w=workbook([basic,{name:'Other',records:[num(0,0,1)]}])
  const bad=Buffer.from(w);bad.writeUInt32LE(0,24);expect(()=>inspect(bad)).toThrow()
  expect(()=>inspect(workbook([basic,{...basic,name:'预算'}]))).toThrow()
  expect(()=>inspect(workbook([basic],{tail:rec(0x7777)}))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[num(0,256,1)]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[num(0,0,1),num(0,0,2)]}]))).toThrow()
  expect(()=>inspect(workbook([{name:'x',records:[labelsst(0,0,1)]}],{gl:[plainSst('one')]}))).toThrow()
  const tooMany=Array.from({length:L.cells+1},(_,i)=>num(i,0,1))
  expect(()=>inspect(workbook([{name:'x',records:tooMany}]))).toThrow()
  const large='文'.repeat(2000),many=Array.from({length:30},(_,i)=>labelsst(i,0,0))
  const out=inspect(workbook([{name:'x',records:many}],{gl:[plainSst(large)]}))
  expect(out.truncated).toBe(true);expect(out.sections[0].text.length).toBeLessThanOrEqual(L.sectionChars)
  expect(Buffer.byteLength(out.sections[0].text)).toBeLessThanOrEqual(L.sectionBytes)
})

test('internal workbook 3D references and exact shared-formula users only; cache values not re-evaluated',()=>{
  const own=[rec(0x1ae,cat(U16(2),U16(0x0401))),rec(0x17,cat(U16(1),U16(0),U16(1),U16(1)))]
  const normal=inspect(workbook([{name:'first',records:[formula(0,0,n8(66),B(0x5a,0,0,0,0,0,0))]},{name:'second',records:[num(0,0,88)]}],{gl:own}))
  expect(normal.sections[0].text).toContain('A1：66（公式缓存）')
  const anchor=B(1,0,0,0,0),def=rec(0x04bc,cat(U16(0),U16(2),B(0,0,0,3),U16(3),B(0x1e,5,0)))
  const first=formula(0,0,n8(41),anchor,8),second=formula(1,0,n8(42),anchor,8),third=formula(2,0,n8(43),anchor,8)
  expect(inspect(workbook([{name:'x',records:[first,def,second,third]}])).sections[0].text).toBe('A1：41（公式缓存）\nA2：42（公式缓存）\nA3：43（公式缓存）\n')
  for(const rows of [[first,def,second],[first,second,third],[def,first,second,third],[first,def,second,formula(3,0,n8(43),anchor,8)],[first,def,second,formula(2,0,n8(43),B(1,1,0,0,0),8)]])
    expect(()=>inspect(workbook([{name:'x',records:rows}]))).toThrow()
  const malicious=rec(0x04bc,cat(U16(0),U16(2),B(0,0,0,3),U16(3),B(0x21,110,0)))
  expect(()=>inspect(workbook([{name:'x',records:[first,malicious,second,third]}]))).toThrow()
  const stringDef=rec(0x04bc,cat(U16(0),U16(0),B(0,0,0,1),U16(3),B(0x1e,5,0)))
  expect(inspect(workbook([{name:'x',records:[formula(0,0,cached(0),anchor,8),stringDef,strRec('共享缓存')]}])).sections[0].text).toContain('共享缓存')
})
