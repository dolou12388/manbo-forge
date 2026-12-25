// Verify the first actual provider wire stays within its local admission
// window even if SDK startup, session restoration or a clock jump delays it.
// Synthetic offline tests with a virtual date deliberately omit the pair.
export function scheduledWireWindow(claimAt?:number,deadline?:number,initialWall=Date.now(),initialMono=performance.now()){
  if(claimAt===undefined&&deadline===undefined)return ()=>true
  const valid=Number.isSafeInteger(claimAt)&&Number.isSafeInteger(deadline)&&claimAt!>=0&&deadline!>=claimAt!&&deadline!-claimAt!<=60000
  let admitted=false,blocked=!valid
  return (wall=Date.now(),mono=performance.now())=>{
    if(blocked)return false
    if(admitted)return true // tool continuations of the already admitted turn
    if(!Number.isFinite(wall)||!Number.isFinite(mono)||wall<claimAt!-1000||wall>deadline!||mono<initialMono||
      Math.abs((wall-initialWall)-(mono-initialMono))>5000){
      blocked=true;return false
    }
    admitted=true;return true
  }
}
