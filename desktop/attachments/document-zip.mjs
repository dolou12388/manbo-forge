// Narrow OOXML ZIP reader. No extraction onto a filesystem, no ZIP64,
// no multi-disk/archive encryption, no ambiguous names, no overlapping extents.
import {inflateRawSync,crc32} from 'node:zlib'
import {documentLimits as L} from './document-limits.mjs'
const bad=()=>{throw Error('Office 容器损坏、格式不支持或压缩内容超限')}
const validName=n=>n.length>0&&n.length<=512&&!/[\\:\u0000-\u001f\u007f%?#]/.test(n)&&!n.startsWith('/')&&!n.split('/').some((p,i,a)=>p==='.'||p==='..'||!p&&i!==a.length-1)
const macro=n=>/(^|\/)(?:vba[^/]*|activex|embeddings|externallinks|oleobjects|customui)(?:\/|\.|$)|\.(?:exe|dll|js|vbs|xlsm|docm|pptm)$/i.test(n)||/\.bin$/i.test(n)&&!/^(word|xl|ppt)\/printerSettings\/printerSettings[1-9]\d*\.bin$/i.test(n)
export function readOfficeZip(bytes){return readZip(bytes,false)}
// ODF shares the same bounded ZIP verifier. The caller validates ODF semantics;
// never extract filenames to disk or pass non-XML content to another decoder.
export function readOdfZip(bytes){return readZip(bytes,true)}
function readZip(bytes,odf){
  const b=Buffer.from(bytes),files=new Map(),raws=new Map()
  if(b.length<22||b.readUInt32LE(0)!==0x04034b50)bad()
  const eof=b.length-22
  // Comments are excluded to avoid ambiguous EOCD/local interpretation.
  if(b.readUInt32LE(eof)!==0x06054b50||b.readUInt16LE(eof+4)||b.readUInt16LE(eof+6)||b.readUInt16LE(eof+20))bad()
  const n=b.readUInt16LE(eof+8),size=b.readUInt32LE(eof+12),cd=b.readUInt32LE(eof+16)
  if(!n||n!==b.readUInt16LE(eof+10)||n>L.zipEntries||cd+size!==eof||cd===0)bad()
  let off=cd,total=0
  const names=new Set(),ranges=[]
  for(let i=0;i<n;i++){
    if(off+46>eof||b.readUInt32LE(off)!==0x02014b50)bad()
    const made=b.readUInt16LE(off+4),needed=b.readUInt16LE(off+6),flags=b.readUInt16LE(off+8),method=b.readUInt16LE(off+10),check=b.readUInt32LE(off+16),comp=b.readUInt32LE(off+20),raw=b.readUInt32LE(off+24),fl=b.readUInt16LE(off+28),el=b.readUInt16LE(off+30),cl=b.readUInt16LE(off+32),ext=b.readUInt32LE(off+38),local=b.readUInt32LE(off+42),end=off+46+fl+el+cl
    // Only store/deflate; permit deflate-level, UTF8, streaming descriptor.
    if(needed>20||flags&~0x080e||![0,8].includes(method)||method===0&&(comp!==raw||flags&6)||b.readUInt16LE(off+34)||end>eof||!fl||local+30>cd||((made>>8)===3&&((ext>>>16)&0xf000)!==0&&![0x4000,0x8000].includes((ext>>>16)&0xf000)))bad()
    const nameBytes=b.subarray(off+46,off+46+fl)
    let name;try{name=new TextDecoder('utf-8',{fatal:true}).decode(nameBytes)}catch{bad()}
    if(!validName(name)||names.has(name.toLowerCase()))bad();names.add(name.toLowerCase())
    if(macro(name))throw Error('拒绝宏、OLE/ActiveX、外部工作簿链接或嵌入式可执行内容')
    const isXml=/\.(?:xml|rels)$/i.test(name)||(odf&&name==="manifest.rdf")
    if((total+=raw)>L.zipExpanded||raw>L.zipExpanded||isXml&&raw>L.xml||raw>1024*1024&&raw>comp*160||name.endsWith('/')&&(raw!==0||comp!==0))bad()
    if(b.readUInt32LE(local)!==0x04034b50||b.readUInt16LE(local+4)!==needed||b.readUInt16LE(local+6)!==flags||b.readUInt16LE(local+8)!==method||b.readUInt16LE(local+26)!==fl)bad()
    const extra=b.readUInt16LE(local+28),start=local+30+fl+extra,last=start+comp
    if(odf&&name==='mimetype'&&(local!==0||method!==0||extra!==0||flags&8||raw>128))bad()
    if(last>cd||!b.subarray(local+30,local+30+fl).equals(nameBytes))bad()
    let endLocal=last
    if(flags&8){
      const descriptorFields=b.readUInt32LE(local+14)|b.readUInt32LE(local+18)|b.readUInt32LE(local+22)
      if(descriptorFields&&(b.readUInt32LE(local+14)!==check||b.readUInt32LE(local+18)!==comp||b.readUInt32LE(local+22)!==raw))bad()
      // descriptor signature optional; values must match trusted central record.
      if(endLocal+12>cd)bad()
      if(b.readUInt32LE(endLocal)===0x08074b50)endLocal+=4
      if(endLocal+12>cd||b.readUInt32LE(endLocal)!==check||b.readUInt32LE(endLocal+4)!==comp||b.readUInt32LE(endLocal+8)!==raw)bad()
      endLocal+=12
    }else if(b.readUInt32LE(local+14)!==check||b.readUInt32LE(local+18)!==comp||b.readUInt32LE(local+22)!==raw)bad()
    ranges.push([local,endLocal])
    raws.set(name,{method,start,last,raw,check,isXml});off=end
  }
  if(off!==eof)bad()
  ranges.sort((a,b)=>a[0]-b[0])
  if(ranges[0][0]!==0||ranges.at(-1)[1]!==cd||ranges.some((r,i)=>i>0&&r[0]!==ranges[i-1][1]))bad()
  // Validate every entry, including unused attachments, but retain only XML.
  for(const [n,r] of raws){
    let out
    try{if(r.method===0)out=b.subarray(r.start,r.last);else{
      const result=inflateRawSync(b.subarray(r.start,r.last),{maxOutputLength:Math.max(1,r.raw),info:true})
      if(result.engine.bytesWritten!==r.last-r.start)bad()
      out=result.buffer
    }}catch{bad()}
    if(out.length!==r.raw||crc32(out)!==r.check)bad()
    if(r.isXml||(odf&&n==='mimetype'))files.set(n,out)
  }
  if(odf){
    if(!files.has('mimetype')||!files.has('META-INF/manifest.xml')||!files.has('content.xml'))bad()
    return {files,names:new Set(raws.keys())}
  }
  if(!files.has('[Content_Types].xml')||!files.has('_rels/.rels'))bad()
  return files
}
