
/** Trusted Manbo renderer text editing only. Never register on a guest WC. */
const editableControls=new Set(['text-area','input-text','input-search','input-email','input-url','input-telephone','input-number','input-password'])
const groups=[
  [['undo','撤销','CmdOrCtrl+Z','canUndo'],['redo','重做','CmdOrCtrl+Y','canRedo']],
  [['cut','剪切','CmdOrCtrl+X','canCut'],['copy','复制','CmdOrCtrl+C','canCopy'],['paste','粘贴','CmdOrCtrl+V','canPaste']],
  [['selectAll','全选','CmdOrCtrl+A','canSelectAll']]
]

export function textEditMenuTemplate(params,contents,isCurrent=()=>true){
  if(!params?.isEditable||!editableControls.has(params.formControlType))return []
  const flags=params.editFlags||{},password=params.formControlType==='input-password'
  return groups.flatMap((group,index)=>[
    ...(index?[{type:'separator'}]:[]),
    ...group.map(([action,label,accelerator,flag])=>{
      const enabled=flags[flag]===true&&!(password&&(action==='cut'||action==='copy'))
      return {id:action,label,accelerator,registerAccelerator:false,enabled,click:()=>{
        // Native editor commands target the trusted host, never whichever
        // BrowserView or guest happens to be globally focused.
        if(enabled&&isCurrent())contents[action]()
      }}
    })
  ])
}

export function registerTextEditContextMenu(window,Menu){
  const contents=window.webContents
  function currentFrame(frame){
    if(window.isDestroyed()||contents.isDestroyed()||!frame||frame.detached)return false
    const main=contents.mainFrame
    return !!main&&main.processId===frame.processId&&main.routingId===frame.routingId
  }
  function contextMenu(event,params){
    if(!currentFrame(params?.frame))return
    // Bind the native editor to the top-level app frame captured by Chromium.
    // No renderer IPC, selection text, clipboard reads or guest registration.
    const frame=params.frame
    const template=textEditMenuTemplate(params,contents,()=>currentFrame(frame))
    if(!template.length)return
    // Prevent any secondary context menu and open the standard native popup.
    event.preventDefault?.()
    const opts={window}
    if(Number.isInteger(params.x)&&Number.isInteger(params.y)&&params.x>=0&&params.y>=0){opts.x=params.x;opts.y=params.y}
    Menu.buildFromTemplate(template).popup(opts)
  }
  contents.on('context-menu',contextMenu)
  return ()=>contents.removeListener('context-menu',contextMenu)
}
