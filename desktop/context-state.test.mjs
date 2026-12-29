import {expect,test} from 'bun:test'
import {createHash,randomUUID} from 'node:crypto'
import {contextPolicy,setAutoContextPreference,refreshContextCapabilities,workerContextPolicy,CAPACITY_TTL} from './models/context-policy.mjs'
import {safeContextUsage,contextView,recordCompaction,normalizeContextSessions,verifyNativeCompaction,newCompactionCount,nativeCompactionProviderUsage} from './context-state.mjs'
const key='synthetic-context-key',profile='key-'+createHash('sha256').update(key).digest('hex'),now=Date.now()
const make=()=>{const s={id:'abc',model:'m',messages:[{role:'user',text:'hello'},{role:'assistant',runState:'succeeded'}],native:{data:{messages:[{type:'user'}]}},recovery:[]};return {s,db:{profile,key,models:['m','n'],sessions:[s],profiles:{}}}}
function usage(db,s){const p=contextPolicy(db,s.model);return {model:s.model,limit:p.limit,input:p.input,output:p.output,used:100,source:'estimated',providerInput:89,providerOutput:11,at:now}}
test('display native estimate vs reported request usage, reject bad shape and stale model',()=>{
  const {s,db}=make()
  expect(contextView(db,s)).toMatchObject({used:null,knownWindow:false,canCompact:true,autoCompact:true})
  s.contextUsage=usage(db,s)
  expect(contextView(db,s)).toMatchObject({used:100,usageSource:'sdk-estimate',providerInput:89,providerOutput:11})
  expect(safeContextUsage({...s.contextUsage,used:-1},s.model)).toBeNull()
  expect(safeContextUsage({...s.contextUsage,raw:'secret'},s.model)).not.toHaveProperty('raw')
  const rev=contextView(db,s).revision;s.model='n'
  expect(contextView(db,s)).toMatchObject({used:null,usageSource:'unknown'})
  expect(contextView(db,s).revision).not.toBe(rev)
})
test('manual and auto compaction records capped, interrupted crash preserves snapshot and pauses automatic retries',()=>{
  const {s,db}=make();setAutoContextPreference(db,true)
  const native=s.native
  for(let i=0;i<15;i++)recordCompaction(s,{runId:randomUUID(),reason:'manual',outcome:'succeeded',model:'m',startedAt:now,finishedAt:now})
  expect(s.contextHistory).toHaveLength(12)
  const id=randomUUID();recordCompaction(s,{runId:id,reason:'auto',outcome:'running',model:'m',startedAt:now})
  expect(normalizeContextSessions(db,now+10)).toBe(true)
  expect(s.native).toBe(native)
  expect(s.contextCompaction).toMatchObject({runId:id,outcome:'interrupted',reason:'auto'})
  expect(contextView(db,s)).toMatchObject({hold:true,autoCompact:true,effectiveAuto:false})
  expect(normalizeContextSessions(db,now+20)).toBe(false)
})
test('ambiguous automatically authorized crash holds before ordinary run migration, recovery blocks manual',()=>{
  const {s,db}=make()
  s.messages.push({role:'assistant',runState:'running',contextAutoAllowed:true})
  expect(normalizeContextSessions(db)).toBe(true)
  expect(s.contextAutoHold).toBe(true)
  s.recovery=['unknown']
  expect(contextView(db,s)).toMatchObject({canCompact:false})
})

test('native summary proof is exact new completed record on same session and authorized model',()=>{
  const old={info:{id:'native'},messages:[{type:'user',id:'u'},{type:'compaction',id:'old'}]}
  const summary={type:'compaction',id:'new',status:'completed',reason:'manual',model:{id:'m',providerID:'manbo'},summary:'reviewed'}
  const result={info:old.info,messages:[...old.messages,summary]}
  expect(verifyNativeCompaction(old,result,'m','manual')).toBe(true)
  expect(newCompactionCount(old,result)).toBe(1)
  expect(verifyNativeCompaction(old,result,'n','manual')).toBe(false)
  expect(verifyNativeCompaction(old,result,'m','auto')).toBe(false)
  expect(verifyNativeCompaction(old,{...result,info:{id:'other'}},'m','manual')).toBe(false)
  expect(verifyNativeCompaction(old,{...result,messages:[...result.messages,{...summary,id:'duplicate'}]},'m','manual')).toBe(false)
  expect(verifyNativeCompaction(old,{...result,messages:[...old.messages,{...summary,status:'failed'}]},'m','manual')).toBe(false)
})

test('unknown latest provider receipt does not relabel prior measured tokens; compact receipt uses genuine native tokens',()=>{
  const {s,db}=make();s.contextUsage=usage(db,s);s.contextLastAttempt=null
  expect(contextView(db,s).providerInput).toBeUndefined()
  expect(contextView(db,s).used).toBe(100)
  const old={info:{id:'native'},messages:[{type:'user',id:'u'}]}
  const row={type:'compaction',id:'summary',status:'completed',reason:'manual',model:{id:'m',providerID:'manbo'},summary:'retained',tokens:{input:50,output:12,cache:{read:10,write:5}}}
  const after={info:old.info,messages:[...old.messages,row]}
  expect(nativeCompactionProviderUsage(old,after,'m','manual')).toEqual({providerInput:65,providerOutput:12,providerKind:'compaction'})
  expect(nativeCompactionProviderUsage(old,{...after,messages:[...old.messages,{...row,tokens:undefined}]},'m','manual')).toBeNull()
})

test('an input-only model limit change invalidates the previous threshold and usage',()=>{
 const {db,s}=make(),p=contextPolicy(db,s.model)
 const raw={...usage(db,s),input:p.input-1024,trigger:p.input-2048}
 s.contextUsage=raw
 expect(contextView(db,s).used).toBeNull()
 expect(contextView(db,s).trigger).toBeUndefined()
 expect(safeContextUsage({...raw,input:p.input,trigger:p.input+1},s.model,p)).not.toHaveProperty('trigger')
})

test('an old Chat context measurement is not reused as a Responses measurement with identical numeric caps',()=>{
 const {db,s}=make();s.contextUsage=usage(db,s)
 db.protocolPreferences={[db.profile]:'responses'}
 expect(contextView(db,s)).toMatchObject({used:null,usageSource:'unknown',capacityProtocol:'responses',knownWindow:false})
 s.contextUsage={...usage(db,s),capacityProtocol:'responses',estimatedTotal:82}
 expect(contextView(db,s)).toMatchObject({estimatedTotal:82,providerInput:89,used:100})
})

test('active admitted route stays pinned while the cache ages; not after completion, credential or protocol switch',()=>{
 const {db,s}=make()
 refreshContextCapabilities(db,[{id:'m',context_window:128000,max_input_tokens:120000,max_output_tokens:8192}],db.models,[],1)
 const worker=workerContextPolicy(db,'m'),job={contextPolicy:worker}
 const genuine=usage(db,s);s.contextUsage=genuine
 db.modelContextFacts.checkedAt-=CAPACITY_TTL+1
 expect(contextView(db,s,job)).toMatchObject({limit:128000,knownWindow:true,used:100})
 expect(contextView(db,s)).toMatchObject({limit:260096,knownWindow:false,used:null})
 db.protocolPreferences={[db.profile]:'responses'}
 expect(contextView(db,s,job).knownWindow).toBe(false)
 delete db.protocolPreferences;db.key='different';expect(contextView(db,s,job).knownWindow).toBe(false)
 expect(JSON.stringify(worker)).not.toContain(db.profile)
})
