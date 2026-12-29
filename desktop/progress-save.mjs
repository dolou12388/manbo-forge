// Only lossy, periodic progress. All commit and authorization paths keep
// their own immediate save and acknowledgement. One snapshot covers all jobs.
export function progressSaves(save,owns,{now=Date.now,schedule=setTimeout,clear=clearTimeout}={}){
  const dirty=new Map()
  let timer=null,due=Infinity
  function flush(){
    const ready=[...dirty.keys()].some(j=>owns(j)&&!j.finalizing)
    dirty.clear();timer=null;due=Infinity
    if(ready)void save()
  }
  return {
    mark(job,kind){
      let kinds=dirty.get(job)
      if(!kinds){kinds=new Set();dirty.set(job,kinds)}
      if(kinds.has(kind))return
      kinds.add(kind)
      const delay=kind==='text'?1200:1000,deadline=now()+delay
      if(deadline>=due)return
      if(timer!==null)clear(timer)
      due=deadline;timer=schedule(flush,delay)
    },
    forget(job,kind){
      const kinds=dirty.get(job)
      if(!kinds)return
      if(kind)kinds.delete(kind)
      if(!kind||!kinds.size)dirty.delete(job)
      if(!dirty.size&&timer!==null){clear(timer);timer=null;due=Infinity}
    }
  }
}
