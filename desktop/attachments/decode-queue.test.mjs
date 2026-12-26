import {test,expect} from 'bun:test'
import {createImageDecodeQueue} from './decode-queue.mjs'
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const input=n=>({clean:Buffer.alloc(n)})
const tick=()=>Promise.resolve()
test('one active renderer; cancel waiting immediately releases bytes/slot and never decodes it',async()=>{
 const hold=defer(),calls=[]
 const q=createImageDecodeQueue((info,mime,{signal})=>{calls.push({n:info.clean.length,signal});return info.clean.length===5?hold.promise:Promise.resolve(info.clean.length)},{limit:2,bytesLimit:10,inputLimit:10})
 const a=q.run(input(5),'image/png'),ctl=new AbortController(),b=q.run(input(4),'image/webp',{signal:ctl.signal})
 const stopped=b.catch(e=>e.message)
 await tick();expect(calls.length).toBe(1);expect(q.view()).toMatchObject({active:true,queued:2,held:9})
 await expect(q.run(input(1),'image/jpeg')).rejects.toThrow('队列')
 ctl.abort();expect(await stopped).toContain('取消');expect(q.view()).toMatchObject({queued:1,held:5})
 const c=q.run(input(4),'image/jpeg');await tick();expect(calls.length).toBe(1)
 hold.resolve(5);expect(await a).toBe(5);expect(await c).toBe(4);expect(calls.map(x=>x.n)).toEqual([5,4]);expect(q.view()).toMatchObject({active:false,queued:0,held:0})
})
test('active abort cannot release next decoder until old renderer has settled; no lost release',async()=>{
 const hold=defer(),calls=[],ctl=new AbortController()
 const q=createImageDecodeQueue((info,mime,{signal})=>{calls.push({n:info.clean.length,signal});return calls.length===1?hold.promise:Promise.resolve('next')})
 const a=q.run(input(5),'image/png',{signal:ctl.signal}).catch(e=>e.message),b=q.run(input(7),'image/jpeg')
 await tick();ctl.abort();expect(calls[0].signal.aborted).toBe(true);expect(q.view()).toMatchObject({active:true,queued:2,held:12})
 await tick();expect(calls.length).toBe(1)
 hold.resolve('old');expect(await a).toContain('取消');expect(await b).toBe('next');expect(q.view()).toMatchObject({held:0,queued:0})
})
test('shutdown cancels queued entries and active decode, refuses future jobs and never starts pending input',async()=>{
 const hold=defer(),calls=[]
 const q=createImageDecodeQueue((info,mime,{signal})=>{calls.push(signal);return hold.promise})
 const a=q.run(input(3),'image/png').catch(e=>e.message),b=q.run(input(4),'image/webp').catch(e=>e.message)
 await tick();q.close();expect(await b).toContain('取消');expect(q.view()).toMatchObject({closed:true,active:true,queued:1,held:3})
 expect(calls[0].aborted).toBe(true);await expect(q.run(input(1),'image/png')).rejects.toThrow('取消')
 hold.reject(Error('closed'));await a;expect(q.view()).toMatchObject({active:false,closed:true,queued:0,held:0});expect(calls.length).toBe(1)
})
