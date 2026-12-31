// UI routing only. Main-process brokers revalidate the receipt and scope for every action.
export const isHtmlDelivery=item=>/\.html?$/i.test(item?.name||'')
export function deliveryPrimary(item,mode){
  if(isHtmlDelivery(item))return mode==='system'?'systemBrowser':'page'
  if(item.state==='missing')return 'current'
  return item.canOpen?'open':item.previewId?'preview':'menu'
}
export function deliveryStatus(item){
  if(item.state==='missing')return '找不到文件'
  if(item.state==='changed'||item.state==='replaced')return '文件已更新'
  return ''
}
// For a live page, an arriving snapshot must not destroy the guest (unsaved form state).
export function pageIdentity(itemId,deliveryId,historicalVersion){
  return JSON.stringify([deliveryId&&!historicalVersion?null:itemId||null,deliveryId||null,historicalVersion||null])
}
export function versionForTarget(items,target){
  if(!target?.versionId)return null
  const matches=items.filter(x=>x.kind==='html'&&x.versions?.some(v=>v.turnId===target.turnId&&v.id===target.versionId&&v.state==='snapshot'))
  return matches.length===1?matches[0]:null
}

export function artifactVersion(item,pin){
  const versions=item?.versions||[],latest=versions.find(v=>v.id===item?.latestVersionId)||versions[0]
  return versions.find(v=>v.id===pin)||(pin&&item?.kind==='html'?null:latest)
}
