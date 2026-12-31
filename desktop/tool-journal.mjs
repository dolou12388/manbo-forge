import {createHash} from 'node:crypto'

// A progress tick or an ordinary local read can use the normal atomic save.
// A broker decision or change receipt must cross the flushed-head barrier
// before the host permits execution or acknowledges the result to the SDK.
// Keep the original boolean ACK: a failed write is never converted to success.
export function toolJournal(save){
  return {
    barrier:()=>save(true),
    outcome:item=>save(Boolean(item.changeId||item.approvals?.length||item.decision==='allowed'||item.decision==='denied'))
  }
}

// One gate per live host job. The worker's positive call number is scoped by
// the host run; it is not an authority to create a second operation. Keep only
// a digest in memory, never raw tool arguments or results in the gate.
export function toolEvents(runId){
  const calls=new Map()
  return {
    admit(msg){
      if(msg.runId!==runId||!Number.isSafeInteger(msg.id)||msg.id<1||typeof msg.name!=='string')return 'invalid'
      const payload=JSON.stringify([msg.name,msg.args])
      if(Buffer.byteLength(payload)>264*1024)return 'invalid'
      const digest=createHash('sha256').update(payload).digest('hex')
      const prior=calls.get(msg.id)
      if(prior)return prior.digest===digest?'duplicate':'conflict'
      calls.set(msg.id,{digest})
      return 'new'
    },
    sent(item){
      const call=calls.get(item.callId)
      if(!call||call.item||item.resultReceipt!=='unconfirmed')return false
      call.item=item
      return true
    },
    receive(msg){
      if(msg.type!=='toolResultReceived'||msg.runId!==runId)return false
      const item=calls.get(msg.id)?.item
      if(!item||item.resultReceipt!=='unconfirmed')return false
      item.resultReceipt='received'
      return true
    }
  }
}
