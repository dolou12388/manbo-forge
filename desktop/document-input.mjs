import {planImport,RAW_BATCH_BYTES,isLargeLocalImage} from './image-input.mjs'
import {documentTextExtensions,documentStructuredExtensions,referenceDocumentKind,documentLimits} from './attachments/document-limits.mjs'

export const MAX_DOCUMENT_COUNT=20,MAX_DOCUMENT_BYTES=documentLimits.raw,MAX_REFERENCE_BYTES=512*1024*1024,MODEL_DOCUMENT_CHARS=30000
// Aligned with the local text / Office / PDF parser. MIME alone cannot select a parser.
const extensions=new Set([...documentTextExtensions,...documentStructuredExtensions])
const imageExtensions=new Set(['png','jpg','jpeg','webp'])
const directImageTypes=new Set(['image/png','image/jpeg','image/webp'])
const ext=name=>name.split('.').pop().toLowerCase()
export const DOCUMENT_ACCEPT=[...extensions].map(x=>'.'+x).join(',')
export function isImageFile(file){return directImageTypes.has(String(file?.type||'').toLowerCase())||imageExtensions.has(ext(String(file?.name||'')))}

export function planDocuments(files,count=0,rawAlready=0){
  if(files.length+count>MAX_DOCUMENT_COUNT)throw Error('每条消息最多 20 个附件，请分批发送。')
  const items=[];let total=rawAlready
  for(const file of files){
    const name=String(file.name||'')
    // Never accept a path, URL, control character or ambiguous file name from the renderer.
    if(!name||name.length>160)throw Error('文件名过长或无效。')
    if(isImageFile(file)&&!isLargeLocalImage(name,file.size))throw Error('图片请通过图片入口添加。')
    const kind=referenceDocumentKind(name)
    if(!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_REFERENCE_BYTES)throw Error('文件为空或超过单件 512 MiB。')
    const reference=kind==='file'||/^image\//i.test(file?.type||'')||file.size>MAX_DOCUMENT_BYTES||total+file.size>RAW_BATCH_BYTES
    if(!reference)total+=file.size
    items.push({file,name,reference})
  }
  return items
}

export function planAttachments(files,imageRefs=[],documentRefs=[]){
  const images=[],documents=[]
  for(const file of files)(isImageFile(file)&&!isLargeLocalImage(file.name,file.size)?images:documents).push(file)
  if(images.length)planImport(images,imageRefs.length)
  if(imageRefs.length+documentRefs.length+files.length>MAX_DOCUMENT_COUNT)throw Error('每条消息最多 20 个附件，请分批发送。')
  const total=[...imageRefs,...documentRefs.filter(r=>!r.localReference)].reduce((sum,r)=>sum+(r.rawBytes||r.bytes||0),0)+images.reduce((sum,f)=>sum+f.size,0)
  if(total>RAW_BATCH_BYTES)throw Error('图片与已提取文件合计最多 32 MiB，请分批发送。')
  const refs=planDocuments(documents,documentRefs.length,total).filter(x=>x.reference).map(x=>x.file)
  return {images,documents,...(refs.length?{localFiles:new Set(refs)}:{})}
}

export function documentSendIssue({count,command,working,failed}){
  if(working)return '正在处理附件，请稍候。'
  if(failed)return '请先确认文件导入结果，再发送。'
  if(count&&command)return '文件不会发给搜索引擎。请移除文件，或改为普通对话。'
  return ''
}

export function attachmentSize(bytes){
  if(!Number.isSafeInteger(bytes)||bytes<1)return ''
  const unit=bytes<1024?[1,'B']:bytes<1048576?[1024,'KiB']:[1048576,'MiB']
  return (bytes/unit[0]).toLocaleString('zh-CN',{maximumFractionDigits:unit[0]===1?0:1})+' '+unit[1]
}
export function documentLabel(ref){
  const units={pdf:'页',xlsx:'张工作表',pptx:'张幻灯片'}
  if(ref.localReference)return isLargeLocalImage(ref.name,ref.rawBytes)?'本地引用 · 未作为视觉输入':ref.kind==='text'?'本地引用 · 按需读取':'本地引用 · 未解析'
  const type=ref.kind==='text'?'文本':String(ref.kind||'').toUpperCase()
  const sections=units[ref.kind]&&Number(ref.sectionCount)>0?' · '+ref.sectionCount+' '+units[ref.kind]:''
  const chars=Math.max(0,Number(ref.chars)||0)
  return [type+sections,chars?chars.toLocaleString('zh-CN')+' 字符':'未提取文字'].filter(Boolean).join(' · ')
}

export function documentBudget(refs){
  const total=refs.reduce((sum,ref)=>sum+Math.max(0,Number(ref.chars)||0),0)
  return total>MODEL_DOCUMENT_CHARS
}
