const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('manbo',{
  invoke:(type,value,sessionId)=>ipcRenderer.invoke('action',type,value,sessionId),
  // Narrow, byte-only image interface; it cannot read a filesystem path or URL.
  images:{
    import:(s,v)=>v?.bytes instanceof Uint8Array&&v.bytes.byteLength>0&&v.bytes.byteLength<=20*1024*1024&&
      ['image/png','image/jpeg','image/webp'].includes(v.mime)&&Object.keys(v).every(k=>k==='bytes'||k==='mime')?
      ipcRenderer.invoke('user-images','import',s,{mime:v.mime,bytes:v.bytes}):Promise.resolve({error:'图片格式或大小不支持'}),
    preview:(s,id,full=false)=>ipcRenderer.invoke('user-images','preview',s,{id,full}),
    draft:(s,ids)=>ipcRenderer.invoke('user-images','draft',s,ids),
    reuse:(s,turnId,id)=>ipcRenderer.invoke('user-images','reuse',s,{turnId,id}),
    capability:(s,model,status)=>ipcRenderer.invoke('user-images','capability',s,{model,status})
  },
  subscribe:fn=>{
    const handler=(_,data)=>fn(data)
    ipcRenderer.on('state',handler)
    return ()=>ipcRenderer.removeListener('state',handler)
  }
})
