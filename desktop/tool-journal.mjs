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
