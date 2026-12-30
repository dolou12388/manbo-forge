import {describe,expect,test} from 'bun:test'
import {stableSystemPolicy,ordinaryAction,commonPolicy,guidancePolicy,actionPolicy,codingPolicy,deliveryPolicy,attachmentPolicy,skillsPolicy,type PromptMode} from './system-prompt'
describe('Forge-owned prompt layers',()=>{
 const full=new Set(['edit_file','write_file','run_terminal','list_skills','load_skill'])
 test('stable, compact and independent of per-task strings or access data',()=>{
   const mode={type:'run' as const}
   const a=stableSystemPolicy(mode,full,true)
   expect(a).toEqual([guidancePolicy,commonPolicy,actionPolicy,codingPolicy,deliveryPolicy,attachmentPolicy,skillsPolicy])
   expect(stableSystemPolicy({...mode},new Set(full),true)).toEqual(a)
   expect(a.join(' ').length).toBeLessThan(6000)
   expect(commonPolicy).toContain('never pretend')
   expect(actionPolicy).toContain('never bypass')
   expect(actionPolicy).toContain('advice-only')
   expect(actionPolicy).toContain('known unexecuted read-only failure')
   expect(actionPolicy).toContain('correct the parameters and retry at most once')
   expect(actionPolicy).toContain('Continue independent authorized work')
   expect(actionPolicy).toContain('completed, uncertain, billable or deployment operations')
   expect(actionPolicy).toContain('Do not automatically resume after Stop')
   expect(deliveryPolicy).toContain('outputFiles')
   expect(deliveryPolicy).toContain('Do not emit sandbox:')
   expect(deliveryPolicy).toContain('unchanged pre-existing file')
   expect(deliveryPolicy).toContain('confirmed host receipts')
 })
 test('scope-specific instructions never promise non-mounted capabilities',()=>{
   expect(stableSystemPolicy({type:'run'},new Set(['web_search'])).slice(2)).toEqual([actionPolicy])
   expect(stableSystemPolicy({type:'run'},new Set(['list_skills'])).slice(2)).toEqual([actionPolicy])
   expect(stableSystemPolicy({type:'run'},new Set(['list_skills','load_skill'])).slice(2)).toEqual([actionPolicy,skillsPolicy])
 })
 test('restricted modes omit action, editing, deliverable and attachment behavior',()=>{
   const modes:PromptMode[]=[{type:'compact'},{type:'run',assistant:true},{type:'run',scheduled:true},{type:'run',backgroundEvent:{}},{type:'run',graphResume:true}]
   for(const mode of modes){
     expect(ordinaryAction(mode)).toBe(false)
     expect(stableSystemPolicy(mode,new Set(),true)).toEqual([guidancePolicy,commonPolicy])
   }
 })
})

test('workspace document policy is available only for the mounted direct read capability',()=>{
  const mounted=new Set(['read_document'])
  expect(stableSystemPolicy({type:'run'},mounted).join(' ')).toContain('use read_document before any terminal unpacking')
  for(const mode of [{type:'compact'},{type:'run',assistant:true},{type:'run',scheduled:true},{type:'run',graphResume:true},{type:'run',backgroundEvent:{}}] as PromptMode[])
    expect(stableSystemPolicy(mode,mounted).join(' ')).not.toContain('use read_document')
})