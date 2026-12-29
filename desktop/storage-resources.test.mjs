import {test,expect} from 'bun:test'
import {progressSaves} from './progress-save.mjs'
import {thumbnailCache} from './thumbnail-cache.mjs'
import {parserBytes} from './attachments/document-client.mjs'

function fixture(){
 let now=0,count=0
 const timers=new Map(),a={},b={},active=new Set([a,b])
 const progress=progressSaves(()=>{count++},j=>active.has(j),{
   now:()=>now,schedule(fn,delay){timers.set(fn,now+delay);return fn},clear:fn=>timers.delete(fn)
 })
 function tick(ms){
   now+=ms
   for(const [fn,at] of timers)if(at<=now){timers.delete(fn);fn()}
   return count
 }
 return {a,b,active,progress,tick}
}
test('concurrent progress shares the earliest checkpoint without resetting on more text',()=>{
 const {a,b,progress,tick}=fixture()
 progress.mark(a,'text');tick(50);progress.mark(b,'tool');tick(500);progress.mark(a,'text')
 expect(tick(499)).toBe(0);expect(tick(1)).toBe(1);expect(tick(1000)).toBe(1)
 progress.mark(b,'tool');expect(tick(1000)).toBe(2)
})
test('forgetting terminal output leaves text pending, closing or stale jobs do not resave',()=>{
 const {a,b,active,progress,tick}=fixture()
 progress.mark(a,'tool');progress.mark(a,'text');progress.forget(a,'tool')
 expect(tick(1200)).toBe(1)
 progress.mark(a,'text');progress.mark(b,'tool');progress.forget(a);active.delete(b)
 expect(tick(1500)).toBe(1)
 progress.mark(a,'text');a.finalizing=true
 expect(tick(2000)).toBe(1)
})
test('thumbnail cache evicts by recency, byte budget and capacity and releases on idle',async()=>{
 const image=n=>({bytes:new Uint8Array(n)})
 const c=thumbnailCache({idle:25,limit:10,capacity:2})
 c.set('a',image(3));c.set('b',image(2));c.get('a');c.set('c',image(1))
 expect(c.get('b')).toBeUndefined();expect(c.bytes).toBe(4)
 c.set('c',image(9));expect(c.get('a')).toBeUndefined()
 c.set('huge',image(11));expect(c.bytes).toBe(9)
 await new Promise(resolve=>setTimeout(resolve,65))
 expect(c.size).toBe(0);expect(c.bytes).toBe(0)
 c.set('z',image(3));c.clear();expect(c.get('z')).toBeUndefined()
})
test('parser borrows an exact private snapshot, never pooled slices or default caller buffers',()=>{
 const owned=Buffer.alloc(16*1024*1024,19)
 expect(parserBytes(owned,true).buffer).toBe(owned.buffer)
 const part=owned.subarray(2,4096),copy=parserBytes(part,true)
 expect(copy.buffer.byteLength).toBe(part.length)
 expect(copy.buffer).not.toBe(part.buffer)
 const external=new Uint8Array([1,2]),snapshot=parserBytes(external)
 external.fill(0);expect([...snapshot]).toEqual([1,2])
})
