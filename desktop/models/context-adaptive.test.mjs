import {test,expect} from 'bun:test'
import {createHash} from 'node:crypto'
import {admittedContextPolicy,contextPolicy,planContextWindowRotation,recordContextRejection,refreshContextCapabilities,setModelWorkingInput,workerContextPolicy} from './context-policy.mjs'
import {parseContextRejection,narrowContextPolicy} from './context-overflow.mjs'
import {contextView} from '../context-state.mjs'
const key='fixture-rejected-request',profile='key-'+createHash('sha256').update(key).digest('hex')
const db=()=>({key,profile,models:['m','other']})
const error=(extra={})=>({error:{code:'context_length_exceeded',type:'invalid_request_error',...extra}})
const receipt=(extra={})=>parseContextRejection(400,error(extra))
const admitted=d=>workerContextPolicy(d,'m',{auto:true})
test('overflow proof requires a real 400 and a single unambiguous structured pre-stream error',()=>{
 for(const status of [0,200,401,403,408,413,422,429,500,502,503])expect(parseContextRejection(status,error())).toBeNull()
 for(const body of [{},[],null,'context_length_exceeded',{...error(),choices:[]},{...error(),usage:{input_tokens:55}},{...error(),tool_calls:[]},error({choices:[]}),error({partial:true}),error({metadata:{usage:{total_tokens:3}}}),error({metadata:{vendor_state:'pending'}}),error({metadata:{}}),error({metadata:[]}),error({metadata:'acknowledged'}),error({message:{message:'too long'}}),error({requestId:'vendor-ref'}),error({phase:'generated'}),error({partial_completion:'text'}),error({actual:1}),error({requested_tokens:999999}),error({max_context_length:32000,unknown:true}),error({param:'max_tokens'}),error({code:'input_too_long'}),error({code:undefined}),error({code:400}),error({code:'invalid_request_error',message:'context_length_exceeded'}),error({type:'api_error'}),{error:{type:'context_length_exceeded',message:'maximum context length 1000'}},{type:'error',...error()}])expect(parseContextRejection(400,body)).toBeNull()
 expect(receipt()).toEqual({kind:'context-length',maxInput:null,maxContext:null})
 expect(receipt({metadata:null,message:null})).toEqual(receipt())
})
test('limits are typed and bounded: arbitrary fields, metadata, prose and contradictory numbers do not become route limits',()=>{
 expect(receipt({max_input_tokens:131072,max_context_length:160000})).toEqual({kind:'context-length',maxInput:131072,maxContext:160000})
 expect(receipt({requested:82300,input_tokens:71744,limit:5555})).toBeNull()
 expect(receipt({metadata:{max_input_tokens:100000}})).toBeNull()
 for(const fields of [{max_input_tokens:'64000'},{max_input_tokens:0},{max_context_length:3000000},{max_context_length:10000,max_input_tokens:10001},{max_context_length:50000,max_context_tokens:125000},{message:'prefix context 8192 exceeded by requested tokens 200000'},{message:"This model's maximum context length is 28000 tokens. However, you requested 2000 tokens. Please reduce the length of the messages."},{message:"This model's maximum context length is 28000 tokens. However, you requested 28001 tokens. Please reduce the length of the messages. Arbitrary trailing text"}])expect(receipt(fields)).toMatchObject({maxInput:null,maxContext:null})
 const message="This model's maximum context length is 32768 tokens. However, you requested 34200 tokens (33200 in the messages, 1000 in the completion). Please reduce the length of the messages or completion."
 expect(receipt({message}).maxContext).toBe(32768)
 expect(receipt({message,max_context_length:99999}).maxContext).toBe(null)
})
test('256000 is working input, not a hard model size; unknown/manual caps leave the output reserve independent',()=>{
 const d=db(),p=contextPolicy(d,'m')
 expect(p).toMatchObject({input:256000,output:4096,limit:260096,advertisedContext:null,knownWindow:false,workingSource:'default',observedInput:null,manualInput:null})
 for(const bad of [-1,255,512,1023,2097152,3000000,1234.5,NaN,'256000',undefined])expect(setModelWorkingInput(d,'m',bad)).toBe(false)
 expect(setModelWorkingInput(d,'m',384000)).toBe(true)
 expect(contextPolicy(d,'m')).toMatchObject({input:384000,output:4096,workingSource:'manual',knownWindow:false,limit:388096})
 const reopened=JSON.parse(JSON.stringify(d));expect(contextPolicy(reopened,'m').input).toBe(384000)
 expect(setModelWorkingInput(reopened,'m',null)).toBe(true)
 expect(contextPolicy(reopened,'m').input).toBe(256000)
 expect(setModelWorkingInput(d,'foreign',5000)).toBe(false)
})
test('exact input vs total caps reserve correctly and can safely clamp output for a tiny advertised total',()=>{
 for(const [fields,desired] of [[{max_input_tokens:64000},{input:64000,output:4096}],[{max_context_length:64000},{input:59904,output:4096}],[{max_context_length:2048},{input:1536,output:512}],[{max_input_tokens:256},{input:256,output:4096}]]){
   const d=db(),w=admitted(d),r=receipt(fields)
   expect(narrowContextPolicy(w,r)).toMatchObject({...desired,exact:true})
   expect(recordContextRejection(d,'m',w,r)).toBe(true)
   const view=contextView(d,{model:'m',messages:[]})
   expect(view).toMatchObject({...desired,workingSource:'adaptive',observedExact:true,advertisedContext:null,knownWindow:false,observedInput:desired.input})
   expect(contextPolicy(d,'m').limit).toBe(narrowContextPolicy(w,r).limit)
   expect(setModelWorkingInput(d,'m',desired.input+1)).toBe(false)
 }
})
test('latest trusted catalogue and manual respect durable observations; an optional recommendation is not a hard limit',()=>{
 const d=db()
 const fill=v=>refreshContextCapabilities(d,[{id:'m',context_window:128000,max_input_tokens:v,max_output_tokens:8000,recommended_input_tokens:60000}],d.models,[],1)
 fill(110000)
 expect(contextPolicy(d,'m').input).toBe(60000)
 expect(setModelWorkingInput(d,'m',90000)).toBe(true)
 expect(setModelWorkingInput(d,'m',110001)).toBe(false)
 expect(recordContextRejection(d,'m',admitted(d),receipt({max_input_tokens:70000}),143261)).toBe(true)
 fill(120000)
 expect(setModelWorkingInput(d,'m',100000)).toBe(false)
 expect(contextPolicy(d,'m')).toMatchObject({input:70000,output:8000,knownWindow:true,advertisedContext:128000,observedAt:143261,maximumWorkingInput:70000})
 expect(setModelWorkingInput(d,'m',null)).toBe(true)
 expect(contextPolicy(d,'m')).toMatchObject({input:60000,observedInput:70000,manualInput:null})
})
test('without a numeric limit an unknown route falls back to 28,672; stale/concurrent receipts never multiply or widen the budget',()=>{
 const d=db(),a=admitted(d),b=admitted(d),r=receipt()
 expect(recordContextRejection(d,'m',a,r,1000)).toBe(true)
 expect(recordContextRejection(d,'m',a,r,1001)).toBe(false)
 expect(recordContextRejection(d,'m',b,r,1002)).toBe(false)
 expect(contextPolicy(d,'m')).toMatchObject({input:28672,observedInput:28672,observedExact:false,observedAt:1000})
 const c=admitted(d);expect(recordContextRejection(d,'m',c,receipt({max_input_tokens:16000}),2000)).toBe(true)
 expect(recordContextRejection(d,'m',b,receipt({max_input_tokens:180000}),2001)).toBe(false)
 expect(contextPolicy(d,'m')).toMatchObject({input:16000,observedExact:true})
 for(let i=0;i<46;i++)recordContextRejection(d,'m',admitted(d),r,4000+i)
 expect(contextPolicy(d,'m').input).toBe(256)
 expect(narrowContextPolicy(admitted(d),r)).toBeNull()
})
test('admission identity, model, credential, group and protocol isolate learned windows including after reopening',()=>{
 const d=db(),w=admitted(d),r=receipt({max_input_tokens:14000})
 expect(recordContextRejection(d,'m',{...w},r)).toBe(false)
 expect(recordContextRejection(d,'other',w,r)).toBe(false)
 expect(recordContextRejection(d,'m',w,{kind:'context-length',maxInput:-5,maxContext:null})).toBe(false)
 expect(recordContextRejection(d,'m',w,r)).toBe(true)
 let v=JSON.parse(JSON.stringify(d));expect(contextPolicy(v,'m').input).toBe(14000)
 expect(JSON.stringify(v.contextWindowAdjustments)).not.toContain(key)
 expect(contextPolicy(v,'other').input).toBe(256000)
 v.protocolPreferences={[profile]:'responses'};v.protocolFacts={scope:JSON.stringify([profile,null]),responses:['m']}
 expect(contextPolicy(v,'m').input).toBe(256000)
 v=db();v.key='mba_A';v.account={id:'a',group:'auto'};v.profile='user-a'
 const wa=admitted(v);expect(recordContextRejection(v,'m',wa,r)).toBe(true)
 v.account.group='different';expect(contextPolicy(v,'m').input).toBe(256000)
 v.account.group='auto';v.key='mba_B';expect(contextPolicy(v,'m').input).toBe(256000)
 expect(admittedContextPolicy(v,'m',wa)).toBeNull()
})
test('only a successful, exact refresh copies route lineage; cold restart preserves the learned bound; same account fresh re-login cannot adopt',()=>{
 const d=db();d.key='mba_A';d.account={id:17,group:'auto'};d.profile='user-17'
 const old=admitted(d);expect(recordContextRejection(d,'m',old,receipt({max_input_tokens:24000}))).toBe(true)
 expect(setModelWorkingInput(d,'m',16000)).toBe(true)
 const prior={account:d.account,profile:d.profile,key:d.key}
 const next={account:{id:17,group:'auto'},key:'mba_B'}
 const carry=planContextWindowRotation(d,prior,next);Object.assign(d,next)
 expect(contextPolicy(d,'m').input).toBe(256000);expect(carry()).toBe(true);expect(carry()).toBe(false)
 expect(contextPolicy(JSON.parse(JSON.stringify(d)),'m')).toMatchObject({input:16000,manualInput:16000,observedInput:24000})
 expect(admittedContextPolicy(d,'m',old)).toBeNull()
 const prior2={key:d.key,account:d.account,profile:d.profile};const other={key:'mba_C',account:{id:17,group:'other'}}
 const noCarry=planContextWindowRotation(d,prior2,other);Object.assign(d,other);expect(noCarry()).toBe(false)
 expect(contextPolicy(d,'m').input).toBe(256000)
 d.key='mba_fresh';d.account={id:17,group:'auto'};expect(contextPolicy(d,'m').input).toBe(256000)
 expect(JSON.stringify(d.contextGrantLineage)).not.toContain('mba_')
})
test('old/malformed persisted adjustment data does not claim true model capacity; changed evidence invalidates context revision',()=>{
 const d=db(),s={model:'m',messages:[]},p=contextView(d,s)
 d.contextWindowAdjustments={schema:0,rows:{m:{input:512,total:512}}}
 expect(contextView(d,s).advertisedContext).toBeNull();expect(setModelWorkingInput(d,'m',10000)).toBe(false)
 delete d.contextWindowAdjustments
 expect(setModelWorkingInput(d,'m',256000)).toBe(true)
 expect(contextView(d,s).revision).not.toBe(p.revision)
 const k=Object.keys(d.contextWindowAdjustments.rows)[0];d.contextWindowAdjustments.rows[k]={input:123400,total:1234,at:1,exact:true}
 expect(contextPolicy(d,'m')).toMatchObject({observedInput:null,input:256000})
})
test('verified standalone input or recommendation replaces the generic default, but is not a known total window',()=>{
 const d=db()
 refreshContextCapabilities(d,[{id:'m',max_input_tokens:480000,max_output_tokens:800}],d.models)
 expect(contextPolicy(d,'m')).toMatchObject({input:480000,workingSource:'gateway',knownWindow:false,advertisedContext:null,output:800})
 refreshContextCapabilities(d,[{id:'m',recommended_input_tokens:300000,max_input_tokens:480000,max_output_tokens:800}],d.models)
 expect(contextPolicy(d,'m')).toMatchObject({input:300000,workingSource:'gateway',maximumWorkingInput:480000})
})