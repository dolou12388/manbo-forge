// Automatic *checks* only. The canonical update runtime still verifies the
// signed release, anti-rollback floor, package identity and user installation.
// No updater download/install API is invoked by this scheduler.
export const UPDATE_CHECK_INTERVAL=30*60*1000
export const UPDATE_ONLINE_POLL=15*1000
const AUTO_STATUSES=new Set(['idle','current','available','error'])
export function createUpdateScheduler({updates,enabled,online=()=>true,now=()=>performance.now(),
  intervalMs=UPDATE_CHECK_INTERVAL,pollMs=UPDATE_ONLINE_POLL,debounceMs=5000,minGapMs=60000,
  failureBaseMs=5*60000,failureMaxMs=UPDATE_CHECK_INTERVAL,
  timers={setTimeout,clearTimeout,setInterval,clearInterval}}){
 let running=false,interval=null,poll=null,pending=null,lastOnline=false,inFlight=null,lastAttempt=-Infinity,nextAllowed=-Infinity,failures=0
 const isOnline=()=>{try{return online()===true}catch{return false}}
 const allowed=()=>{const v=updates.view();return v.checkingAllowed===true&&AUTO_STATUSES.has(v.status)}
 const cancelPending=()=>{if(pending!==null){timers.clearTimeout(pending);pending=null}}
 const unref=timer=>{timer?.unref?.();return timer}
 const eligibleAt=()=>Math.max(lastAttempt+minGapMs,nextAllowed)
 function settle(ok){
  if(!running)return
  if(ok){failures=0;nextAllowed=-Infinity}
  else{
   failures=Math.min(16,failures+1)
   nextAllowed=now()+Math.min(failureMaxMs,failureBaseMs*2**(failures-1))
  }
 }
 function invoke(automatic=false){
  if(inFlight)return inFlight
  cancelPending()
  if(running)lastAttempt=now()
  // Assign the promise before exposing it. The canonical check itself sets
  // checking synchronously; user requests while it runs share this check.
  let operation,retry=false
  try{operation=updates.check()}catch(e){settle(false);if(automatic&&running&&isOnline()&&allowed())queue(eligibleAt()-now());return Promise.reject(e)}
  const promise=Promise.resolve(operation).then(value=>{
    const ok=['current','available','ready'].includes(updates.view().status)
    settle(ok);retry=automatic&&!ok
    return value
  },error=>{settle(false);retry=automatic;throw error})
  inFlight=promise
  void promise.finally(()=>{
    if(inFlight!==promise)return
    inFlight=null
    // A failed automated manifest check retries only via the bounded backoff.
    // Explicit checks/downloads are not automatically repeated as a side effect.
    if(retry&&running&&isOnline()&&allowed())queue(eligibleAt()-now())
  }).catch(()=>{})
  return promise
 }
 function attempt(){
  if(!running||inFlight||!isOnline()||!allowed())return
  const remaining=eligibleAt()-now()
  if(remaining>0){queue(remaining);return}
  void invoke(true).catch(()=>{})
 }
 function queue(delay=debounceMs){
  if(!running||inFlight)return
  cancelPending()
  pending=unref(timers.setTimeout(()=>{pending=null;attempt()},Math.max(0,delay,eligibleAt()-now())))
 }
 function networkPoll(){
  if(!running)return
  const current=isOnline()
  if(current&&!lastOnline)queue()
  if(!current&&lastOnline)cancelPending()
  lastOnline=current
 }
 function start(){
  if(running||enabled!==true||updates.view().status==='disabled')return false
  running=true;lastOnline=isOnline()
  interval=unref(timers.setInterval(attempt,intervalMs))
  // Electron net.isOnline reports local OS connectivity; polling it does not
  // probe a website or trust arbitrary messages sent by the renderer.
  poll=unref(timers.setInterval(networkPoll,pollMs))
  if(lastOnline)queue(0)
  return true
 }
 function resume(){if(running){networkPoll();if(isOnline())queue()}}
 function stop(){
  if(!running)return
  running=false;cancelPending()
  if(interval!==null)timers.clearInterval(interval)
  if(poll!==null)timers.clearInterval(poll)
  interval=null;poll=null
 }
 // Explicit manual requests bypass automatic offline/backoff timing and
 // retain original runtime permissions (including explicitly recheck ready).
 function manualCheck(){return invoke()}
 return {start,stop,resume,manualCheck}
}
