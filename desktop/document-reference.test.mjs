import {test,expect} from 'bun:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {DocumentVault,validateDocumentTurn,DOCUMENT_LIMITS as L} from './document-vault.mjs'
import {referenceLimits,readReferenceText} from './document-reference.mjs'

const scope='["owner","project","chat","workspace"]',second='["other-owner","project","chat","workspace"]'
const fixtureKey=()=>randomBytes(32)
function fixtureStorage(key){
  return {isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async text=>{
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv),b=Buffer.concat([c.update(text,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),b])
  },decryptStringAsync:async cipher=>{
    const d=createDecipheriv('aes-256-gcm',key,cipher.subarray(0,12));d.setAuthTag(cipher.subarray(12,28));return {result:Buffer.concat([d.update(cipher.subarray(28)),d.final()]).toString('utf8')}
  }}
}
async function fixture(fn){
  // Real Windows path admission deliberately blocks AppData/TEMP. Build
  // synthetic inputs under an independent checkout-local directory instead.
  const root=await fs.mkdtemp(path.join(process.cwd(),'manbo-ref-test-'))
  const directory=path.join(root,'vault'),safeStorage=fixtureStorage(fixtureKey())
  await fs.mkdir(directory)
  const make=()=>new DocumentVault({directory,safeStorage,parse:async({name})=>{if(name!=='inline.txt')throw Error('reference must not parse binary');return {kind:'text',sections:[{label:'Text',text:'文'.repeat(30000)}],warnings:[],truncated:false}},protectedRoots:[path.join(root,'private')]})
  try{await fn(make(),root,directory,make)}finally{
    const rel=path.relative(process.cwd(),root)
    if(!/^manbo-ref-test-[a-zA-Z0-9]+$/.test(rel))throw Error('unsafe test cleanup')
    await fs.rm(root,{recursive:true,force:true})
  }
}
const windowsTest=process.platform==='win32'?test:test.skip
windowsTest('sparse 512MiB UTF-8 reference keeps original bytes out of memory, metadata, and model; paging + restart',async()=>{
  await fixture(async(v,root,directory,make)=>{
    const file=path.join(root,'中文内容.txt')
    const initial='\uFEFF甲乙丙丁🌲\r\n'.repeat(1024),end='末尾🌲',tail=Buffer.from(end),fd=await fs.open(file,'wx')
    try{
      // Neither a 512 MiB Buffer nor a 512 MiB allocation on disk.
      await fd.close()
      execFileSync(path.join(process.env.SystemRoot,'System32','fsutil.exe'),['sparse','setflag',file],{windowsHide:true})
      const w=await fs.open(file,'r+')
      try{
        await w.truncate(L.referenceRaw)
        await w.write(Buffer.from(initial),0,Buffer.byteLength(initial),0)
        await w.write(tail,0,tail.length,L.referenceRaw-tail.length)
      }finally{await w.close()}
    }catch(e){await fd.close().catch(()=>{});throw e}
    const before=process.memoryUsage(),r=await v.importReference(scope,{path:file,name:'中文内容.txt',size:L.referenceRaw})
    expect(r).toMatchObject({name:'中文内容.txt',kind:'text',localReference:true,rawBytes:L.referenceRaw,chars:0,sectionCount:0,truncated:true})
    expect(JSON.stringify(r)).not.toContain(root)
    const [tag]=await fs.readdir(directory),cipher=await fs.readFile(path.join(directory,tag,r.id+'.bin'))
    expect(cipher.length).toBeLessThan(16384)
    expect(cipher.includes(Buffer.from(root))).toBe(false)
    const out=await v.model(scope,[r]);expect(out).toHaveLength(1)
    expect(out[0].sections).toEqual([]);expect(out[0].warnings[0]).toContain(r.id)
    expect(out[0].warnings[0].length).toBeLessThanOrEqual(200)
    expect(JSON.stringify(out)).not.toContain('甲乙');expect(out[0].localPath).toBe(file)
    const inline=await v.import(scope,{name:'inline.txt',bytes:Buffer.from('small')})
    const mixed=await v.model(scope,[r,inline])
    expect(JSON.stringify(mixed).length).toBeLessThanOrEqual(18000)
    expect(mixed[1].truncated).toBe(true);expect(mixed[1].sections[0].text.length).toBeGreaterThan(10000)
    const b=await make().readChunk(scope,r,L.referenceRaw-tail.length,8192)
    expect(b).toEqual({text:end,offset:L.referenceRaw-tail.length,nextOffset:L.referenceRaw,eof:true})
    const a=await v.readChunk(scope,r,0,4)
    expect(a.offset).toBe(0);expect(a.nextOffset).toBe(3);expect(a.text).toBe('')
    const c=await v.readChunk(scope,r,a.nextOffset,4)
    expect(c.text).toBe('甲');expect(c.nextOffset).toBe(6)
    const d=await v.readChunk(scope,r,4,8)
    expect(d.offset).toBe(3);expect(d.text).toBe('甲乙')
    expect((await v.preview(scope,r)).sections[0].text).toContain('甲乙丙丁🌲')
    await expect(v.readChunk(second,r,0,8192)).rejects.toThrow()
    await expect(v.readChunk(scope,r,0,8193)).rejects.toThrow()
    await expect(v.readChunk(scope,r,0,3)).rejects.toThrow()
    await expect(v.readChunk(scope,r,L.referenceRaw+1)).rejects.toThrow()
    await expect(v.readChunk(scope,{...r,rawBytes:5},0)).rejects.toThrow()
    const after=process.memoryUsage(),delta=Math.max(0,after.rss-before.rss,after.external-before.external)
    console.log('512 MiB sparse reference RSS/external delta MiB:',(delta/1024/1024).toFixed(2),'cipher bytes:',cipher.length)
    expect(delta).toBeLessThan(64*1024*1024)
    expect(await v.locateReference(scope,r)).toBe(file)
    await v.sweep(scope,[])
    await expect(v.preview(scope,r)).rejects.toThrow()
    expect((await fs.stat(file)).size).toBe(L.referenceRaw)
  })
},45000)

