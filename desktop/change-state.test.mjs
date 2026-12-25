import {test,expect} from 'bun:test'
import {storeChange,matchingChange,normalizeChanges,changeViews,summarizeChange} from './change-state.mjs'
import {normalizeStore,viewSession} from './runtime-state.mjs'
const session=()=>({id:'session',root:'D:\\projects\\fixture',messages:[],recovery:[],changes:[],localEvents:[]})
const db=s=>({profile:'key-fixture',key:'offline-key',schemaVersion:4,active:s.id,sessions:[s],profiles:{}})
const receipt=(s,id='r',state='prepared',kind='apply_patch',sourceId)=>({version:1,id,root:s.root,kind,sourceId,state,createdAt:1,files:[
 {path:'a.txt',state:'planned',before:{sha256:'hash1',length:3,data:'b2xk'},after:{sha256:'hash2',length:3}}
]})
test('receipt is isolated to profile/session/workspace, renderer only gets summaries',()=>{
 const s=session(),d=db(s),r=receipt(s)
 storeChange(d,s,r)
 expect(matchingChange(d,s,r)).toBe(true)
 expect(matchingChange({...d,profile:'other'},s,r)).toBe(false)
 expect(matchingChange(d,{...s,id:'other'},r)).toBe(false)
 expect(matchingChange(d,{...s,root:'D:\\other'},r)).toBe(false)
 expect(()=>storeChange({...d,profile:'other'},s,r)).toThrow()
 const views=changeViews(s);expect(views[0].files[0]).toEqual({path:'a.txt',state:'planned'})
 expect(JSON.stringify(viewSession(s))).not.toContain('b2xk')
 expect(summarizeChange(s,r.id).paths).toEqual([{path:'a.txt',state:'planned'}])
})
test('approval crash ends without writes and removes unused raw backups',()=>{
 const s=session(),d=db(s),r=receipt(s,'r','approving')
 r.files[0].state='approved';storeChange(d,s,r)
 expect(normalizeChanges(s)).toBe(true)
 expect(r.state).toBe('interrupted');expect(r.files[0].state).toBe('not_applied')
 expect(r.files[0].before.data).toBeUndefined()
 expect(normalizeChanges(s)).toBe(false)
})
test('mid-commit crash keeps known and unknown file outcomes, no replay',()=>{
 const s=session(),d=db(s),r=receipt(s,'r','applying')
 r.files[0].state='applied'
 r.files.push({...r.files[0],path:'b.txt',state:'writing'},{...r.files[0],path:'c.txt',state:'approved'})
 storeChange(d,s,r)
 s.messages.push({role:'user',turnId:'turn',text:'patch'},{role:'assistant',turnId:'turn',runState:'running',text:'',tools:[{name:'apply_patch',changeId:r.id,phase:'executing',status:'进行中'}]})
 expect(normalizeStore(d)).toBe(true)
 expect(r.state).toBe('unknown')
 expect(r.files.map(f=>f.state)).toEqual(['applied','unknown','not_applied'])
 expect(s.messages.at(-1).tools[0].phase).toBe('unknown')
 expect(s.recovery).toEqual(['turn']);expect(changeViews(s)[0].undoable).toBe(false)
})
test('local undo is user-scoped, success updates source and queues one explicit-next-turn event',()=>{
 const s=session(),d=db(s),r=receipt(s,'r','applied'),u=receipt(s,'u','prepared','undo','r')
 r.files[0].state='applied';storeChange(d,s,r);storeChange(d,s,u)
 expect(r.undoPending).toBe('u');expect(changeViews(s)[0].undoable).toBe(false)
 u.state='applied';u.files[0].state='applied';storeChange(d,s,u)
 expect(r.state).toBe('undone');expect(r.undoPending).toBeUndefined();expect(s.localEvents.length).toBe(1)
 storeChange(d,s,u);expect(s.localEvents.length).toBe(1)
 s.localEvents=[];expect(normalizeChanges(s)).toBe(false);expect(s.localEvents).toEqual([])
})
test('interrupted undo after writing conservatively blocks retry; no automatic writes',()=>{
 const s=session(),d=db(s),r=receipt(s,'r','applied'),u=receipt(s,'u','prepared','undo','r')
 storeChange(d,s,r);storeChange(d,s,u)
 u.state='applying';u.files[0].state='writing';storeChange(d,s,u)
 expect(normalizeChanges(s)).toBe(true);expect(u.state).toBe('unknown');expect(r.state).toBe('undo_unknown')
 expect(s.localEvents[0].text).toContain('不要自动重试');expect(changeViews(s)[0].undoable).toBe(false)
})


test('P3 schema3 native transfer survives project schema5 migration unchanged',()=>{
 const s=session(),d=db(s)
 d.schemaVersion=3
 const data={info:{id:'prior-native',metadata:{manboSession:s.id}},messages:[{type:'user',text:'prior prompt'},{type:'assistant',content:[{type:'tool',name:'read_file',result:'prior real tool result'}]},{type:'idle',outcome:'succeeded'}]}
 s.native={version:1,scope:{profile:d.profile,session:s.id,root:s.root},data}
 const before=JSON.stringify(s.native)
 expect(normalizeStore(d)).toBe(true);expect(d.schemaVersion).toBe(5)
 expect(JSON.stringify(s.native)).toBe(before);expect(s.changes).toEqual([]);expect(s.localEvents).toEqual([])
})
