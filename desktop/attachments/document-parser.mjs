import {validateDocumentInput,validateDocumentOutput,DocumentResult,documentLimits as L} from './document-limits.mjs'
import {decodeDocumentText} from './document-xml.mjs'
import {inspectOffice} from './document-office.mjs'
import {inspectPdf} from './document-pdf.mjs'
import {readLegacyCfb} from './document-cfb.mjs'
import {inspectLegacyDoc} from './document-legacy-doc.mjs'
import {inspectLegacyPpt} from './document-legacy-ppt.mjs'
import {inspectLegacyXls} from './document-legacy-xls.mjs'
import {inspectRtf} from './document-rtf.mjs'
import {inspectOdf} from './document-odf.mjs'
export {documentKind,documentLimits,documentTextExtensions,documentStructuredExtensions,validateDocumentInput,validateDocumentOutput} from './document-limits.mjs'
export async function inspectDocument(input){
  const kind=validateDocumentInput(input),bytes=Buffer.from(input.bytes)
  let result
  if(kind==='text'){
    const text=decodeDocumentText(bytes)
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw Error('二进制或含无效控制字符的文件不能作为纯文本')
    // Files are analyzed strictly as literals. Never eval code, parse JSON
    // as a configuration, trigger CSV formulas, or navigate HTML links.
    const r=new DocumentResult(kind)
    let start=0,line=1
    while(start<text.length){
      let end=Math.min(start+L.sectionChars,text.length),nl=end<text.length?text.lastIndexOf('\n',end-1):-1
      if(nl>=start+Math.floor(L.sectionChars/2))end=nl+1
      // Avoid splitting a surrogate pair at the chunk boundary.
      if(end<text.length&&/[\ud800-\udbff]/.test(text[end-1]))end--
      const chunk=text.slice(start,end),lines=(chunk.match(/\n/g)||[]).length
      if(!r.add('文本 '+(r.sections.length+1)+' · 第 '+line+' 行起',chunk)){if(end<text.length)r.truncated=true;break}
      line+=lines;start=end
      if(r.sections.length>=L.sections&&start<text.length){r.truncated=true;break}
    }
    if(!r.sections.length)r.warn('文件未包含可提取文字。')
    r.warn('内容按纯文字读取：未执行代码、公式、脚本或外部链接。')
    result=r.result()
  }else if(kind==='pdf')result=await inspectPdf(bytes)
  else if(kind==='doc')result=inspectLegacyDoc(readLegacyCfb(kind,bytes))
  else if(kind==='ppt')result=inspectLegacyPpt(readLegacyCfb(kind,bytes))
  else if(kind==='xls')result=inspectLegacyXls(readLegacyCfb(kind,bytes))
  else if(kind==='rtf')result=inspectRtf(bytes)
  else if(['odt','ods','odp'].includes(kind))result=inspectOdf(kind,bytes)
  else result=inspectOffice(kind,bytes)
  return validateDocumentOutput(result)
}
