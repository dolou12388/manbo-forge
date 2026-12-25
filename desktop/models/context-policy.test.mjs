import {test,expect} from 'bun:test'
import {createHash} from 'node:crypto'
import {readModelLimits,refreshContextCapabilities,refreshPublicContextCapabilities,contextPolicy,workerContextPolicy,setAutoContextPreference,autoContextPreference} from './context-policy.mjs'
const key='p69-offline-key',profile='key-'+createHash('sha256').update(key).digest('hex')
const fixture=()=>({key,profile,models:['demo-large','demo-small','provider/demo(ultra)']})
test('exact gateway context fields, explicit separate caps and conservative unknown',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-large',context_length:128000,max_input_tokens:120000,max_output_tokens:16000},{id:'demo-small',context_window:8192,max_output_tokens:1024}],db.models,[{model_name:'provider/demo(ultra)',description:'1 million tokens',completion_ratio:10}])
  expect(contextPolicy(db,'demo-large')).toMatchObject({source:'gateway',knownWindow:true,limit:128000,input:119808,output:8192,advertisedOutput:16000,autoCompact:false})
  expect(contextPolicy(db,'demo-small')).toMatchObject({limit:8192,input:7168,output:1024})
  expect(contextPolicy(db,'provider/demo(ultra)')).toMatchObject({source:'local',knownWindow:false,limit:32768,input:28672,output:4096})
  expect(readModelLimits({model_name:'gpt-1m',description:'128K window',max_tokens:999999,context_length:'10000',context_window:1,limit:{context:Infinity}})).toEqual({context:undefined,input:undefined,output:undefined})
})
test('exact catalog fields only; gateway limits take precedence and conflicting same source conservatively use minimum',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-large',context_length:128000},{id:'demo-large',context_window:64000}],db.models,[{model_name:'demo-large',contextLimits:{context:256000,output:2048}},{model_name:'demo-small',contextLimits:{context:16000}},{model_name:'Demo-small',contextLimits:{context:1000000}}])
  expect(contextPolicy(db,'demo-large')).toMatchObject({limit:64000,source:'gateway',output:2048})
  expect(contextPolicy(db,'demo-small')).toMatchObject({limit:16000,source:'catalog'})
  expect(refreshPublicContextCapabilities(db,[{model_name:'demo-small',contextLimits:{context:32000}}])).toBe(true)
  expect(contextPolicy(db,'demo-large').limit).toBe(64000)
  expect(contextPolicy(db,'demo-small').limit).toBe(32000)
})
test('account and model exact scope; auto compression is explicit and can be suppressed independently',()=>{
  const db=fixture()
  expect(autoContextPreference(db)).toBe(false)
  setAutoContextPreference(db,true)
  expect(workerContextPolicy(db,'demo-small',{auto:true}).autoCompact).toBe(true)
  expect(workerContextPolicy(db,'demo-small',{auto:false}).autoCompact).toBe(false)
  refreshContextCapabilities(db,[{id:'demo-small',context_length:16000}],db.models)
  db.account={id:7};db.profile='user-7'
  expect(contextPolicy(db,'demo-small')).toMatchObject({source:'local',autoCompact:false})
  expect(autoContextPreference(db)).toBe(false)
  db.account=null;db.profile=profile;expect(autoContextPreference(db)).toBe(true)
  db.models=['demo-large'];expect(contextPolicy(db,'demo-small').source).toBe('local')
  db.key='different';expect(autoContextPreference(db)).toBe(false)
  expect(()=>setAutoContextPreference(db,true)).toThrow()
})
test('explicit input and output-only limits are respected without asserting a known total model window',()=>{
  const db=fixture()
  refreshContextCapabilities(db,[{id:'demo-small',max_input_tokens:3000,max_output_tokens:600}],db.models)
  const cap=contextPolicy(db,'demo-small')
  expect(cap).toMatchObject({source:'local',knownWindow:false,limit:7096,input:3000,output:600,advertisedInput:3000})
})
