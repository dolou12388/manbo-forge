import {test,expect} from 'bun:test'
import {deletePlanMatches,pruneSessionMap,sessionDeletionPlan} from './session-delete-ui.mjs'
const state={sessions:[{id:'active',archived:false},{id:'own1',archived:true},{id:'own2',archived:true,projectId:'p'},{id:'inherited',archived:false,projectId:'p'}],projects:[{id:'p',archived:true}],tasks:[],sessionDeletion:{available:true,revision:'revA',archivedIds:['own1','own2'],archivedCount:2,blockedIds:[],busy:false}}
test('exact captured scope: bulk includes every explicitly archived conversation only',()=>{
  const bulk=sessionDeletionPlan(state,{scope:'archived'})
  expect(bulk).toEqual({payload:{scope:'archived',ids:['own1','own2'],count:2,revision:'revA'},type:'deleteArchivedSessions'})
  expect(sessionDeletionPlan(state,{id:'inherited'})).toEqual({payload:{scope:'session',id:'inherited',count:1,revision:'revA'},type:'deleteSession'})
  expect(deletePlanMatches(bulk,state)).toBeTrue()
  expect(deletePlanMatches(bulk,{...state,sessionDeletion:{...state.sessionDeletion,revision:'revB'}})).toBeFalse()
  expect(sessionDeletionPlan({...state,sessionDeletion:{...state.sessionDeletion,archivedIds:['own1'],archivedCount:1}},{scope:'archived'})).toHaveProperty('reason')
  expect(sessionDeletionPlan({...state,sessionDeletion:{...state.sessionDeletion,archivedIds:['own1','inherited'],archivedCount:2}},{scope:'archived'})).toHaveProperty('reason')
})
test('busy or associated schedule blocks rather than silently omitting or extending deletion',()=>{
  const busy={...state,sessionDeletion:{...state.sessionDeletion,busy:true,blockedReason:'有正在运行的任务'}}
  expect(sessionDeletionPlan(busy,{id:'own1'})).toEqual({reason:'有正在运行的任务'})
  expect(sessionDeletionPlan({...state,tasks:[{id:'active'}]},{scope:'archived'})).toHaveProperty('reason')
  const linked={...state,sessionDeletion:{...state.sessionDeletion,blockedIds:['own1']}}
  expect(sessionDeletionPlan(linked,{id:'own1'}).reason).toMatch(/定时任务/)
  expect(sessionDeletionPlan(linked,{scope:'archived'}).reason).toMatch(/不能跳过/)
  expect(sessionDeletionPlan(linked,{id:'own2'})).toHaveProperty('payload')
  expect(sessionDeletionPlan(state,{id:'unknown'})).toHaveProperty('reason')
})
test('deleted session draft and operation state is forgotten but other IDs stay intact',()=>{
 const drafts={active:'keep draft',own1:'delete me',inherited:'keep protected'}
 const keep=new Set(['active','inherited'])
 expect(pruneSessionMap(drafts,keep)).toEqual({active:'keep draft',inherited:'keep protected'})
 expect(pruneSessionMap({'active:one:group':true,'own1:two:tool:0':true,'inherited:one:group':false},keep,true)).toEqual({'active:one:group':true,'inherited:one:group':false})
 expect(pruneSessionMap(drafts,new Set(Object.keys(drafts)))).toBe(drafts)
})
