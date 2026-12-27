// In-memory transfer of a single already-approved operation. The task owns its
// controller from the instant of launch: never start a second request to detach.
import {transferBackground,movingTasks} from './background-jobs.mjs'
export function controlBackground({row,signal,durable,changed,allowed,suggestAfter=8000,suggestionTTL=120000,depends=false,deferSuggestion=false}){
  const controller=new AbortController()
  let moving=null,finishing=false
  const foregroundStop=()=>{if(!row.source||moving)controller.abort()}
  signal?.addEventListener('abort',foregroundStop,{once:true})
  if(signal?.aborted)foregroundStop()
  let receipt,timer,expires,closed=false
  const release=new Promise(resolve=>{receipt=resolve})
  const startSuggestion=()=>{if(timer||row.source||depends||closed||finishing)return;timer=setTimeout(()=>{
    if(closed||finishing||row.phase!=='running'||!row.submitted||controller.signal.aborted||!allowed())return
    row.suggestedAt=Date.now();changed()
    expires=setTimeout(()=>{row.suggestionClosed=true;changed()},suggestionTTL)
    expires.unref?.()
  },suggestAfter)
    timer?.unref?.()
  }
  if(!deferSuggestion)startSuggestion()
  return {controller,release,startSuggestion,
    async choose(accept){
      if(closed||finishing||moving||!allowed()||controller.signal.aborted||row.phase!=='running'||!row.suggestedAt||row.suggestionClosed||typeof accept!=='boolean')throw Error('建议已过期或任务已完成')
      if(!accept){row.suggestionClosed=true;changed();return}
      if(!transferBackground(row))throw Error('建议已过期，未重新提交')
      movingTasks.add(row);let unlock;moving=new Promise(resolve=>unlock=resolve)
      try{
        if(!await durable()||!allowed()||controller.signal.aborted||row.phase!=='running'){
          row.source=null;row.suggestionClosed=true;await durable()
          throw Error('后台移交未获确认；未重复提交')
        }
        receipt({detached:true})
      }finally{movingTasks.delete(row);moving=null;unlock();changed()}
    },
    beginFinish(){
      // Claim finalization synchronously. A late click cannot claim an already
      // completed request; a pre-existing handoff decides which record owns it.
      finishing=true;return moving||Promise.resolve()
    },
    close(){
      closed=true;clearTimeout(timer);clearTimeout(expires);signal?.removeEventListener('abort',foregroundStop)
    }}
}
