import {test,expect} from 'bun:test'
import {createHash} from 'node:crypto'
import {CAPACITY_TTL,contextCatalogueEligible,freshContextCatalogue,readModelLimits,refreshContextCapabilities,refreshPublicContextCapabilities,contextPolicy,workerContextPolicy,setAutoContextPreference,autoContextPreference} from './context-policy.mjs'
const key='p69-offline-key',profile='key-'+createHash('sha256').update(key).digest('hex')
const fixture=()=>({key,profile,models:['demo-large','demo-small','provider/demo(ultra)']})
test('exact gateway context fields, explicit separate caps and conservative unknown',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-large',context_length:128000,max_input_tokens:120000,max_output_tokens:16000},{id:'demo-small',context_window:8192,max_output_tokens:1024}],db.models,[{model_name:'provider/demo(ultra)',description:'1 million tokens',completion_ratio:10}])
  expect(contextPolicy(db,'demo-large')).toMatchObject({source:'gateway',knownWindow:true,limit:128000,input:112000,output:16000,advertisedOutput:16000,autoCompact:false})
  expect(contextPolicy(db,'demo-small')).toMatchObject({limit:8192,input:7168,output:1024})
  expect(contextPolicy(db,'provider/demo(ultra)')).toMatchObject({source:'local',knownWindow:false,limit:260096,input:256000,output:4096})
  expect(readModelLimits({model_name:'gpt-1m',description:'128K window',max_tokens:999999,context_length:'10000',context_window:1,limit:{context:Infinity}})).toEqual({context:undefined,input:undefined,output:undefined})
})
test('public pricing cannot alter an authorized hard limit or refresh its timestamp',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-large',context_length:128000},{id:'demo-large',context_window:64000}],db.models,[{model_name:'demo-large',contextLimits:{context:256000,output:2048}},{model_name:'demo-small',contextLimits:{context:16000}},{model_name:'Demo-small',contextLimits:{context:1000000}}])
  expect(contextPolicy(db,'demo-large')).toMatchObject({limit:64000,source:'gateway',output:8192})
  expect(contextPolicy(db,'demo-small')).toMatchObject({limit:260096,source:'local'})
  const at=db.modelContextFacts.checkedAt
  expect(refreshPublicContextCapabilities(db,[{model_name:'demo-small',contextLimits:{context:32000}}])).toBe(false)
  expect(db.modelContextFacts.checkedAt).toBe(at)
  expect(contextPolicy(db,'demo-large').limit).toBe(64000)
  expect(contextPolicy(db,'demo-small').limit).toBe(260096)
})
test('account and model exact scope; auto defaults on; explicit opt-out and per-task suppressions are preserved',()=>{
  const db=fixture()
  expect(autoContextPreference(db)).toBe(true)
  expect(workerContextPolicy(db,'demo-small',{auto:true}).autoCompact).toBe(true)
  setAutoContextPreference(db,false)
  expect(autoContextPreference(db)).toBe(false)
  expect(workerContextPolicy(db,'demo-small',{auto:true}).autoCompact).toBe(false)
  expect(workerContextPolicy(db,'demo-small',{auto:false}).autoCompact).toBe(false)
  refreshContextCapabilities(db,[{id:'demo-small',context_length:16000}],db.models)
  db.account={id:7};db.profile='user-7'
  expect(contextPolicy(db,'demo-small')).toMatchObject({source:'local',autoCompact:false})
  expect(autoContextPreference(db)).toBe(true)
  db.account=null;db.profile=profile;expect(autoContextPreference(db)).toBe(false)
  const reopened=JSON.parse(JSON.stringify(db));expect(autoContextPreference(reopened)).toBe(false)
  setAutoContextPreference(db,true);expect(autoContextPreference(db)).toBe(true)
  expect(workerContextPolicy(db,'demo-small',{auto:false}).autoCompact).toBe(false)
  db.contextPreferences[profile].autoCompact='corrupt';expect(autoContextPreference(db)).toBe(false)
  db.contextPreferences[profile]={};expect(autoContextPreference(db)).toBe(true)
  db.models=['demo-large'];expect(contextPolicy(db,'demo-small').source).toBe('local')
  db.key='different';expect(autoContextPreference(db)).toBe(false)
  expect(()=>setAutoContextPreference(db,true)).toThrow()
})
test('explicit input and output-only limits are respected without asserting a known total model window',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-small',max_input_tokens:3000,max_output_tokens:600}],db.models)
  const cap=contextPolicy(db,'demo-small')
  expect(cap).toMatchObject({source:'local',knownWindow:false,limit:3600,input:3000,output:600,advertisedInput:3000})
})

