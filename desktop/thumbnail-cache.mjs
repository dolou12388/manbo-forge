// Bound encoded preview payload separately from entry count. No disk cache.
export function thumbnailCache({limit=2*1024*1024,capacity=48,idle=60000}={}){
  const entries=new Map()
  let size=0,timer
  function clear(){
    clearTimeout(timer);timer=undefined
    entries.clear();size=0
  }
  function touch(){
    clearTimeout(timer)
    timer=setTimeout(clear,idle)
    timer.unref?.()
  }
  function drop(key){
    const value=entries.get(key)
    if(!value)return
    size-=value.bytes.byteLength;entries.delete(key)
  }
  return {
    get size(){return entries.size},
    get bytes(){return size},
    clear,
    get(key){
      const value=entries.get(key)
      if(value){entries.delete(key);entries.set(key,value);touch()}
      return value
    },
    set(key,value){
      drop(key)
      const n=value.bytes.byteLength
      if(n>limit||capacity<1)return
      while(entries.size>=capacity||size+n>limit)drop(entries.keys().next().value)
      entries.set(key,value);size+=n;touch()
    }
  }
}
