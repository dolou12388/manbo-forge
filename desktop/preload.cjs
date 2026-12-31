const {contextBridge,ipcRenderer,webUtils}=require('electron')
contextBridge.exposeInMainWorld('manbo',{
  invoke:(type,value,sessionId)=>ipcRenderer.invoke('action',type,value,sessionId),
  clickDiagnostics:{
    status:scope=>ipcRenderer.invoke('click-diagnostic-control','status',scope),
    start:scope=>ipcRenderer.invoke('click-diagnostic-control','start',scope),
    stop:scope=>ipcRenderer.invoke('click-diagnostic-control','stop',scope),
    export:scope=>ipcRenderer.invoke('click-diagnostic-control','export',scope),
    sample:(scope,data)=>ipcRenderer.invoke('click-diagnostic-sample',scope,data),
    subscribe:fn=>{const h=(_event,data)=>fn(data);ipcRenderer.on('click-diagnostic-status',h);return()=>ipcRenderer.removeListener('click-diagnostic-status',h)},
    onMark:fn=>{const h=(_event,scope)=>fn(scope);ipcRenderer.on('click-diagnostic-mark',h);return()=>ipcRenderer.removeListener('click-diagnostic-mark',h)}
  },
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
  deliveries:{list:(s,turnId)=>ipcRenderer.invoke('delivery-files','list',s,{turnId}),act:(s,turnId,id,op)=>ipcRenderer.invoke('delivery-files',op,s,{turnId,id})},
  artifacts:{
    list:s=>ipcRenderer.invoke('forge-artifacts','list',s,{}),
    pick:s=>ipcRenderer.invoke('forge-artifacts','pick',s,{}),
    preview:(s,id,versionId,page=1)=>ipcRenderer.invoke('forge-artifacts','preview',s,{id,versionId,page}),
    compare:(s,id,fromVersionId,toVersionId)=>ipcRenderer.invoke('forge-artifacts','compare',s,{id,fromVersionId,toVersionId}),
    page:(s,id,versionId,token,options={})=>ipcRenderer.invoke('forge-artifacts','page',s,{id,versionId,token,historical:options.historical===true,turnId:options.turnId,deliveryId:options.deliveryId}),
    pageControl:(s,token,action,value)=>ipcRenderer.invoke('forge-artifacts','pageControl',s,{token,action,value}),
    systemBrowser:(s,id)=>ipcRenderer.invoke('forge-artifacts','systemBrowser',s,{id}),
    pageBounds:(s,token,bounds)=>ipcRenderer.invoke('forge-artifacts','pageBounds',s,{token,bounds}),
    pageClose:(s,token)=>ipcRenderer.invoke('forge-artifacts','pageClose',s,{token}),
    text:(s,id,versionId,page,query,hit)=>ipcRenderer.invoke('forge-artifacts','text',s,{id,versionId,page,query,hit}),
    source:(s,id,versionId,options)=>ipcRenderer.invoke('forge-artifacts','source',s,{id,versionId,...(options?{historical:options.historical===true,turnId:options.turnId,deliveryId:options.deliveryId}:{})}),
    restore:(s,id,versionId)=>ipcRenderer.invoke('forge-artifacts','restore',s,{id,versionId}),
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
  // The renderer can pass a real, OS-backed File, never a path. Chromium
  // withholds paths from JS-created Blobs. Only this isolated bridge forwards
  // the browser-attested path; no path or handle is returned to the renderer.
  documents:{
    reference:(s,file)=>{
      try{
        const p=webUtils.getPathForFile(file)
        if(!p)return Promise.resolve({error:'此附件需要本地原文件，请用文件选择器或从资源管理器拖入。',requiresLocalFile:true})
        if(typeof file.name!=='string'||file.name.length>160||!Number.isSafeInteger(file.size)||file.size<1||file.size>512*1024*1024)throw Error()
        return ipcRenderer.invoke('user-document-reference',s,{path:p,name:file.name,size:file.size,lastModified:file.lastModified})
      }catch{return Promise.resolve({error:'此附件需要本地原文件，请用文件选择器或从资源管理器拖入。'})}
    },
    locate:(s,id)=>ipcRenderer.invoke('user-documents','locate',s,{id}),
    chunk:(s,id,offset)=>ipcRenderer.invoke('user-documents','chunk',s,{id,offset}),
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
