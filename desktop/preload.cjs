const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('manbo',{
  invoke:(type,value,sessionId)=>ipcRenderer.invoke('action',type,value,sessionId),
  skillFiles:(sid,mode,scope,draft)=>ipcRenderer.invoke('skill-files',sid,mode,scope,draft),
  capture:{
    list:s=>ipcRenderer.invoke('forge-capture','list',s),
    take:(s,{ticket,id})=>ipcRenderer.invoke('forge-capture','take',s,{ticket,id}),
    cancel:(s,{ticket})=>ipcRenderer.invoke('forge-capture','cancel',s,{ticket}),
    attach:(s,v)=>v?.mime==='image/png'&&v.bytes instanceof Uint8Array&&v.bytes.byteLength>0&&v.bytes.byteLength<=20*1024*1024?
      ipcRenderer.invoke('forge-capture','attach',s,{mime:'image/png',bytes:v.bytes}):Promise.resolve({error:'截图大小不支持'})
  },
  // Main owns paths, trusted versions, native dialogs and export bytes.
  media:(op,s,payload)=>ipcRenderer.invoke('forge-media',op,s,payload),
  artifacts:{
    list:s=>ipcRenderer.invoke('forge-artifacts','list',s,{}),
    pick:s=>ipcRenderer.invoke('forge-artifacts','pick',s,{}),
    preview:(s,id,versionId,page=1)=>ipcRenderer.invoke('forge-artifacts','preview',s,{id,versionId,page}),
    compare:(s,id,fromVersionId,toVersionId)=>ipcRenderer.invoke('forge-artifacts','compare',s,{id,fromVersionId,toVersionId}),
    open:(s,id,versionId,page=1)=>ipcRenderer.invoke('forge-artifacts','open',s,{id,versionId,page}),
    export:(s,id,versionId)=>ipcRenderer.invoke('forge-artifacts','export',s,{id,versionId})
  },
  // Only scoped, opaque picker handles. Main validates all request fields,
  // workspace paths, active identity and enabled local command metadata.
  references:{
    query:(s,v)=>ipcRenderer.invoke('composer-references','query',s,v),
    cancel:(s,v)=>ipcRenderer.invoke('composer-references','cancel',s,v)
  },
  // Narrow, byte-only image interface; it cannot read a filesystem path or URL.
  images:{
    import:(s,v)=>v?.bytes instanceof Uint8Array&&v.bytes.byteLength>0&&v.bytes.byteLength<=20*1024*1024&&
      ['image/png','image/jpeg','image/webp'].includes(v.mime)&&Object.keys(v).every(k=>k==='bytes'||k==='mime')?
      ipcRenderer.invoke('user-images','import',s,{mime:v.mime,bytes:v.bytes}):Promise.resolve({error:'图片格式或大小不支持'}),
    preview:(s,id,full=false)=>ipcRenderer.invoke('user-images','preview',s,{id,full}),
    draft:(s,ids)=>ipcRenderer.invoke('user-images','draft',s,ids),
    reuse:(s,turnId,id)=>ipcRenderer.invoke('user-images','reuse',s,{turnId,id})
  },
  // Byte-only document intake and scoped encrypted extracts. Never accept a
  // renderer-supplied filesystem path, URL, script or unbounded buffer.
  documents:{
    import:(s,v)=>v?.bytes instanceof Uint8Array&&v.bytes.byteLength>0&&v.bytes.byteLength<=16*1024*1024&&typeof v.name==='string'&&v.name.length<=160&&Object.keys(v).every(k=>k==='bytes'||k==='name')?
      ipcRenderer.invoke('user-documents','import',s,{name:v.name,bytes:v.bytes}):Promise.resolve({error:'文件格式或大小不支持'}),
    preview:(s,id)=>ipcRenderer.invoke('user-documents','preview',s,{id}),
    draft:(s,ids)=>ipcRenderer.invoke('user-documents','draft',s,ids),
    reuse:(s,turnId,id)=>ipcRenderer.invoke('user-documents','reuse',s,{turnId,id})
  },
  subscribe:fn=>{
    const handler=(_,data)=>fn(data)
    ipcRenderer.on('state',handler)
    return ()=>ipcRenderer.removeListener('state',handler)
  }
})