windowsTest('file identity, protected destinations, aliases, hardlinks, binary, over-cap and Office fallback',async()=>{
  await fixture(async(v,root,directory)=>{
    const normal=path.join(root,'普通文件.txt')
    await fs.writeFile(normal,'abc🌲中文xyz')
    const selected=await fs.stat(normal,{bigint:true}),mtime=Number(selected.mtimeNs/1000000n)
    await expect(v.importReference(scope,{path:normal,lastModified:mtime-1000})).rejects.toThrow()
    const r=await v.importReference(scope,{path:normal,lastModified:mtime})
    expect(await v.readChunk(scope,r,0,8192)).toEqual({text:'abc🌲中文xyz',offset:0,nextOffset:16,eof:true})
    await fs.writeFile(normal,'xyz🌲中文abc') // same length, changed content/stamp
    for(const op of [()=>v.preview(scope,r),()=>v.model(scope,[r]),()=>v.readChunk(scope,r),()=>v.locateReference(scope,r)])await expect(op()).rejects.toThrow()
    const r2=await v.importReference(scope,{path:normal})
    await fs.rename(normal,path.join(root,'old.txt'))
    await fs.writeFile(normal,'xyz🌲中文abc') // exact bytes, different file identity
    await expect(v.preview(scope,r2)).rejects.toThrow()
    const protectedDir=path.join(root,'private');await fs.mkdir(protectedDir)
    const protectedFile=path.join(protectedDir,'ordinary.txt');await fs.writeFile(protectedFile,'nope')
    await expect(v.importReference(scope,{path:protectedFile})).rejects.toThrow()
    const secret=path.join(root,'credentials.txt');await fs.writeFile(secret,'synthetic private test')
    await expect(v.importReference(scope,{path:secret})).rejects.toThrow()
    const link=path.join(root,'alias.txt');await fs.link(normal,link)
    await expect(v.importReference(scope,{path:link})).rejects.toThrow()
    await expect(v.importReference(scope,{path:normal})).rejects.toThrow()
    await fs.unlink(link)
    const target=path.join(root,'actual');await fs.mkdir(target);await fs.writeFile(path.join(target,'input.txt'),'safe text')
    const alias=path.join(root,'junction');await fs.symlink(target,alias,'junction')
    await expect(v.importReference(scope,{path:path.join(alias,'input.txt')})).rejects.toThrow()
    await expect(v.importReference(scope,{path:normal+':evil.txt'})).rejects.toThrow()
    await expect(v.importReference(scope,{path:'\\\\localhost\\share\\file.txt'})).rejects.toThrow()
    await expect(v.importReference(scope,{path:normal,name:'spoof.txt'})).rejects.toThrow()
    await expect(v.importReference(scope,{path:normal,size:1})).rejects.toThrow()
    const binary=path.join(root,'binary.txt');await fs.writeFile(binary,Buffer.from([0,255,1,2]))
    const b=await v.importReference(scope,{path:binary})
    expect((await v.model(scope,[b]))[0]).toMatchObject({localPath:binary,sections:[],truncated:true})
    expect((await v.preview(scope,b)).warnings.join(' ')).toContain('UTF-8')
    await expect(v.readChunk(scope,b)).rejects.toThrow(/UTF-8/)
    const over=path.join(root,'too-large.pdf');await fs.writeFile(over,'synthetic')
    execFileSync(path.join(process.env.SystemRoot,'System32','fsutil.exe'),['sparse','setflag',over],{windowsHide:true})
    await fs.truncate(over,L.referenceRaw+1)
    await expect(v.importReference(scope,{path:over})).rejects.toThrow()
    await fs.truncate(over,17*1024*1024)
    const p=await v.importReference(scope,{path:over})
    const preview=await v.preview(scope,p)
    expect(preview.sections).toEqual([]);expect(preview.warnings[0]).toContain('暂不支持安全分块解析')
    expect((await v.model(scope,[p]))[0].sections).toEqual([])
    await expect(v.readChunk(scope,p)).rejects.toThrow('暂不支持安全分块解析')
    expect(await v.locateReference(scope,p)).toBe(over)
    const unknown=path.join(root,'样本.bin');await fs.writeFile(unknown,Buffer.from([255,0,1]))
    const u=await v.importReference(scope,{path:unknown})
    expect(u.kind).toBe('file');expect((await v.model(scope,[u]))[0]).toMatchObject({kind:'file',localPath:unknown,sections:[],truncated:true})
    expect((await v.preview(scope,u)).sections).toEqual([])
    await expect(v.readChunk(scope,u)).rejects.toThrow()
    expect((await fs.readdir(path.join(directory,(await fs.readdir(directory))[0]))).length).toBe(5)
    await v.purgeDeletedScope(scope);expect(await fs.readFile(normal,'utf8')).toBe('xyz🌲中文abc')
  })
},55000)

