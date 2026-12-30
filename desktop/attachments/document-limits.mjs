export const documentLimits=Object.freeze({raw:16*1024*1024,zipEntries:2048,zipExpanded:48*1024*1024,xml:8*1024*1024,sections:128,chars:65536,bytes:128*1024,sectionChars:16384,sectionBytes:32768,pages:128,cells:20000,xmlNodes:350000,xmlDepth:128,deadline:20000})
export const documentTextExtensions=Object.freeze(('txt md markdown log csv tsv json jsonl yaml yml toml ini cfg conf xml html htm css scss less js jsx ts tsx mjs cjs py java kt kts c h cpp hpp cs go rs rb php sql sh ps1 bat cmd vue svelte r swift dart').split(' '))
export const documentStructuredExtensions=Object.freeze(['pdf','docx','xlsx','pptx','doc','xls','ppt','rtf','odt','ods','odp'])
const kinds=new Set(['text',...documentStructuredExtensions])
function validateBase(name){
  if(typeof name!=='string'||name.length<1||name.length>255||name.trim()!==name||/[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name)||/[ .]$/.test(name)||/^\.+$/.test(name))throw Error('文件名称无效，仅接收文件名')
}
export function documentKind(name){
  validateBase(name)
  const ext=name.slice(name.lastIndexOf('.')+1).toLowerCase()
  if(!name.includes('.'))throw Error('不支持此文件类型')
  if(documentStructuredExtensions.includes(ext))return ext
  if(documentTextExtensions.includes(ext))return 'text'
  throw Error('不支持此文件类型；仅支持安全文本、PDF、DOCX/XLSX/PPTX、DOC/XLS/PPT、RTF、ODT/ODS/ODP 的受支持只读子集')
}
// A format with no parser can still be attached by name as a private local
// reference. Never route its bytes through a parser or visual model.
export function referenceDocumentKind(name){
  validateBase(name)
  const ext=name.includes('.')?name.slice(name.lastIndexOf('.')+1).toLowerCase():''
  if(!ext||!documentTextExtensions.includes(ext)&&!documentStructuredExtensions.includes(ext))return 'file'
  return documentKind(name)
}
export function validateDocumentInput({name,bytes}={}){
  const kind=documentKind(name)
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>documentLimits.raw||(typeof SharedArrayBuffer!=='undefined'&&bytes.buffer instanceof SharedArrayBuffer))throw Error('文件大小须在 1 字节至 16 MiB')
  return kind
}
export function trimText(value,chars,bytes){
  const str=String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').normalize('NFC')
  let text=str.slice(0,Math.max(0,chars))
  if(text.length&&/[\ud800-\udbff]$/.test(text))text=text.slice(0,-1)
  if(Buffer.byteLength(text)>bytes){
    let end=Buffer.from(text).subarray(0,Math.max(0,bytes));let n=end.length
    if(n&&(end[n-1]&0x80)){let i=n-1;while(i>=0&&(end[i]&0xc0)===0x80)i--;if(i>=0){const lead=end[i];const units=(lead&0xe0)===0xc0?2:(lead&0xf0)===0xe0?3:4;if(n-i<units)n=i}}
    text=end.subarray(0,n).toString('utf8')
  }
  return {text,truncated:text!==str}
}
export class DocumentResult{
  constructor(kind){this.kind=kind;this.sections=[];this.warnings=[];this.truncated=false;this.chars=0;this.bytes=0}
  warn(w){if(typeof w==='string'&&this.warnings.length<130&&!this.warnings.includes(w))this.warnings.push(w.slice(0,256))}
  add(label,value,force=false){
    if(this.sections.length>=documentLimits.sections){this.truncated=true;return false}
    const {text,truncated}=trimText(value,Math.min(documentLimits.sectionChars,documentLimits.chars-this.chars),Math.min(documentLimits.sectionBytes,documentLimits.bytes-this.bytes))
    this.truncated||=truncated||force
    this.sections.push({label:String(label).replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,180)||'文字',text,...(truncated||force?{truncated:true}:{})});this.chars+=text.length;this.bytes+=Buffer.byteLength(text)
    return this.chars<documentLimits.chars&&this.bytes<documentLimits.bytes
  }
  result(){if(this.truncated)this.warn('提取内容已按本地预算截断，不能代表完整原文。');return {kind:this.kind,sections:this.sections,warnings:this.warnings,truncated:this.truncated}}
}
export function validateDocumentOutput(x){
  if(!x||!kinds.has(x.kind)||!Array.isArray(x.sections)||x.sections.length>documentLimits.sections||!Array.isArray(x.warnings)||x.warnings.length>130||typeof x.truncated!=='boolean')throw Error('解析结果无效')
  let chars=0,bytes=0
  for(const s of x.sections){
    if(!s||typeof s.label!=='string'||!s.label||s.label.length>180||/[\u0000-\u001f\u007f]/.test(s.label)||typeof s.text!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s.text)||s.text.length>documentLimits.sectionChars||Buffer.byteLength(s.text)>documentLimits.sectionBytes||s.truncated!==undefined&&s.truncated!==true)throw Error('解析结果超限')
    chars+=s.text.length;bytes+=Buffer.byteLength(s.text)
  }
  if(chars>documentLimits.chars||bytes>documentLimits.bytes||x.warnings.some(w=>typeof w!=='string'||w.length>256))throw Error('解析结果超限')
  return {kind:x.kind,sections:x.sections.map(s=>({label:s.label,text:s.text,...(s.truncated?{truncated:true}:{})})),warnings:[...x.warnings],truncated:x.truncated}
}
