import {test,expect} from 'bun:test'
import {attachedReadIds,createAttachedDocumentReader,attachedReadLimits as L} from './attached-document-reader.mjs'
const id='a'.repeat(64),other='b'.repeat(64),file='D:\\test\\中文 文件.txt',size=2**29
const selected={id,kind:'text',localReference:true,rawBytes:size,name:'中文 文件.txt'}
function setup({valid=()=>true,read,initialDocumentContext='',refs=[selected,{id:other,kind:'pdf',localReference:true}]}={}){
  const calls=[]
  const reader=createAttachedDocumentReader({refs,localPaths:new Map([[id,file]]),scope:'account/session/project',valid,initialDocumentContext,
    readChunk:async(scope,r,offset,n)=>{calls.push({scope,r,offset,n});return read?read(scope,r,offset,n):{text:'x'.repeat(n),offset,nextOffset:offset+n,eof:false}}})
  return {reader,calls}
}
test('admitted ID and exact selected Unicode path, no other file or format',async()=>{
  const {reader,calls}=setup()
  expect(reader.ids).toEqual([id])
  expect(attachedReadIds([selected,selected])).toEqual([])
  for(const args of [{path:'D:\\test\\other.txt',offset:0,limit:4},{id:other},{id,path:file},{id,path:'..'},{id,extra:1},{id,limit:null},{id,limit:3},{id,offset:-1}]){
    const fixture=setup()
    await expect(fixture.reader.read(args)).rejects.toThrow()
    expect(fixture.calls).toHaveLength(0)
  }
  const out=await reader.read({path:file,offset:42,limit:6})
  expect(out.name).toBe(selected.name);expect(out.output).toContain('"offset":42')
  expect(out.output).not.toContain(file);expect(calls[0]).toMatchObject({scope:'account/session/project',r:selected,offset:42,n:6})
  expect((await reader.read({id,offset:0,limit:4})).output).toContain('xxxx')
})
test('scope revalidation before and after asynchronous I/O, including cancellation',async()=>{
  let live=true,release
  const {reader,calls}=setup({valid:()=>live,read:async()=>{await new Promise(r=>release=r);return {text:'SECRET_TEXT',offset:0,nextOffset:12,eof:false}}})
  const current=reader.read({id,offset:0,limit:16})
  live=false;release()
  await expect(current).rejects.toThrow('失效')
  await expect(reader.read({id})).rejects.toThrow('失效')
  expect(calls).toHaveLength(1)
  const cancelled=setup(),ctrl=new AbortController()
  ctrl.abort();await expect(cancelled.reader.read({id},ctrl.signal)).rejects.toThrow('失效');expect(cancelled.calls).toHaveLength(0)
})
test('actual aligned start and EOF, malformed or oversized chunk rejected',async()=>{
  const aligned=setup({read:async()=>({text:'中文字',offset:0,nextOffset:9,eof:false})})
  expect((await aligned.reader.read({id,offset:2,limit:9})).output).toContain('"nextOffset":9')
  const eof=setup({read:async()=>({text:'',offset:size,nextOffset:size,eof:true})})
  expect((await eof.reader.read({id,offset:size,limit:4})).output).toContain('"eof":true')
  for(const invalid of [{text:'abc',offset:9,nextOffset:12,eof:false},{text:'x'.repeat(99),offset:0,nextOffset:4,eof:false},{text:'abcd',offset:0,nextOffset:4,eof:true},{text:'',offset:0,nextOffset:0,eof:false}]){
    const f=setup({read:async()=>invalid})
    await expect(f.reader.read({id,offset:0,limit:4})).rejects.toThrow('无效')
  }
})
test('bounded initial plus read JSON budgets, escaped text, and failed attempts',async()=>{
  const f=setup({initialDocumentContext:'x'.repeat(18000),read:async(_s,_r,offset,n)=>({text:'"'.repeat(n),offset,nextOffset:offset+n,eof:false})})
  let wire=18000,off=0,completed=0
  for(let i=0;i<L.attempts+1;i++){
    try{const r=await f.reader.read({id,offset:off,limit:8192});wire+=r.output.length;off=JSON.parse(r.output.split('\n')[1]).nextOffset;completed++}catch{break}
  }
  expect(completed).toBeGreaterThan(0);expect(wire).toBeLessThanOrEqual(30000);expect(f.calls.every(c=>c.n<=8192)).toBe(true)
  const noBudget=setup({initialDocumentContext:'x'.repeat(30000)})
  await expect(noBudget.reader.read({id})).rejects.toThrow('上限');expect(noBudget.calls).toHaveLength(0)
  const denied=setup({read:async()=>{throw Error('D:\\private\\secret.txt')}})
  for(let i=0;i<L.attempts;i++)await expect(denied.reader.read({id,limit:4})).rejects.toThrow('不可读取')
  await expect(denied.reader.read({id,limit:4})).rejects.toThrow('上限')
  expect(denied.calls).toHaveLength(L.attempts)
})
