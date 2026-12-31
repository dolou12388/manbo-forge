import {documentTextExtensions,documentStructuredExtensions} from './attachments/document-limits.mjs'

// Dispatch policy only. Authorization, content validation and successful
// decoding are still required. A shell association is not a preview handler.
export const imageTypes=Object.freeze({jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',png:'image/png'})
const text=new Set(documentTextExtensions),structured=new Set(documentStructuredExtensions)
const plain=new Set(['txt','md','markdown','log','csv','tsv'])
const native=new Set('txt md markdown rst csv tsv json yaml yml toml log pdf docx xlsx pptx odt ods odp png jpg jpeg webp bmp gif tif tiff avif mp3 wav flac m4a mp4 mov webm mkv zip'.split(' '))
export const canOpenNative=format=>native.has(format)
export function previewKind(format){
  if(Object.hasOwn(imageTypes,format))return 'image'
  if(format==='pdf')return 'pdf'
  if(structured.has(format))return 'document'
  if(format==='html'||format==='htm')return 'html'
  if(text.has(format))return plain.has(format)?'text':'code'
  return null
}

// Explain existing delivery actions without granting any new file access.
export function deliveryFallback(item){
  if(item.state||item.previewId||item.versionId)return ''
  const ext=/\.([a-z0-9]+)$/i.exec(item.name||'')?.[1].toLowerCase()
  if(!ext||previewKind(ext))return ''
  let reason
  if(ext==='svg')reason='不渲染 SVG'
  else if(['mmd','mermaid','dot','gv','drawio','puml'].includes(ext))reason='不渲染图表源码'
  else if(['gif','bmp','avif','tif','tiff'].includes(ext))reason='无内置图片预览'
  else if(['mp3','wav','flac','m4a','aac','ogg','mp4','mov','webm','mkv','avi'].includes(ext))reason='无内置播放器'
  else if(['zip','7z','rar','tar','gz'].includes(ext))reason='不读取压缩包目录'
  else return ''
  return reason+(item.canOpen?' · 可用系统应用打开':' · 可定位或复制路径')
}
