const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('manbo',{
  invoke:(type,value,sessionId)=>ipcRenderer.invoke('action',type,value,sessionId),
  subscribe:fn=>{
    const handler=(_,data)=>fn(data)
    ipcRenderer.on('state',handler)
    return ()=>ipcRenderer.removeListener('state',handler)
  }
})
