// File clipboard representations only. Never evaluate clipboard HTML, follow URLs,
// or pass user filesystem paths to preload. The main process independently validates bytes.
export const MAX_IMAGE_COUNT=8, RAW_IMAGE_BYTES=20*1024*1024, RAW_BATCH_BYTES=32*1024*1024
// A filename cannot establish valid pixels. This describes an unparsed
// native reference candidate only; the 20 MiB image-byte gate never changes.
export function isLargeLocalImage(name,size){
  return typeof name==='string'&&/\.(png|jpe?g|webp)$/i.test(name)&&Number.isSafeInteger(size)&&size>RAW_IMAGE_BYTES
}
const accepted=new Set(['image/png','image/jpeg','image/webp'])
export function transferFiles(transfer){
  if(!transfer)return []
  // Chromium can expose the same clipboard image as both a FileList and an item.
  // Choose one representation rather than deduping by name, dimensions or byte length.
  const files=Array.from(transfer.files||[])
  return files.length?files:Array.from(transfer.items||[]).filter(x=>x.kind==='file').map(x=>x.getAsFile()).filter(Boolean)
}
export function planImport(files,count=0){
  if(!files.length)throw Error('没有可导入的图片。')
  if(files.length+count>MAX_IMAGE_COUNT)throw Error('每条消息最多 8 张图片，请分批发送。')
  let total=0
  return files.map(file=>{
    const mime=file.type?.toLowerCase()||({png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp'}[String(file.name||'').split('.').pop().toLowerCase()])
    if(!accepted.has(mime))throw Error('请选择静态 PNG、JPEG 或 WebP 图片。')
    if(!Number.isSafeInteger(file.size)||file.size<1||file.size>RAW_IMAGE_BYTES)throw Error('图片为空或超过单张 20 MiB。')
    total+=file.size
    if(total>RAW_BATCH_BYTES)throw Error('本批图片超过 32 MiB，请减少图片。')
    return {file,mime}
  })
}
export function reordered(ids,from,to){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=ids.length||to>=ids.length||from===to)return ids
  const next=ids.slice();next.splice(to,0,next.splice(from,1)[0]);return next
}
export function nextImageIds(refs){return refs.map(ref=>ref.id)}
export function imageSendIssue({count,command,capability,working,failed}){
  if(working)return '正在处理图片，请稍候。'
  if(failed)return '请先确认图片导入结果，再发送。'
  if(!count)return ''
  if(command)return '图片不会发给搜索引擎。请移除图片，或改为普通对话。'
  if(capability==='unsupported')return '当前模型不支持图片，请切换模型或移除图片。'
  return ''
}
