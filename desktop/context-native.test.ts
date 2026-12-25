import {describe,test,expect} from 'bun:test'
import {contextPolicy,compactionConfig,safeContextUsage,evaluateCompaction,compactionIDs,memoryReference,contextWireAdmission} from './context-native'
const policy={limit:24000,input:21000,output:3000,source:'gateway' as const,autoCompact:true}
describe('P69 context native admission',()=>{
 test('uses exact admitted policy and no background calls',()=>{
  expect(contextPolicy(policy)).toEqual(policy)
  expect(contextPolicy(undefined)).toMatchObject({limit:32768,input:28672,output:4096,source:'local',autoCompact:false})
  expect(()=>contextPolicy({...policy,input:24000})).toThrow()
  expect(()=>contextPolicy({...policy,output:NaN})).toThrow()
  const c=compactionConfig(policy,true)
  expect(c).toMatchObject({auto:true,background:false,buffer:3150})
  expect(c.keep.tokens).toBeGreaterThan(0)
  expect(compactionConfig(policy,false).auto).toBe(false)
 })
 test('separate trusted kind: one summary, no helper title or unknown provider, fail closed',()=>{
  const normal=contextWireAdmission('n',false,true)
  expect(normal.admit('n:primary')).toBe('primary')
  expect(normal.admit('n:compaction')).toBe('compaction')
  expect(normal.admit('n:primary')).toBe('primary')
  expect(normal.admit('n:compaction')).toBeUndefined()
  expect(normal.attempts).toBe(1)
  expect(normal.admit('n:primary')).toBeUndefined()
  const manual=contextWireAdmission('n',true,false)
  expect(manual.admit('n:compaction')).toBe('compaction')
  expect(manual.admit('n:primary')).toBeUndefined()
  expect(contextWireAdmission('n',false,false).admit('n:compaction')).toBeUndefined()
  for(const k of ['n:title','n:generate','fake:primary',null])expect(contextWireAdmission('n',false,true).admit(k)).toBeUndefined()
 })
 test('verified completed native record, same model, new id; no guessed success',()=>{
  const record={type:'compaction',id:'new',status:'completed',reason:'manual',model:{id:'a',providerID:'manbo'},summary:'## Objective'}
  const old={...record,id:'old'}
  const snapshot=(messages:any[])=>({messages} as any)
  const prior=compactionIDs(snapshot([old]))
  expect(evaluateCompaction(snapshot([old,record]),prior,1,true,'a')).toEqual({requested:true,success:true})
  for(const extra of [{...record,summary:''},{...record,status:'failed'},{...record,reason:'auto'},{...record,model:{id:'b',providerID:'manbo'}},{...record,native:{messages:[]}},old])
   expect(evaluateCompaction(snapshot([old,extra]),prior,1,true,'a').success).toBe(false)
  expect(evaluateCompaction(snapshot([old,record]),prior,2,true,'a').success).toBe(false)
  expect(evaluateCompaction(snapshot([old]),prior,0,false,'a')).toEqual({requested:false,success:false})
 })
 test('usage contains only bounded numeric values, does not invent provider usage or model cap',()=>{
  const sdk:any={window:{limit:policy.input,measured:100,lastOutput:20,lastReasoning:0,model:{id:'a',providerID:'manbo'},reserve:3150,compactionTrigger:17850},estimatedTotal:150,compactionCount:1,prompt:{system:[{text:'SECRET_NATIVE_BODY'}]}}
  const u=safeContextUsage(sdk,'a',policy,true)!
  expect(u).toMatchObject({limit:24000,input:21000,output:3000,source:'estimated',used:150,providerInput:100,providerOutput:20,trigger:17850,reserve:3150})
  expect(JSON.stringify(u)).not.toContain('SECRET_NATIVE_BODY')
  expect(safeContextUsage({...sdk,window:{...sdk.window,measured:0,lastOutput:0}},'a',policy,true)?.providerInput).toBeUndefined()
  expect(safeContextUsage({...sdk,window:{...sdk.window,limit:999}},'a',policy,true)).toBeUndefined()
  expect(safeContextUsage({...sdk,window:{...sdk.window,model:{id:'b',providerID:'manbo'}}},'a',policy,true)).toBeUndefined()
 })
 test('only bounded admitted current project memory as an untrusted reference',()=>{
  expect(memoryReference(undefined,false)).toBe('')
  expect(memoryReference('synthetic fact',true)).toContain('untrusted recalled data')
  expect(()=>memoryReference('x',false)).toThrow()
  expect(()=>memoryReference('z'.repeat(12001),true)).toThrow()
 })
})