const route=(id,extra={})=>({id,context_window:1050000,max_input_tokens:922000,max_output_tokens:128000,...extra})
test('versioned Auto route: independent hard limits, optional recommended input, conservative text budget, exact protocol',()=>{
 const db=fixture()
 refreshContextCapabilities(db,[route('demo-large',{recommended_input_tokens:256000}),route('demo-small',{max_input_tokens:10000})],db.models,[],1)
 expect(contextPolicy(db,'demo-large')).toMatchObject({knownWindow:true,limit:1050000,input:256000,output:32768,advertisedInput:922000,advertisedOutput:128000,recommendedInput:256000,effectiveTrigger:230400,capacityProtocol:'chat'})
 expect(contextPolicy(db,'demo-small')).toMatchObject({input:10000,output:32768,recommendedInput:null,effectiveTrigger:8500})
 db.protocolPreferences={[profile]:'responses'}
 expect(workerContextPolicy(db,'demo-large').capacityProtocol).toBe('responses')
 expect(contextPolicy(db,'demo-large').knownWindow).toBe(false)
 db.protocolFacts={scope:JSON.stringify([profile,null]),responses:['demo-large']}
 expect(contextPolicy(db,'demo-large').knownWindow).toBe(true)
 refreshContextCapabilities(db,[route('demo-large',{max_input_tokens:1050000})],db.models,[],1)
 expect(contextPolicy(db,'demo-large').input).toBe(1050000-32768)
})
test('unknown version or missing/malformed guaranteed bound or duplicate route cannot widen; cross-credential/age fail closed',()=>{
 const db=fixture(),now=2000000
 for(const rows of [[{id:'demo-large'}],[route('demo-large',{max_input_tokens:null})],[route('demo-large',{max_input_tokens:1050001})],[route('demo-large'),{id:'demo-large'}]]){
   refreshContextCapabilities(db,rows,db.models,[{model_name:'demo-large',contextLimits:{context:1050000}}],1,now)
   expect(contextPolicy(db,'demo-large',{now})).toMatchObject({source:'local',knownWindow:false,limit:260096,advertisedContext:null})
 }
 refreshContextCapabilities(db,[route('demo-large')],db.models,[],2,now)
 expect(contextPolicy(db,'demo-large',{now}).knownWindow).toBe(false)
 refreshContextCapabilities(db,[route('demo-large')],db.models,[],1,now)
 expect(freshContextCatalogue(db,now+CAPACITY_TTL-1)).toBe(true)
 for(const t of [now-1,now+CAPACITY_TTL,now+2*CAPACITY_TTL])expect(contextPolicy(db,'demo-large',{now:t}).knownWindow).toBe(false)
 db.account={id:3,group:'auto'};db.profile='user-3'
 refreshContextCapabilities(db,[route('demo-large')],db.models,[],1,now)
 db.account.group='other';expect(contextPolicy(db,'demo-large',{now}).knownWindow).toBe(false)
 db.account.group='auto';db.key='rotated';expect(contextPolicy(db,'demo-large',{now}).knownWindow).toBe(false)
 expect(JSON.stringify(db.modelContextFacts)).not.toContain(key)
})
test('old persisted caches cannot authenticate facts merely because the clock is recent',()=>{
 const db=fixture();db.modelContextFacts={scope:JSON.stringify([db.profile,null]),checkedAt:Date.now(),rows:[{model:'demo-large',gateway:{context:1050000}}]}
 expect(contextPolicy(db,'demo-large')).toMatchObject({knownWindow:false,capacityCheckedAt:null})
})

test('authenticated catalogue refresh allows manual test profiles but never offline, automated, synthetic or logged-out states',()=>{
 const db=fixture()
 expect(contextCatalogueEligible(db)).toBe(true)
 expect(contextCatalogueEligible(db,{offline:true})).toBe(false)
 expect(contextCatalogueEligible(db,{automated:true})).toBe(false)
 db.profile='key-installer-fixture';db.key='installer-synthetic-not-a-real-api-key'
 expect(contextCatalogueEligible(db)).toBe(false)
 db.profile='user-5';db.account={id:5};db.key='mba_'+('a'.repeat(52))
 expect(contextCatalogueEligible(db)).toBe(true)
 db.key='';expect(contextCatalogueEligible(db)).toBe(false)
})
