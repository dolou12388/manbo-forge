import {test,expect} from 'bun:test'
import {REASONING_EFFORTS,isReasoningEffort,applyWireReasoningEffort} from './reasoning-effort.mjs'

test('wire vocabulary does not normalize or coerce arbitrary values',()=>{
 expect(REASONING_EFFORTS).toEqual(['none','minimal','low','medium','high','xhigh'])
 for(const value of [...REASONING_EFFORTS])expect(isReasoningEffort(value)).toBe(true)
 for(const value of ['default','',null,'ultra','MEDIUM',' high',['xhigh'],{effort:'low'},false])expect(isReasoningEffort(value)).toBe(false)
 expect(Object.isFrozen(REASONING_EFFORTS)).toBe(true)
})
test('default and internal compaction cannot inherit a provider or prior step effort',()=>{
 const payload={model:'synthetic',messages:[],reasoning_effort:'high'}
 expect(applyWireReasoningEffort(payload,'primary',undefined)).toBe(true)
 expect(payload).toEqual({model:'synthetic',messages:[]})
 expect(applyWireReasoningEffort(payload,'primary',undefined)).toBe(false)
 for(const choice of REASONING_EFFORTS){
  expect(applyWireReasoningEffort(payload,'primary',choice)).toBe(true)
  expect(payload.reasoning_effort).toBe(choice)
  expect(applyWireReasoningEffort(payload,'primary',choice)).toBe(false)
  expect(applyWireReasoningEffort(payload,'compaction',choice)).toBe(true)
  expect(payload).toEqual({model:'synthetic',messages:[]})
 }
})
test('invalid foreground effort fails closed rather than rewriting to default',()=>{
 const payload={messages:[],tools:[],stream:true}
 expect(()=>applyWireReasoningEffort(payload,'primary','ultra')).toThrow()
 expect(payload).toEqual({messages:[],tools:[],stream:true})
})
