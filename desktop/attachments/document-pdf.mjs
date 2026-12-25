import {DocumentResult,documentLimits as L} from './document-limits.mjs'
import {pdfAsset} from './document-assets.mjs'
class BuiltinData {
  async fetch({kind,filename}){return pdfAsset(kind==='cMapUrl'?'cMap':kind==='standardFontDataUrl'?'standardFontData':kind,filename)}
}
class NoRendering {
  create(){throw Error('PDF rendering is prohibited for document extraction')}
  destroy(){}
}
export async function inspectPdf(bytes){
  // Only local bytes; no URL, scripting/viewer, render, annotation or action
  // API. No remote URL or document-controlled data asset is ever resolved.
  if(Buffer.from(bytes.subarray(0,5)).toString()!=='%PDF-'||!Buffer.from(bytes.subarray(Math.max(0,bytes.length-2048))).includes(Buffer.from('%%EOF')))throw Error('文件不是完整的 PDF')
  const res=new DocumentResult('pdf')
  let task,doc
  try{
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs') // registers bundled fake-worker implementation; no second JS file/network
    const {getDocument,VerbosityLevel}=await import('pdfjs-dist/legacy/build/pdf.mjs')
    task=getDocument({data:new Uint8Array(bytes),verbosity:VerbosityLevel.ERRORS,stopAtErrors:true,
      isEvalSupported:false,useWasm:false,useSystemFonts:false,disableFontFace:true,disableAutoFetch:true,disableStream:true,disableRange:true,
      useWorkerFetch:false,cMapPacked:true,BinaryDataFactory:BuiltinData,CanvasFactory:NoRendering,FilterFactory:NoRendering,enableXfa:false})
    doc=await task.promise
    const num=Math.min(L.pages,doc.numPages)
    if(doc.numPages>num)res.truncated=true
    let noText=0
    for(let number=1;number<=num;number++){
      const p=await doc.getPage(number),reader=p.streamTextContent({includeMarkedContent:false,disableNormalization:false}).getReader()
      let text='',truncated=false
      try{
        for(;;){
          const {value,done}=await reader.read();if(done)break
          for(const x of value.items){
            if(typeof x.str!=='string')continue
            const s=x.str+(x.hasEOL?'\n':' ')
            if(text.length+s.length>L.sectionChars){text+=s.slice(0,L.sectionChars-text.length);truncated=true;break}
            text+=s
          }
          if(truncated)break
        }
      }finally{if(truncated)await reader.cancel().catch(()=>{});reader.releaseLock();p.cleanup()}
      text=text.trim()
      if(!text){noText++;res.warn('第 '+number+' 页未提取到可用文字（可能为扫描或图片页），未执行 OCR。')}
      if(!res.add('第 '+number+' 页',text,truncated)){if(number<num)res.truncated=true;break}
    }
    if(noText)res.warn('共 '+noText+' 个已检查页面无可提取文字。')
    res.warn('仅提取 PDF 文字，未渲染图片、运行脚本、读取附件或执行 OCR；排版和阅读顺序可能与原文不同。')
    return res.result()
  }catch(e){if(e?.name==='PasswordException')throw Error('不支持加密或受密码保护的 PDF');throw Error('无法安全解析 PDF 文字，文件可能已损坏或使用不支持的字体/编码')}
  finally{await task?.destroy().catch(()=>{})}
}
