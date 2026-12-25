// Chromium's OS file drag advertises only types during dragover; file bytes
// and actual File objects become accessible at drop. Plain text, links and
// selections must retain their native drag/drop behavior.
export function carriesFiles(transfer){
  return !!transfer&&(Array.from(transfer.types||[]).includes('Files')||
    !!transfer.files?.length||Array.from(transfer.items||[]).some(item=>item.kind==='file'))
}

// Popup menus and approval views inside the conversation surface are not
// upload targets. All other events outside the surface are navigation-blocked
// by the global guard but never passed to the attachment broker.
export function acceptsFileDrop(event,sessionId,enabled){
  if(!sessionId||!enabled||!carriesFiles(event?.dataTransfer))return false
  const boundary=event.currentTarget,target=event.target,element=target?.nodeType===3?target.parentElement:target
  return !!(boundary?.dataset?.dropSession===sessionId&&boundary.contains(target)&&
    !element?.closest?.('[data-no-attachment-drop],dialog,[role="dialog"],[role="menu"],.menu,.browser-review'))
}
