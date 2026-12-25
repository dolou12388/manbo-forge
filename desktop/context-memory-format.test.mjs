import {test,expect} from 'bun:test'
import {equalMemorySource,memoryRecordIssue,memorySourceLabel,memorySourceOptions} from './context-memory-format.mjs'
const state={projects:[{id:'p',name:'测试项目'}],sessions:[{id:'a',projectId:'p',title:'任务甲'},{id:'b',projectId:'other',title:'另外项目'}]}
test('source selection only includes exact adjacent successful turn pairs in current project',()=>{
  const session={id:'a',projectId:'p',messages:[
    {role:'user',turnId:'ok',text:'DO_NOT_COPY_PROMPT'},{role:'assistant',turnId:'ok',runState:'succeeded',text:'DO_NOT_COPY_ANSWER'},
    {role:'user',turnId:'bad'},{role:'assistant',turnId:'bad',runState:'failed'},
    {role:'user',turnId:'duplicate'},{role:'assistant',turnId:'duplicate',runState:'succeeded'},{role:'assistant',turnId:'duplicate',runState:'succeeded'},
    {role:'user',turnId:'sched'},{role:'assistant',turnId:'sched',runState:'succeeded',scheduleOutcome:'failed'},
    {role:'user',turnId:'gap'},{role:'assistant',turnId:'other',runState:'succeeded'},{role:'assistant',turnId:'gap',runState:'succeeded'}
  ]}
  const options=memorySourceOptions(session,state)
  expect(options).toHaveLength(1);expect(options[0].source).toEqual({type:'session',sessionId:'a',turnId:'ok'})
  expect(JSON.stringify(options)).not.toContain('DO_NOT_COPY')
  expect(memorySourceOptions({...session,projectId:null},state)).toEqual([])
  expect(memorySourceOptions({...session,recoveryAvailable:true},state)).toEqual([])
  expect(memorySourceOptions({...session,archived:true},state)).toEqual([])
})
test('source labels never expose foreign-project session title or invalid opaque id',()=>{
  expect(memorySourceLabel({type:'manual'},state,'p')).toBe('手动记录')
  expect(memorySourceLabel({type:'session',sessionId:'a',turnId:'ok'},state,'p')).toBe('来源：任务甲')
  expect(memorySourceLabel({type:'session',sessionId:'b',turnId:'secret'},state,'p')).toBe('历史对话')
  expect(memorySourceLabel({type:'session'},state,'p')).toBe('历史对话')
  expect(equalMemorySource({type:'session',sessionId:'a',turnId:'ok'},{type:'session',sessionId:'a',turnId:'ok'})).toBe(true)
  expect(equalMemorySource({type:'manual'},{type:'session',sessionId:'a',turnId:'ok'})).toBe(false)
})
test('explicit memory entry constraints and invalid sources do not become manual automatically',()=>{
  const draft={kind:'decision',title:'决策',content:'文本',source:{type:'manual'}}
  expect(memoryRecordIssue(draft)).toBe('')
  expect(memoryRecordIssue({...draft,kind:'generated'})).not.toBe('')
  expect(memoryRecordIssue({...draft,title:'x'.repeat(81)})).not.toBe('')
  expect(memoryRecordIssue({...draft,content:'x'.repeat(1201)})).not.toBe('')
  expect(memoryRecordIssue({...draft,source:{type:'session'}})).not.toBe('')
  expect(memoryRecordIssue({...draft,source:{type:'session',sessionId:'a',turnId:'ok'}})).toBe('')
})
