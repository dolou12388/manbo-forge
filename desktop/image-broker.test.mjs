import {test,expect} from 'bun:test'
import {createImageBroker,imageScope,recoverImageScopes} from './image-broker.mjs'
const id='f'.repeat(64),ref={id,kind:'image',mime:'image/png',rawBytes:2,bytes:2,width:2,height:2}
function setup(){
 const s={id:'A',messages:[],model:'m'},b={id:'B',messages:[],model:'m'},db={key:'test',profile:'user-1',models:['m'],active:'A',sessions:[s,b],projects:[]}
 const actions=[],box={save:true},vault={import:async()=>ref,preview:async()=>({mime:'image/png',bytes:new Uint8Array([2])}),discard:async(_,refs)=>actions.push(refs)}
 const api=createImageBroker({db:()=>db,vault,save:async()=>box.save,notify(){},unavailable:()=>false})
 return {s,b,db,actions,box,vault,api}
}
const raw={mime:'image/png',bytes:new Uint8Array([2,3])}
test('bound async completion returns original session; navigation stays independent',async()=>{
 const {api,s,b,db,vault}=setup();let go;vault.import=()=>new Promise(r=>{go=r})
 const pending=api.perform('import','A',raw);db.active='B';go(ref);await pending
 expect(s.imageDraft).toEqual([ref]);expect(b.imageDraft).toBeUndefined()
 await expect(api.perform('preview','B',{id,full:false})).rejects.toThrow()
 await expect(api.perform('preview','A',{id,full:true})).rejects.toThrow()
})
test('account change before completion cannot introduce a foreign ref',async()=>{
 const {api,db,s,vault,actions}=setup();let go;vault.import=()=>new Promise(r=>{go=r})
 const p=api.perform('import','A',raw);db.profile='user-2';go(ref)
 await expect(p).rejects.toThrow();expect(s.imageDraft).toBeUndefined();expect(actions).toEqual([[ref]])
})
test('history references survive removing drafts; explicit reuse only, no cross-message claims',async()=>{
 const {api,s,actions}=setup();await api.perform('import','A',raw);s.messages=[{role:'user',turnId:'X',attachments:[ref]}]
 await api.perform('draft','A',[]);expect(actions.flat()).toEqual([])
 await expect(api.perform('reuse','A',{turnId:'other',id})).rejects.toThrow()
 await api.perform('reuse','A',{turnId:'X',id});expect(s.imageDraft).toEqual([ref]);expect(s.messages).toHaveLength(1)
 await expect(api.perform('draft','A',[id,id])).rejects.toThrow()
})
test('failed commit keeps previous draft; forged URLs and path fields are never opened',async()=>{
 const {api,s,box,vault,actions}=setup();box.save=false
 await expect(api.perform('import','A',raw)).rejects.toThrow();expect(s.imageDraft||[]).toEqual([]);expect(actions.flat()).toEqual([ref])
 let calls=0;vault.import=async()=>{calls++;return ref}
 for(const v of [{path:'x.png'}, {...raw,url:'https://example.org/p.png'}, {bytes:'data:image/png;base64,fixture'}])await expect(api.perform('import','A',v)).rejects.toThrow()
 expect(calls).toBe(0)
})
test('GC derives owners from all active and archived profiles, drops only vanished ledger scopes',async()=>{
 const {db,s,b}=setup();b.archived=true;b.imageDraft=[ref]
 const other={id:'other',messages:[{role:'user',attachments:[ref]}]}
 db.profiles={C:{sessions:[other]}}
 const absent=imageScope('user-1',{id:'gone'})
 db.imageScopeLedger=[absent,imageScope('C',other)]
 const calls=[]
 expect(await recoverImageScopes(db,{sweep:async(scope,refs)=>calls.push([scope,refs.length])})).toBe(true)
 expect(calls).toContainEqual([absent,0]);expect(calls).toContainEqual([imageScope('C',other),1]);expect(calls).toContainEqual([imageScope('user-1',b),1]);expect(db.imageScopeLedger).not.toContain(absent)
})
test('explicit screenshot confirmation cannot outlive its exact scope, even after a switch back',async()=>{
 const {api,db,s,b,vault,actions}=setup();let finish;let epoch=4
 vault.import=()=>new Promise(resolve=>{finish=resolve})
 const pending=api.perform('import','A',raw,()=>db.active==='A'&&epoch===4)
 db.active='B';epoch++;db.active='A';epoch++;finish(ref)
 await expect(pending).rejects.toThrow()
 expect(actions).toEqual([[ref]]);expect(s.imageDraft).toBeUndefined();expect(b.imageDraft).toBeUndefined()
})
