import {describe,test,expect} from 'bun:test'
import {readContextErrorJSON,boundWireOutput,primaryStepPolicy,collapseRepeatedReads,compactionInstruction,contextPolicy,compactionConfig,safeContextUsage,evaluateCompaction,compactionIDs,memoryReference,contextWireAdmission} from './context-native'
const policy={limit:24000,input:21000,output:3000,source:'gateway' as const,autoCompact:true}
test('automatic summaries retain user corrections and task identities',()=>{
 const text=compactionInstruction()
 expect(text).toContain('latest explicit user corrections')
 expect(text).toContain('pending task IDs')
})
describe('P69 context native admission',()=>{
 test('uses exact admitted policy and no background calls',()=>{
  expect(contextPolicy(policy)).toEqual(policy)
  expect(contextPolicy(undefined)).toMatchObject({limit:260096,input:256000,output:4096,source:'local',autoCompact:false})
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

test('only duplicate large reads with identical tool name and arguments fold on the wire',()=>{
 const text='abc'.repeat(1000)
 const pair=(id:string,name:string,args:string,content=text)=>[{role:'assistant',tool_calls:[{id,function:{name,arguments:args}}]},{role:'tool',tool_call_id:id,content}]
 const rows=[...pair('1','read_file','a'),...pair('2','read_file','b'),...pair('3','read_file','a',text+'!'),...pair('4','run_terminal','a'),...pair('5','read_file','a')]
 const copy=structuredClone(rows)
 expect(collapseRepeatedReads(copy)).toBe(1)
 expect(copy[1]).toMatchObject({role:'tool',tool_call_id:'1'})
 expect(copy[1].content).toContain('完全一致')
 expect(copy.slice(2)).toEqual(rows.slice(2))
 expect(rows[1].content).toBe(text)
 expect(collapseRepeatedReads(copy)).toBe(0)
})
test('primary turns continue independently with bounded verification and a final answer',()=>{
 expect(primaryStepPolicy(0,12)).toContain('authorized independent')
 expect(primaryStepPolicy(9,12)).toContain('essential verification')
 expect(primaryStepPolicy(11,12)).toContain('Do not call tools')
})

test('large windows reserve 10%, retain <=15K recent, medium/small windows scale, summary never runs concurrently',()=>{
 expect(compactionConfig({...policy,input:256000},true)).toEqual({auto:true,background:false,buffer:25600,keep:{tokens:15000}})
 expect(compactionConfig({...policy,input:2048},true)).toMatchObject({buffer:308,keep:{tokens:435}})
})
test('wire output guard supplies missing cap, honors lower SDK caps and rejects invalid or conflicting overrequests',()=>{
 for(const [body,cap,result] of [[{},32768,{max_tokens:32768}],[{max_tokens:131072},32768,{max_tokens:32768}],[{max_completion_tokens:1024},8192,{max_completion_tokens:1024}],[{max_tokens:32,max_completion_tokens:300},4000,{max_completion_tokens:32}]] as const){
  const next={...body};boundWireOutput(next,cap);expect(next).toEqual(result)
 }
 for(const n of [0,NaN,null,-1,{}])expect(()=>boundWireOutput({max_tokens:n},4096)).toThrow()
})

test('reactive rejection is one summary then one resumed primary, never replay original before summary',()=>{
 const state=contextWireAdmission('n',false,true)
 expect(state.admit('n:primary')).toBe('primary')
 expect(state.rejectPrimary()).toBe(true)
 expect(state.admit('n:compaction')).toBe('compaction')
 expect(state.admit('n:primary')).toBe('primary')
 expect(state.recovery).toBe('resumed')
 expect(state.rejectPrimary()).toBe(false)
 expect(state.admit('n:compaction')).toBeUndefined()
 const before=contextWireAdmission('n',false,true)
 before.admit('n:compaction');expect(before.rejectPrimary()).toBe(false)
 const duplicate=contextWireAdmission('n',false,true);duplicate.rejectPrimary();expect(duplicate.admit('n:primary')).toBeUndefined()
})
test('read only a bounded HTTP 400 JSON clone, preserving SDK original response',async()=>{
 const rejection={error:{code:'context_length_exceeded'}}
 const real=Response.json(rejection,{status:400})
 expect(await readContextErrorJSON(real)).toEqual(rejection)
 expect(await real.json()).toEqual(rejection)
 expect(await readContextErrorJSON(Response.json(rejection,{status:413}))).toBeNull()
 expect(await readContextErrorJSON(new Response(JSON.stringify(rejection),{status:400,headers:{'content-type':'text/event-stream'}}))).toBeNull()
 expect(await readContextErrorJSON(Response.json({error:{message:'x'.repeat(70000)}},{status:400}))).toBeNull()
})
