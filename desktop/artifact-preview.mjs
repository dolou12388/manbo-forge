import {documentTextExtensions,documentStructuredExtensions,validateDocumentOutput} from './attachments/document-limits.mjs'
import {inspectDocumentIsolated} from './attachments/document-client.mjs'
import {inspectImage,limits as imageLimits} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import {chromiumNormalize} from './attachments/codec.mjs'
import {projectStaticHtml} from './artifact-preview-html.mjs'

export const artifactPreviewLimits=Object.freeze({bytes:16*1024*1024,textSourceBytes:2*1024*1024,textChars:131072,pdfPages:10000})
const mimeByExt=Object.freeze({jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',png:'image/png'})
const knownText=new Set(documentTextExtensions),plain=new Set(['txt','md','markdown','log','csv','tsv'])
const office=new Set(documentStructuredExtensions.filter(x=>x!=='pdf'))
const invalid=()=>{throw Error('文件名称、类型或内容不符合安全预览要求')}
function displayExt(name){
  if(typeof name!=='string'||name.length<3||name.length>255||name.trim()!==name||/[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name)||/[ .]$/.test(name)||!name.includes('.'))invalid()
  return name.slice(name.lastIndexOf('.')+1).toLowerCase()
}
function decode(bytes){
  if(bytes.length>artifactPreviewLimits.textSourceBytes)throw Error('文本或 HTML 超过 2 MiB，请导出较小文件后预览')
  if(bytes.subarray(0,5).toString('latin1')==='%PDF-'||bytes.subarray(0,4).equals(Buffer.from([0x50,0x4b,3,4])))invalid()
  let enc='utf-8'
  if(bytes[0]===255&&bytes[1]===254)enc='utf-16le';else if(bytes[0]===254&&bytes[1]===255)enc='utf-16be'
  let text;try{text=new TextDecoder(enc,{fatal:true}).decode(bytes)}catch{throw Error('文本须为 UTF-8 或带 BOM 的 UTF-16 编码')}
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw Error('不能将二进制文件作为文本预览')
  return text
}
function pixelView(pixel,side,limit,onlyPng=false){
  if(!pixel||!['image/png',...(onlyPng?[]:['image/jpeg'])].includes(pixel.mime)||!Number.isSafeInteger(pixel.width)||!Number.isSafeInteger(pixel.height)||
    pixel.width<1||pixel.height<1||Math.max(pixel.width,pixel.height)>side||typeof pixel.data!=='string'||pixel.data.length>4*Math.ceil(limit/3)||pixel.data.length%4)invalid()
  const raw=Buffer.from(pixel.data,'base64')
  if(!raw.length||raw.length>limit||raw.toString('base64')!==pixel.data)invalid()
  // Revalidate actually returned bytes and discard even encoder-added metadata.
  const info=inspectImage(raw,pixel.mime)
  if(info.width!==pixel.width||info.height!==pixel.height||info.orientation!==1)invalid()
  return {width:info.width,height:info.height,dataUrl:'data:'+pixel.mime+';base64,'+info.clean.toString('base64')}
}
// Privileged callers pass already-authorized bytes, never user paths/URLs.
// workerPath is selected by the main process, never by renderer IPC. The
// optional second argument is a trusted backend injection seam for unit tests.
export async function buildArtifactPreview({name,bytes,page=1,signal,workerPath}={},services={}){
  const format=displayExt(name)
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>artifactPreviewLimits.bytes||bytes.buffer instanceof SharedArrayBuffer)invalid()
  if(!Number.isSafeInteger(page)||page<1||page>artifactPreviewLimits.pdfPages||format!=='pdf'&&page!==1)throw Error('预览页码无效')
  const stopped=()=>{if(signal?.aborted)throw Error('预览已取消')}
  stopped()
  const base={name,format,truncated:false,warnings:[]}
  if(knownText.has(format)){
    const source=decode(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength))
    if(format==='html'||format==='htm'){
      const {tree,blocks,truncated}=projectStaticHtml(source)
      return {...base,kind:'html',tree,blocks,truncated,warnings:['静态阅读视图仅保留文字和文档结构，不加载图片、链接、脚本或原网页样式。',...(truncated?['页面内容已按预览预算截断。']:[])]}
    }
    let text=source.slice(0,artifactPreviewLimits.textChars);if(/[\ud800-\udbff]$/.test(text))text=text.slice(0,-1)
    const truncated=text.length<source.length
    return {...base,kind:plain.has(format)?'text':'code',text,truncated,warnings:truncated?['文本已按预览预算截断。']:[]}
  }
  if(!bytes.length)invalid()
  if(Object.hasOwn(mimeByExt,format)){
    const mime=mimeByExt[format],info=inspectImage(bytes,mime)
    if(mime==='image/png')await validatePngStream(info)
    stopped()
    const result=await (services.normalize||chromiumNormalize)(info,mime)
    stopped()
    return {...base,kind:'image',...pixelView(result?.full,imageLimits.edge,imageLimits.encoded)}
  }
  if(format==='pdf'){
    const b=Buffer.from(bytes)
    if(b.subarray(0,5).toString('latin1')!=='%PDF-'||!b.subarray(-2048).includes(Buffer.from('%%EOF')))invalid()
    const render=services.renderPdf||(await import('./artifact-preview-pdf.mjs')).renderArtifactPdf
    const p=await render({bytes:b,page,signal})
    stopped()
    if(p?.page!==page||!Number.isSafeInteger(p.pageCount)||p.pageCount<page||p.pageCount>artifactPreviewLimits.pdfPages||
      typeof p.text!=='string'||p.text.length>16000||typeof p.truncated!=='boolean'||typeof p.textUnavailable!=='boolean')invalid()
    // In particular do not spread the renderer's object into a privileged DTO.
    const text=p.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ')
    return {...base,kind:'pdf',...pixelView({mime:'image/png',width:p.width,height:p.height,data:p.data},1280,4500000,true),
      page,pageCount:p.pageCount,text,truncated:p.truncated,warnings:['本页为静态图像：不运行脚本或表单，不显示批注和附件，不执行 OCR。部分特殊字体或图像编码可能无法显示。',
        ...(!text||p.textUnavailable?['本页未能提取可读文字，可查看上方页面图像。']:[]),...(p.truncated?['本页文字已按预览预算截断。']:[])]}
  }
  if(office.has(format)){
    const magic=['doc','xls','ppt'].includes(format)?[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]:format==='rtf'?[0x7b,0x5c,0x72,0x74,0x66,0x31]:[0x50,0x4b,3,4]
    if(bytes.length<magic.length||!magic.every((n,i)=>bytes[i]===n))invalid()
    const p=validateDocumentOutput(await (services.inspectDocument||inspectDocumentIsolated)({name,bytes},{workerPath,signal}))
    stopped();if(p.kind!==format)invalid()
    return {...base,kind:'document',sections:p.sections,truncated:p.truncated,warnings:['仅显示提取的文档内容，不还原原始排版、图形或媒体。',...p.warnings]}
  }
  throw Error('不支持此格式的安全预览')
}
