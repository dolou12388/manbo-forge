// Main-only bounded one-writer codec queue. Stop releases a waiting slot and
// its input immediately; an active disposable renderer is canceled but the
// next decoder cannot start until that renderer has actually settled.
export function createImageDecodeQueue(decode,{limit=8,bytesLimit=56*1024*1024,inputLimit=20*1024*1024}={}){
  const pending=[],entries=new Set()
  let active=null,held=0,closed=false
  const stopped=()=>Error('图片解码已取消或关闭')
  function finish(e,error,value){
    if(!entries.delete(e))return
    held-=e.size;e.signal?.removeEventListener('abort',e.cancel)
    if(active===e)active=null
    else {const index=pending.indexOf(e);if(index!==-1)pending.splice(index,1)}
    // Clear captured private input before resolving/rejecting the caller.
    e.info=e.opts=e.mime=null
    if(error)e.reject(error);else e.resolve(value)
    pump()
  }
  function pump(){
    if(active||closed||!pending.length)return
    const e=pending.shift();active=e
    void Promise.resolve().then(()=>{
      if(e.controller.signal.aborted)throw stopped()
      return decode(e.info,e.mime,{...e.opts,signal:e.controller.signal})
    }).then(value=>{
      if(e.controller.signal.aborted)finish(e,stopped())
      else finish(e,null,value)
    },error=>finish(e,error||stopped()))
  }
  function run(info,mime,opts={}){
    const size=info?.clean?.length,signal=opts.signal
    if(closed||signal?.aborted)return Promise.reject(stopped())
    if(!Number.isSafeInteger(size)||size<1||size>inputLimit||entries.size>=limit||held+size>bytesLimit)return Promise.reject(Error('图片解码队列已满'))
    return new Promise((resolve,reject)=>{
      const e={info,mime,opts,size,signal,resolve,reject,controller:new AbortController()}
      e.cancel=()=>{
        if(!entries.has(e))return
        if(active===e)e.controller.abort()
        else finish(e,stopped())
      }
      entries.add(e);held+=size;pending.push(e)
      signal?.addEventListener('abort',e.cancel,{once:true})
      if(signal?.aborted)e.cancel()
      else pump()
    })
  }
  return {run,close(){closed=true;for(const e of [...entries])e.cancel()},view:()=>({active:!!active,queued:entries.size,held,closed})}
}
