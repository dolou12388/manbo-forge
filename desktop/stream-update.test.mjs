import {test,expect} from 'bun:test'
import {streamUpdate,acceptUpdate} from './stream-update.mjs'
const old={role:'user',text:'hello'}
const running={role:'assistant',runState:'running',turnId:'turn',tools:[{phase:'executing'}],text:'old'}
const base={logged:true,rendererScope:'A',active:'a',revision:14,sessions:[{id:'a',messages:[old,running]},{id:'b',messages:[]}]}
const packet=streamUpdate(14,'A','a',1,{...running,text:'new',thinking:'notes',modelUsage:{reports:1},privateField:'private'}, {totalTokens:20})
test('answer progress preserves immutable history and does not replace host-owned approvals or tools',()=>{
 const next=acceptUpdate(base,{...packet,tools:[],approval:true})
 expect(next.sessions[0].messages[1]).toMatchObject({text:'new',thinking:'notes',tools:running.tools})
 expect(next.sessions[0].messages[0]).toBe(old)
 expect(next.sessions[1]).toBe(base.sessions[1])
 expect(next.approval).toBeUndefined()
 expect(next.turnMetrics.totalTokens).toBe(20)
 expect(base.sessions[0].messages[1].text).toBe('old')
 expect(JSON.stringify(packet)).not.toMatch(/private|executing|hello/)
 expect(acceptUpdate(next,packet)).toBe(next)
 expect(acceptUpdate(next,base)).toBe(next)
})
test('first packet, missed revision, wrong owner, session, index, completed turn and changed turn require a snapshot',()=>{
 expect(acceptUpdate(undefined,packet)).toBeNull()
 for(const v of [{rendererScope:'B'},{active:'b'},{index:0},{turnId:'other'},{base:15,revision:16}])
   expect(acceptUpdate(base,{...packet,...v})).toBeNull()
 expect(acceptUpdate({...base,logged:false},packet)).toBeNull()
 expect(acceptUpdate({...base,sessions:[{id:'a',messages:[old,{...running,runState:'succeeded'}]}]},packet)).toBeNull()
})
