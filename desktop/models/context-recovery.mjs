import {autoContextPreference,matchingRecoveryRow,recordContextRejection} from './context-policy.mjs'

// A separate eligible run can reuse only the exact row after a durable write.
// These proofs don't retain orphaned rows and never survive restart.
export function contextRecoveryQueue({getDB,live,keyProfile,faultOwners,persist,stop,send,update}){
 const durableRows=new WeakSet(),consumed=new WeakSet()
 let queue=Promise.resolve()
 async function accept(j,msg){
   const db=getDB(),s=j.session,owner=db.profile
   const eligible=()=>getDB()===db&&live(j)&&!j.finalizing&&!j.stopping&&j.contextRecoveryAllowed===true&&j.contextPolicy?.autoCompact&&
     !faultOwners.has(owner)&&!s.contextAutoHold&&autoContextPreference(db)&&!j.toolSeen&&!j.calls.size&&!j.compactionStarted&&!j.answer.tools?.length&&!j.answer.text&&!j.answer.thinking&&
     db.sessions.includes(s)&&s.model===j.answer.model&&db.profile===j.recoveryProfile&&keyProfile(db.key)===j.recoveryKey
   const ack=allow=>{try{send(j,allow)}catch{stop(j,'上下文恢复授权未送达')}}
   if(j.contextRejected||!eligible()||consumed.has(j.contextPolicy)){stop(j,'不符合安全上下文恢复条件');ack(false);return}
   consumed.add(j.contextPolicy)
   j.contextRejected=true
   const previous=db.contextWindowAdjustments
   const changed=recordContextRejection(db,s.model,j.contextPolicy,msg.rejection)
   const matched=()=>matchingRecoveryRow(db,s.model,j.contextPolicy,msg.rejection)
   const row=matched()
   if(changed){
     const written=db.contextWindowAdjustments
     let ok=false
     try{ok=await persist()}catch{}
     if(ok!==true){
       if(db.contextWindowAdjustments===written){if(previous===undefined)delete db.contextWindowAdjustments;else db.contextWindowAdjustments=previous}
       s.contextAutoHold=true;faultOwners.add(owner)
       try{await persist()}catch{}
       stop(j,'上下文缩减未能保存，已阻止自动恢复');ack(false);return
     }
     if(row)durableRows.add(row)
   }
   // Never override a stricter concurrent receipt or act on a cancelled,
   // stale, different-route, already-streamed or tool-admitted turn.
   if(!row||!durableRows.has(row)||!eligible()||matched()!==row){ack(false);return}
   j.contextRecoveryPersisted=true
   ack(true)
   try{update()}catch{stop(j,'上下文恢复状态更新失败')}
 }
 return (j,msg)=>{
   queue=queue.then(()=>accept(j,msg)).catch(()=>{
     stop(j,'上下文缩减验证失败')
     try{send(j,false)}catch{}
   })
   return queue
 }
}
