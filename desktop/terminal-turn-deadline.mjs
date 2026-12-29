// Host-only, finite pause of the conversation watchdog while a real approved
// long tool is outstanding. Transfer/toolResult immediately resumes the
// original non-tool time budget; the process's independent deadline never changes.
export const managedTerminalMaximum=1800
// Lifecycle overhead is not approved command runtime. A cold Windows
// helper compiles its native containment code before any command is sent.
export const managedTerminalPrepareMs=90000,managedTerminalLaunchMs=30000
export const managedTerminalStopMs=15000,managedTerminalDrainMs=2000
export const managedTerminalLifecycleOverheadMs=managedTerminalPrepareMs+managedTerminalLaunchMs+managedTerminalStopMs+managedTerminalDrainMs
export function terminalTurnDeadline(baseMs,expire,now=()=>performance.now()){
  let end=now()+baseMs,left=managedTerminalMaximum*1000+managedTerminalLifecycleOverheadMs,hold=null,timer,closed=false
  const deadline=()=>end+(hold?.credit||0)
  const arm=()=>{clearTimeout(timer);if(!closed){timer=setTimeout(()=>{closed=true;expire()},Math.max(0,deadline()-now()));timer.unref?.()}}
  arm()
  return {
    hold(id,seconds){
      if(closed||hold||!Number.isSafeInteger(id)||!Number.isInteger(seconds)||seconds<=120||seconds>managedTerminalMaximum||left<=0||now()>=end)return false
      const credit=Math.min(left,seconds*1000+managedTerminalLifecycleOverheadMs);hold={id,at:now(),credit};arm();return true
    },
    release(id){
      if(!hold||id!==hold.id||closed)return false
      const spent=Math.min(hold.credit,Math.max(0,now()-hold.at));end+=spent;left-=spent;hold=null;arm();return true
    },
    close(){closed=true;clearTimeout(timer)},remaining:()=>Math.max(0,deadline()-now())
  }
}
