import {describe,it,expect} from 'bun:test'
import {createComputerRuntime} from './computer-runtime.mjs'
const target={kind:'notepad',hwnd:'18',birth:'628000011221233221',pid:515,cls:'Notepad'}
const observed={snapshot:'docfingerprint',controls:[{key:'native:23',label:'文档编辑区',role:'document',actions:['type','scroll']},{key:'number',label:'结果',role:'result',actions:[]}]}
const make=(fn,now)=>{const requests=[];const rt=createComputerRuntime({now,invoke:async function(req,signal){requests.push(req);if(fn){const res=await fn(req,signal);if(res!==undefined)return res}return req.action==='list'?[target]:req.action==='observe'?observed:{performed:true}}});return {rt,requests}}
const owner='owner/account/session'
async function choose(rt,o=owner){const arr=await rt.list({owner:o});return rt.select({owner:o,targetId:arr[0].id})}
async function observe(rt,o=owner){return rt.execute(rt.prepare({owner:o,action:'observe'}),{approved:true})}
describe('selected-window Computer Use broker',()=>{
 it('manual UI returns opaque scoped picker candidates, never native handles, titles or filename',async()=>{
   const {rt}=make(req=>req.action==='list'?[target,{...target,hwnd:'19',secret:'PRIVATE'},{...target,kind:'terminal'},{}]:undefined)
   expect(rt.status({owner:''}).selected).toBe(false)
   const [a,b]=await rt.list({owner});expect(a.label).toBe('记事本 · 窗口 1');expect(b.label).toBe('记事本 · 窗口 2');expect(a.id).not.toBe(b.id)
   expect(Object.keys(a).sort()).toEqual(['app','id','label']);expect(()=>rt.select({owner:'another',targetId:a.id})).toThrow()
   expect(()=>rt.prepare({owner:'another',action:'observe'})).toThrow()
   expect(rt.select({owner,targetId:a.id}).target).toEqual(a);expect(()=>rt.select({owner,targetId:a.id})).toThrow()
 })
 it('exact approval is one-shot, covers the original input and never accepts forged/cross-broker plans',async()=>{
   const {rt,requests}=make();await choose(rt)
   const p=rt.prepare({owner,action:'observe'});await expect(rt.execute(p,{approved:false})).rejects.toThrow()
   await expect(rt.execute(p,{approved:true})).rejects.toThrow();await expect(rt.execute({summary:p.summary},{approved:true})).rejects.toThrow()
   const snap=await observe(rt);expect(snap.controls[0].ref).toBeTruthy();expect(snap.controls[1].ref).toBeUndefined();expect(JSON.stringify(snap)).not.toContain('docfingerprint')
   const args={owner,action:'type',ref:snap.controls[0].ref,text:'你好 Test!'};const plan=rt.prepare(args);args.text='changed'
   expect(plan.summary.detail).toContain('你好 Test!');expect(plan.summary.detail).toContain('记事本')
   await expect(make().rt.execute(plan,{approved:true})).rejects.toThrow()
   expect(await rt.execute(plan,{approved:true})).toEqual({performed:true,action:'type'})
   expect(requests.at(-1).text).toBe('你好 Test!');expect(requests.at(-1).key).toBe('native:23');expect(requests.at(-1).snapshot).toBe('docfingerprint')
   expect(()=>rt.prepare(args)).toThrow()
 })
 it('denies raw handles, coordinates, shortcuts, unknown actions, action mismatch and invalid references',async()=>{
   const {rt}=make();await choose(rt);const {controls:[{ref}]}=await observe(rt)
   for(const input of [{action:'observe',hwnd:42},{action:'keyboard'},{action:'type',ref,text:'a\rb'},{action:'type',ref,text:'a\0b'},{action:'type',ref,text:'x'.repeat(513)},{action:'click',ref},{action:'scroll',ref,direction:'next'},{action:'scroll',ref:'no',direction:'up'},{action:'observe',approved:true},{action:'observe',owner:'bogus'}])expect(()=>rt.prepare({owner,...input})).toThrow()
 })
 it('stale references, picker candidates and plans expire; clearAll revokes even pending approvals',async()=>{
   let n=1000;const {rt}=make(null,()=>n);const [a]=await rt.list({owner});n+=60001;expect(()=>rt.select({owner,targetId:a.id})).toThrow()
   await choose(rt);const {controls:[{ref}]}=await observe(rt);const plan=rt.prepare({owner,action:'scroll',ref,direction:'down'})
   n+=120001;await expect(rt.execute(plan,{approved:true})).rejects.toThrow()
   const other=rt.prepare({owner,action:'observe'});rt.clearAll();expect(rt.status({owner}).selected).toBe(false)
   await expect(rt.execute(other,{approved:true})).rejects.toThrow()
 })
 it('fresh observation invalidates old approvals even when the same named control returns',async()=>{
   const {rt}=make();await choose(rt);const {controls:[{ref}]}=await observe(rt)
   const a=rt.prepare({owner,action:'type',ref,text:'first'});await observe(rt)
   await expect(rt.execute(a,{approved:true})).rejects.toThrow()
 })
 it('failed native revalidation consumes the plan and clears refs; no silent retry',async()=>{
   const {rt,requests}=make(req=>{if(req.action==='scroll')throw Error('STALE')});await choose(rt);const {controls:[{ref}]}=await observe(rt)
   const p=rt.prepare({owner,action:'scroll',ref,direction:'up'});await expect(rt.execute(p,{approved:true})).rejects.toThrow('STALE')
   await expect(rt.execute(p,{approved:true})).rejects.toThrow();expect(()=>rt.prepare({owner,action:'scroll',ref,direction:'down'})).toThrow()
   expect(requests.filter(r=>r.action==='scroll')).toHaveLength(1)
 })
 it('revocation during a native operation propagates abort and prevents late responses from restoring controls',async()=>{
   let started,wake;const didStart=new Promise(ok=>started=ok)
   const {rt}=make(async(req,signal)=>{if(req.action==='observe'){started();await new Promise(ok=>wake=ok);expect(signal.aborted).toBe(true);return observed}})
   await choose(rt);const pending=observe(rt);await didStart;expect(rt.status({owner}).busy).toBe(true)
   rt.clear({owner});wake();await expect(pending).rejects.toThrow();expect(rt.status({owner}).busy).toBe(false);expect(rt.status({owner}).selected).toBe(false)
 })
 it('rejects overlap across account/session scopes and pre-aborted dispatch',async()=>{
   let started,wake;const didStart=new Promise(ok=>started=ok)
   const {rt}=make(async(req)=>{if(req.action==='observe'){started();await new Promise(ok=>wake=ok);return observed}})
   await choose(rt);await choose(rt,'other');const pending=observe(rt);await didStart
   await expect(observe(rt,'other')).rejects.toThrow('已有');wake();await pending
   const c=new AbortController();c.abort();await expect(rt.execute(rt.prepare({owner,action:'observe'}),{approved:true,signal:c.signal})).rejects.toThrow()
 })
})
