import {planImport,RAW_BATCH_BYTES} from './image-input.mjs'
import {documentTextExtensions,documentKind,documentLimits} from './attachments/document-limits.mjs'

export const MAX_DOCUMENT_COUNT=6,MAX_DOCUMENT_BYTES=documentLimits.raw,MODEL_DOCUMENT_CHARS=30000
// Aligned with the local text / Office / PDF parser. MIME alone cannot select a parser.
const extensions=new Set([...documentTextExtensions,'pdf','docx','xlsx','pptx'])
const imageExtensions=new Set(['png','jpg','jpeg','webp'])
const ext=name=>name.split('.').pop().toLowerCase()
export const DOCUMENT_ACCEPT=[...extensions].map(x=>'.'+x).join(',')
export function isImageFile(file){return /^image\//i.test(file?.type||'')||imageExtensions.has(ext(String(file?.name||'')))}

export function planDocuments(files,count=0){
  if(files.length+count>MAX_DOCUMENT_COUNT)throw Error('每条消息最多 6 个文件，请分批发送。')
  const items=[];let total=0
  for(const file of files){
    const name=String(file.name||'')
    // Never accept a path, URL, control character or ambiguous file name from the renderer.
    if(!name||name.length>160)throw Error('文件名过长或无效。')
    documentKind(name)
    if(!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_DOCUMENT_BYTES)throw Error('文件为空或超过单件 16 MiB。')
    total+=file.size;if(total>RAW_BATCH_BYTES)throw Error('文件原始大小合计超过 32 MiB。')
    items.push({file,name})
  }
  return items
}

export function planAttachments(files,imageRefs=[],documentRefs=[]){
  const images=[],documents=[]
  for(const file of files)(isImageFile(file)?images:documents).push(file)
  if(images.length)planImport(images,imageRefs.length)
  if(documents.length)planDocuments(documents,documentRefs.length)
  const total=[...imageRefs,...documentRefs].reduce((sum,ref)=>sum+(ref.rawBytes||ref.bytes||0),0)+files.reduce((sum,f)=>sum+f.size,0)
  if(total>RAW_BATCH_BYTES)throw Error('图片与文件原始大小合计最多 32 MiB，请分批发送。')
  return {images,documents}
}

export function documentSendIssue({count,command,working,failed}){
  if(working)return '正在处理附件，请稍候。'
  if(failed)return '请先确认文件导入结果，再发送。'
  if(count&&command)return '文件不会发给搜索引擎。请移除文件，或改为普通对话。'
  return ''
}

export function documentLabel(ref){
  const units={pdf:'页',xlsx:'张工作表',pptx:'张幻灯片'}
  const type=ref.kind==='text'?'文本':String(ref.kind||'').toUpperCase()
  const sections=units[ref.kind]&&Number(ref.sectionCount)>0?' · '+ref.sectionCount+' '+units[ref.kind]:''
  const chars=Math.max(0,Number(ref.chars)||0)
  return [type+sections,chars?chars.toLocaleString('zh-CN')+' 字符':'未提取文字'].filter(Boolean).join(' · ')
}

export function documentBudget(refs){
  const total=refs.reduce((sum,ref)=>sum+Math.max(0,Number(ref.chars)||0),0)
  return total>MODEL_DOCUMENT_CHARS
}