test('document count totals, sparse refs excluded from inline byte cap, hostile metadata rejected',()=>{
  const make=(id,extra={})=>({id:id.toString(16).padStart(64,'0'),name:'large.txt',kind:'text',rawBytes:referenceLimits.bytes,localReference:true,chars:0,sectionCount:0,truncated:true,warnings:[],...extra})
  const refs=Array.from({length:20},(_,i)=>make(i))
  expect(validateDocumentTurn(refs).rawBytes).toBe(0)
  expect(()=>validateDocumentTurn(refs,[{rawBytes:1}])).toThrow()
  expect(()=>validateDocumentTurn(refs.map((r,i)=>i===1?{...r,localReference:false}:r))).toThrow()
  const image=Array.from({length:8},()=>({rawBytes:2*1024*1024}))
  expect(validateDocumentTurn(refs.slice(0,12),image).rawBytes).toBe(16*1024*1024)
  expect(()=>validateDocumentTurn([make(0,{rawBytes:L.referenceRaw+1})])).toThrow()
  const raw=make(0,{rawBytes:L.raw,localReference:undefined,chars:0,sectionCount:0})
  expect(()=>validateDocumentTurn([raw], [{rawBytes:L.raw+1}])).toThrow()
})

test('UTF-8 boundaries, arbitrary offsets, BOM, invalid bytes and read-size cap',async()=>{
  const buf=Buffer.from('a🌲乙\r\n')
  const readCalls=[]
  const fd={read:async(target,start,length,position)=>{
    readCalls.push(length);const n=Math.min(length,buf.length-position);buf.copy(target,start,position,position+n);return {bytesRead:n}
  }}
  expect(await readReferenceText(fd,buf.length,0,4)).toEqual({text:'a',offset:0,nextOffset:1,eof:false})
  expect(await readReferenceText(fd,buf.length,1,4)).toEqual({text:'🌲',offset:1,nextOffset:5,eof:false})
  expect(await readReferenceText(fd,buf.length,3,4)).toEqual({text:'🌲',offset:1,nextOffset:5,eof:false})
  expect(await readReferenceText(fd,buf.length,5,5)).toEqual({text:'乙\r\n',offset:5,nextOffset:10,eof:true})
  expect(await readReferenceText(fd,buf.length,buf.length,4)).toEqual({text:'',offset:10,nextOffset:10,eof:true})
  expect(Math.max(...readCalls)).toBeLessThanOrEqual(referenceLimits.chunk+4)
  const bad={read:async b=>{b.fill(0xff);return {bytesRead:b.length}}}
  await expect(readReferenceText(bad,8,0,4)).rejects.toThrow(/UTF-8/)
})
