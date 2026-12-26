import {test,expect} from 'bun:test'
import {crc32,deflateSync} from 'node:zlib'
import {createCaptureBroker} from './capture-broker.mjs'
import {captureCrop,createCapturePlatform} from './capture-platform.mjs'
function png(){
 const chunk=(s,b)=>{const h=Buffer.alloc(8),c=Buffer.alloc(4);h.writeUInt32BE(b.length);h.write(s,4);c.writeUInt32BE(crc32(Buffer.concat([h.subarray(4),b])));return Buffer.concat([h,b,c])}
 const h=Buffer.alloc(13);h.writeUInt32BE(1);h.writeUInt32BE(1,4);h[8]=8;h[9]=2
 return {bytes:Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.from([0,20,30,80]))),chunk('IEND',Buffer.alloc(0))]),width:1,height:1,mime:'image/png'}
}
const drain=()=>new Promise(r=>setTimeout(r,0))
function rig(opts={}){
 const w={webContents:{mainFrame:{}},isDestroyed:()=>false},state={scope:'a',scopeOther:'b',now:3,calls:0,b:'tab-nav1'}
 const platform={list:async()=>[{kind:'window',id:'window:11:0',label:'Foo\u202e.txt',stamp:'internal-handle'},{kind:'region',id:'screen:3:0',label:'区域'},{kind:'window',id:'window:11:0',label:'dupe'}],take:async(...args)=>{state.calls++;return opts.take?opts.take(...args):png()}}
 const b=createCaptureBroker({parent:()=>w,context:id=>id==='one'?state.scope:id==='other'?state.scopeOther:null,now:()=>state.now,platform,browser:()=>state.b?{id:state.b,capture:opts.browser||(()=>png())}:null})
 const list=()=>b.perform('list','one'),take=(x,i=1)=>b.perform('take','one',{id:x.sources[i].id,ticket:x.ticket})
 return {b,w,state,list,take}
}
test('metadata only, random token, one use, no hidden capture',async()=>{
 const {b,state,list,take}=rig();const x=await list()
 expect(state.calls).toBe(0);expect(x.sources).toHaveLength(3);expect(x.sources[1].label).toBe('Foo .txt')
 expect(JSON.stringify(x)).not.toMatch(/window:11|internal-handle|screen:3|base64|thumbnail|tab-nav1/)
 const result=await take(x);expect(result.bytes).toBeInstanceOf(Uint8Array);expect(result).toMatchObject({width:1,height:1,mime:'image/png'});expect(state.calls).toBe(1)
 await expect(take(x)).rejects.toThrow();const n=await list();expect(n.ticket).not.toBe(x.ticket);expect(n.sources[0].id).not.toBe(x.sources[0].id);b.reset()
})
test('cross-scope/replay/provider arguments/expired/old frame all refused',async()=>{
 const {b,state,w,list,take}=rig();let x=await list();const arg={id:x.sources[1].id,ticket:x.ticket}
 await expect(b.perform('take','other',arg)).rejects.toThrow();await expect(b.perform('take','one',{...arg,path:'x'})).rejects.toThrow()
 state.now+=120000;await expect(take(x)).rejects.toThrow();x=await list();state.scope='new';await expect(take(x)).rejects.toThrow()
 x=await list();w.webContents.mainFrame={};await expect(take(x)).rejects.toThrow();x=await list();await list();await expect(take(x)).rejects.toThrow()
 expect(state.calls).toBe(0);b.reset()
})
test('wrong ID cannot default to active; cancel captures nothing',async()=>{
 const {b,state,list,take}=rig();const x=await list();await expect(b.perform('take','one',{id:'f'.repeat(36),ticket:x.ticket})).rejects.toThrow()
 expect(await b.perform('cancel','one',{ticket:x.ticket})).toEqual({cancelled:true});await expect(take(x)).rejects.toThrow()
 const y=await list();state.b='different-tab';await expect(take(y,0)).rejects.toThrow();expect(state.calls).toBe(0);b.reset()
})
test('cancel/account change in flight cannot deliver stale pixels',async()=>{
 let done,signal;const {b,state,list,take}=rig({take:async(s,p)=>{signal=p.signal;return new Promise(r=>done=r)}})
 const x=await list();const pending=take(x);await drain();await expect(take(x)).rejects.toThrow()
 await b.perform('cancel','one',{ticket:x.ticket});expect(signal.aborted).toBe(true);done(png());await expect(pending).rejects.toThrow()
 const y=await list();const p=take(y);await drain();state.scope='x';done(png());await expect(p).rejects.toThrow();b.reset()
})
test('malformed/tampered image and browser navigation after capture refused',async()=>{
 for(const result of [{...png(),width:2},{...png(),bytes:new Uint8Array([7])},{...png(),mime:'image/svg+xml'}]){
  const {list,take,b}=rig({take:()=>result});await expect(take(await list())).rejects.toThrow();b.reset()
 }
 let done;const {state,list,take,b}=rig({browser:()=>new Promise(r=>done=r)});const p=take(await list(),0);await drain();state.b=null;done(png());await expect(p).rejects.toThrow();b.reset()
})
test('mixed DPI/rotation inward-only pixels and degenerate rect rejection',()=>{
 expect(captureCrop({l:1/3,t:.25,r:2/3,b:.75},{width:1919,height:1079})).toEqual({x:640,y:270,width:639,height:539})
 for(const d of [{width:1920,height:1080},{width:2880,height:1620},{width:2160,height:3840}]){
   expect(captureCrop({l:0,t:0,r:1,b:1},d)).toEqual({x:0,y:0,...d})
   for(const q of [{l:0,t:0,r:.00001,b:.00001},{l:-1,t:0,r:1,b:1},{l:0,t:0,r:NaN,b:1},{l:.5,t:0,r:.5,b:1}])expect(()=>captureCrop(q,d)).toThrow()
 }
})
test('enumerates only 0 px metadata, monitor ID not ordinal, stale window name rejected',async()=>{
 const opts=[],signal=new AbortController().signal,s={id:'screen:1:0',display_id:'514',name:'unused'}
 const p=createCapturePlatform({parent:()=>({isDestroyed:()=>false}),screen:{getAllDisplays:()=>[{id:514,bounds:{x:-1280,y:0,width:1280,height:720},scaleFactor:1.5,rotation:0}]},desktopCapturer:{getSources:async o=>{opts.push(o);return [{...s,id:'screen:2:0',display_id:''},s,{id:'window:35:0',name:'Target'}]}}})
 const {sources:l,missingDisplays}=await p.list({signal});expect(missingDisplays).toBe(true);expect(opts).toEqual([{types:['screen','window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false}])
 expect(l.map(x=>x.kind)).toEqual(['region','window']);expect(l[0].geometry.x).toBe(-1280)
 await expect(p.take({...l[1],stamp:'old title'},{signal})).rejects.toThrow();expect(opts[1].thumbnailSize.width).toBe(0)
})

test('denied desktop listing never blocks separately authorized built-in browser',async()=>{
 const w={webContents:{mainFrame:{}},isDestroyed:()=>false},platform={list:async()=>{throw Error('access denied')}}
 const setup=browsing=>createCaptureBroker({parent:()=>w,context:()=>'/bound',platform,browser:()=>browsing?{id:'ownedTab',capture:()=>png()}:null})
 const b=setup(true);const l=await b.perform('list','s');expect(l.sources.map(s=>s.kind)).toEqual(['browser'])
 const shot=await b.perform('take','s',{id:l.sources[0].id,ticket:l.ticket});expect(shot.mime).toBe('image/png');expect(shot.width).toBe(1);b.reset()
 await expect(setup(false).perform('list','s')).rejects.toThrow('无法列出截图来源')
})

test('strict one-to-one fallback with empty display id; ambiguous multi-screen stays unavailable',async()=>{
 const ds=[{id:234,bounds:{x:0,y:0,width:1280,height:720},scaleFactor:1.5,rotation:0}]
 const mons=[{id:'screen:0:0',display_id:'',name:'arbitrary'}]
 let frameOperations=0
 const p=createCapturePlatform({parent:()=>({isDestroyed:()=>false}),BrowserWindow:class{constructor(){frameOperations++;throw Error('must never start a frame')}},screen:{getAllDisplays:()=>ds},desktopCapturer:{getSources:async()=>mons}})
 const signal=new AbortController().signal
 const a=await p.list({signal});expect(a.missingDisplays).toBe(false);expect(a.sources[0].single).toBe(true);expect(a.sources[0].did).toBe('234')
 ds.push({id:999,bounds:{x:-1707,y:0,width:1707,height:1067},scaleFactor:1.5,rotation:0})
 await expect(p.take(a.sources[0],{signal})).rejects.toThrow('显示设置已变化')
 mons.push({id:'screen:1:0',display_id:'',name:'arbitrary 2'})
 const b=await p.list({signal});expect(b.missingDisplays).toBe(true);expect(b.sources).toEqual([]);expect(frameOperations).toBe(0)
 mons[0].display_id='999';const c=await p.list({signal});expect(c.sources).toHaveLength(1);expect(c.sources[0].did).toBe('999');expect(c.missingDisplays).toBe(true)
 mons[1].display_id='999';expect((await p.list({signal})).sources).toHaveLength(0)
})
