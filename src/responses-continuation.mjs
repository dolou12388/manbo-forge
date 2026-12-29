// Created once per accepted worker turn. Never serialized, logged, or sent to
// the renderer/SDK. Stateless Responses models need their own encrypted items
// between a function_call and its result when store:false is in effect.
import {createHash} from 'node:crypto'
const digest=s=>createHash('sha256').update(s).digest('hex')
const maxOpaque=1024*1024,turnMax=3*1024*1024
const fail=()=>{throw Object.assign(Error('此模型未提供可安全续调的 Responses 推理凭据；本次工具未执行，不会自动重试。'),{code:'RESPONSES_CONTINUATION'})}
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,240}$/.test(x)
export function continuationLedger(model){
 const batches=new Map(),usedCalls=new Set()
 let size=0
 return {
  record(output,calls,expected){
   if(model!==expected)fail()
   if(!calls.length)return
   const callIds=calls.map(x=>x.id)
   if(callIds.some(c=>usedCalls.has(c)))fail()
   const reasons=output.filter(o=>o.type==='reasoning')
   if(!reasons.length){for(const c of callIds)usedCalls.add(c);return}
   if(batches.size>=64)fail()
   let bytes=0,assistant=false,hasCall=false,lastCall=''
   const ops=[]
   for(let i=0;i<output.length;i++){
    const o=output[i]
    if(o.type==='message'){
     // An SDK Chat message coalesces adjacent text parts. Do not guess how
     // to splice reasoning between multiple assistant messages or after calls.
     if(assistant||hasCall)fail();assistant=true;continue
    }
    if(o.type==='function_call'){lastCall=o.call_id;hasCall=true;continue}
    if(o.type!=='reasoning'||!id(o.id)||typeof o.encrypted_content!=='string'||o.encrypted_content.length===0||o.encrypted_content.length>maxOpaque||o.content!=null||o.status!=null&&o.status!=='completed'||!Array.isArray(o.summary)||o.summary.length>16)fail()
    // The ciphertext remains opaque. Store only the sanctioned replay fields.
    const summary=o.summary.map(s=>{if(s?.type!=='summary_text'||typeof s.text!=='string'||s.text.length>16384)fail();return {type:'summary_text',text:s.text}})
    const item={type:'reasoning',id:o.id,summary,encrypted_content:o.encrypted_content,...(o.status?{status:o.status}:{})}
    bytes+=Buffer.byteLength(JSON.stringify(item));if(bytes+size>turnMax)fail()
    const next=output.slice(i+1).find(n=>n.type!=='reasoning')
    const anchor=next?.type==='message'?'message':next?.type==='function_call'?next.call_id:'end'
    if(anchor==='message'&&!next.content?.some(c=>(c.type==='output_text'&&c.text)||(c.type==='refusal'&&c.refusal)))fail()
    if(anchor==='end'&&!lastCall)fail()
    ops.push({anchor,item})
   }
   const keys=calls.map(c=>({id:c.id,name:c.function.name,args:digest(c.function.arguments)}))
   bytes+=Buffer.byteLength(JSON.stringify(keys))
   if(bytes+size>turnMax)fail()
   size+=bytes;for(const c of callIds)usedCalls.add(c);batches.set(callIds[0],{ops,keys})
  },
  include(input,expected){
   if(expected!==model)fail()
   const out=[]
   for(let i=0;i<input.length;i++){
    const first=input[i],batch=first.type==='function_call'&&batches.get(first.call_id)
    if(!batch){out.push(first);continue}
    const messageOps=batch.ops.filter(o=>o.anchor==='message')
    if(messageOps.length){const prior=out.pop();if(prior?.role!=='assistant')fail();out.push(...messageOps.map(o=>o.item),prior)}
    for(const [j,k] of batch.keys.entries()){
     const call=input[i+j]
     if(call?.type!=='function_call'||call.call_id!==k.id||call.name!==k.name||digest(call.arguments)!==k.args)fail()
     out.push(...batch.ops.filter(o=>o.anchor===k.id).map(o=>o.item),call)
    }
    out.push(...batch.ops.filter(o=>o.anchor==='end').map(o=>o.item));i+=batch.keys.length-1
   }
   return out
  }
 }
}
