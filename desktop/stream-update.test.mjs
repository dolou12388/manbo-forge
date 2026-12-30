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

test('append packets carry only projected suffix, and a missing prefix forces resync',()=>{
 const prefix='已显示的历史内容'.repeat(20)
 const start=acceptUpdate(base,streamUpdate(14,'A','a',1,{...running,text:prefix}))
 const delta=streamUpdate(15,'A','a',1,{...running,text:prefix+'🙂新增'},null,prefix)
 expect(delta.text).toBeUndefined()
 expect(delta.append).toBe('🙂新增')
 expect(JSON.stringify(delta)).not.toContain(prefix)
 const merged=acceptUpdate(start,delta)
 expect(merged.sessions[0].messages[1].text).toBe(prefix+'🙂新增')
 expect(acceptUpdate(merged,delta)).toBe(merged)
 for(const patch of [{offset:0},{offset:undefined},{text:'forged'},{append:42},{turnId:'other'}])
   expect(acceptUpdate(start,{...delta,...patch})).toBeNull()
 const replacement=streamUpdate(15,'A','a',1,{...running,text:'已重新投影'},null,prefix)
 expect(replacement.append).toBeUndefined()
 expect(acceptUpdate(start,replacement).sessions[0].messages[1].text).toBe('已重新投影')
})
test('1000 cumulative progress ticks preserve final text and bound traffic',()=>{
 let state=base,prior,volume=0
 for(let i=0;i<1000;i++){
   const text='中文流式内容🙂'.repeat(i+1)
   const next=streamUpdate(14+i,'A','a',1,{...running,text},null,prior)
   volume+=Buffer.byteLength(JSON.stringify(next))
   state=acceptUpdate(state,next)
   expect(state.sessions[0].messages[1].text).toBe(text)
   prior=text
 }
 expect(volume).toBeLessThan(400000)
 const approval={...state,revision:1015,approval:{id:'pending'}}
 expect(acceptUpdate(approval,streamUpdate(1013,'A','a',1,running))).toBe(approval)
})
