import {test,expect} from 'bun:test'
import {randomBytes,randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import {crc32,deflateSync} from 'node:zlib'
import {inspectImage,limits} from './image-format.mjs'
import {ImageVault,validateImageTurn} from './vault.mjs'
import {syntheticPair} from '../../scripts/p681-fixture-image.mjs'
function pngChunk(name,payload){
  const out=Buffer.alloc(12+payload.length);out.writeUInt32BE(payload.length);out.write(name,4,'ascii');payload.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out
}
function inject(bytes,chunk){
  return Buffer.concat([bytes.subarray(0,33),chunk,bytes.subarray(33)])
}
function tiff(o){
  const x=Buffer.alloc(26);x.write('II');x.writeUInt16LE(42,2);x.writeUInt32LE(8,4);x.writeUInt16LE(1,8);x.writeUInt16LE(0x112,10);x.writeUInt16LE(3,12);x.writeUInt32LE(1,14);x.writeUInt16LE(o,18);return x
}
const [p1,p2]=syntheticPair()
const acceptable=mime=>({bytes:p1,mime})
function fake(){
  const map=new Map
  return {available:true,failAt:0,writes:0,isAsyncEncryptionAvailable:async function(){return this.available},
    encryptStringAsync:async function(s){this.writes++;if(this.failAt===this.writes)throw Error('unreported fixture path');const id=randomBytes(20);map.set(id.toString('hex'),s);return id},
    decryptStringAsync:async b=>{const result=map.get(b.toString('hex'));if(!result)throw Error('fail');return {result}}}
}
async function fx(fn){
  const root=await fs.mkdtemp(path.join(tmpdir(),'manbo-vault-unit-')),ss=fake()
  // Codec substitution belongs to this unit only; verify-codec.cjs uses actual Chromium + OS safeStorage.
  const make=()=>new ImageVault({directory:path.join(root,'store'),safeStorage:ss,normalize:async(d,mime)=>{
    const one={mime,width:d.width,height:d.height,data:d.clean.toString('base64')};return {full:one,thumb:one}
  }})
  try{await fn(make(),ss,make,root)}finally{await fs.rm(root,{recursive:true,force:true})}
}
test('format gate admits static pixels only and removes metadata before normalization',()=>{
  const clean=inspectImage(p1,'image/png')
  expect(clean.clean.equals(p1)).toBe(true);expect(clean.width).toBe(72);expect(clean.height).toBe(42)
  const data=inject(inject(p1,pngChunk('eXIf',tiff(6))),pngChunk('tEXt',Buffer.from('fixture private description')))
  const out=inspectImage(data,'image/png')
  expect(out.orientation).toBe(6);expect(out.clean.equals(p1)).toBe(true)
  expect(()=>inspectImage(inject(p1,pngChunk('eXIf',tiff(9))),'image/png')).toThrow()
  expect(()=>inspectImage(inject(p1,pngChunk('eXIf',Buffer.alloc(2))),'image/png')).toThrow()
})
test('oversize, alias MIME, animated containers, inconsistent dimensions, CRC and trailing garbage are refused',()=>{
  for(const x of [null,'file:///private',{},new Uint8Array(0),new Uint8Array(limits.raw+1)])expect(()=>inspectImage(x,'image/png')).toThrow()
  for(const t of ['image/svg+xml','image/jpg','application/octet-stream','toString','__proto__'])expect(()=>inspectImage(p1,t)).toThrow()
  expect(()=>inspectImage(p1,'image/jpeg')).toThrow('图片标为 JPEG，文件头为 PNG')
  // Matching header is not enough; CRC and the full stream still need validation.
  const different=Buffer.from(p1);different[different.length-1]^=1
  expect(()=>inspectImage(different,'image/png')).toThrow(/损坏/)
  expect(()=>inspectImage(p1,'image/webp')).toThrow()
  expect(()=>inspectImage(inject(p1,pngChunk('acTL',Buffer.alloc(8))),'image/png')).toThrow('仅支持静态')
  const huge=Buffer.from(p1);huge.writeUInt32BE(65535,16);huge.writeUInt32BE(crc32(huge.subarray(12,29)),29);expect(()=>inspectImage(huge,'image/png')).toThrow('尺寸')
  for(const invalid of [p1.subarray(0,-16),Buffer.concat([p1,Buffer.from('extra')]),p1.map((x,i)=>i===40?x^1:x)])expect(()=>inspectImage(invalid,'image/png')).toThrow()
  const chunks=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPANIM'),Buffer.alloc(4)])
  chunks.writeUInt32LE(chunks.length-8,4);expect(()=>inspectImage(chunks,'image/webp')).toThrow('仅支持静态')
})
test('scope-bound opaque references, dedup and ordered model bytes survive reopening; forged display data is not trusted',async()=>fx(async(v,_ss,make,root)=>{
  const [first,again]=await Promise.all([v.import('A',acceptable('image/png')),v.import('A',acceptable('image/png'))])
  expect(again.id).toBe(first.id)
  const second=await v.import('A',{bytes:p2,mime:'image/png'}),other=await v.import('B',acceptable('image/png'))
  expect(first.id).not.toBe(other.id)
  expect((await make().model('A',[second,first])).map(x=>x.base64)).toEqual([p2,p1].map(p=>p.toString('base64')))
  const dir=path.join(root,'store')
  const names=await fs.readdir(dir,{recursive:true})
  expect(names.every(n=>!n.includes('fixture private'))).toBe(true)
  for(const f of names.filter(n=>n.endsWith('.bin'))){
    const b=await fs.readFile(path.join(dir,f));expect(b.includes(p1)).toBe(false);expect(b.includes(Buffer.from(p1.toString('base64')))).toBe(false)
  }
  for(const ref of [{...first,bytes:first.bytes-1},{...first,id:'../outside'},{...first,height:0},{...first,mime:'image/svg+xml'}])await expect(v.model('A',[ref])).rejects.toThrow()
  await expect(v.preview('B',first)).rejects.toThrow()
  await expect(v.preview('B','https://example.invalid/pixels')).rejects.toThrow()
  await expect(v.model('A',[first,first])).rejects.toThrow('重复')
  expect((await make().preview('A',first,{full:true})).bytes.equals(p1)).toBe(true)
}))
test('PNG raster rejects a structurally intact but truncated or over-expanded pixel stream',async()=>fx(async(v)=>{
  const start=p1.subarray(0,33),end=p1.subarray(-12)
  for(const raster of [Buffer.from([0]),Buffer.alloc(72*42*4),Buffer.alloc((72*3+1)*42,5)]){
    const broken=Buffer.concat([start,pngChunk('IDAT',deflateSync(raster)),end])
    await expect(v.import('A',{bytes:broken,mime:'image/png'})).rejects.toThrow('像素')
  }
}))
test('turn budget includes base64 and metadata, plus pre-import size and cardinality',()=>{
  const r={id:'a'.repeat(64),kind:'image',mime:'image/png',width:2,height:2,bytes:10,rawBytes:80}
  const rows=n=>Array.from({length:n},(_,i)=>({...r,id:i.toString(16).padStart(64,'0')}))
  expect(validateImageTurn(rows(8)).count).toBe(8);expect(()=>validateImageTurn(rows(9))).toThrow('8')
  expect(()=>validateImageTurn(rows(2).map(x=>({...x,rawBytes:limits.raw})))).toThrow('32')
  expect(()=>validateImageTurn(rows(3).map(x=>({...x,bytes:1024*1024})))).toThrow('4 MiB')
  expect(()=>validateImageTurn([{...r,bytes:NaN}])).toThrow()
})
test('encryption unavailable, partial writes and disk failures fail closed without paths or partial objects',async()=>fx(async(v,ss,_make,root)=>{
  ss.available=false;await expect(v.import('A',acceptable('image/png'))).rejects.toThrow('系统加密');expect(await fs.readdir(root)).toEqual([])
  ss.available=true;ss.failAt=3
  await expect(v.import('A',acceptable('image/png'))).rejects.toThrow('安全存储')
  let tree=await fs.readdir(path.join(root,'store'),{recursive:true})
  expect(tree.some(p=>p.includes('pending')||p.endsWith('full.bin')||p.endsWith('thumb.bin'))).toBe(false)
  ss.failAt=0;const ref=await v.import('A',acceptable('image/png'))
  tree=await fs.readdir(path.join(root,'store'),{recursive:true});const full=tree.find(p=>p.endsWith('full.bin'))
  await fs.writeFile(path.join(root,'store',full),Buffer.from('damaged'))
  await expect(v.model('A',[ref])).rejects.toThrow('附件不存在')
  expect((await v.preview('A',ref)).bytes.equals(p1)).toBe(true)
}))
test('scope sweep preserves live references, foreign data and unrecognized objects; discard is scoped',async()=>fx(async(v,_ss,_make,root)=>{
  const a=await v.import('A',acceptable('image/png')),b=await v.import('A',{mime:'image/png',bytes:p2}),c=await v.import('B',acceptable('image/png'))
  const dir=path.join(root,'store'),tree=await fs.readdir(dir,{recursive:true}),found=tree.find(p=>p.endsWith(a.id))
  const parent=path.dirname(path.join(dir,found)),unknown='f'.repeat(64)
  await fs.mkdir(path.join(parent,unknown));await fs.writeFile(path.join(parent,unknown,'unrelated'),'do not remove')
  await v.sweep('A',[a]);await expect(v.preview('A',b)).rejects.toThrow();expect((await v.preview('B',c)).bytes.equals(p1)).toBe(true)
  expect(await fs.readFile(path.join(parent,unknown,'unrelated'),'utf8')).toBe('do not remove')
  await v.discard('B',[a]);expect((await v.preview('A',a)).bytes.equals(p1)).toBe(true)
  await v.discard('A',[a]);await expect(v.preview('A',a)).rejects.toThrow()
}))
