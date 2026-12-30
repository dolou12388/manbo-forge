// Deliberately narrow MS-DOC 97–2003 logical-text reader. It consumes only the
// validated CFB streams, never opens a document engine, a field target, a macro
// or an embedded payload. The CLX piece table determines active text, not a
// scan of historical bytes. References: MS-DOC §§2.4.1, 2.5.1–2.5.6,
// 2.8.35, 2.9.33, 2.9.73, 2.9.276 and 2.6.2.
// https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/
import {DocumentResult,documentLimits as L} from './document-limits.mjs'

const bad='旧版 Word 文档结构损坏、包含未支持的变体或超出安全限制'
const risky='拒绝旧版 Word 的加密、宏、外部链接、嵌入对象或动态字段'
const hidden='旧版 Word 包含显式隐藏或删除修订文字，无法安全确定可见正文；请另存 DOCX 后读取'
const check=(ok,message=bad)=>{if(!ok)throw Error(message)}
const asBuffer=b=>{check(b instanceof Uint8Array);return Buffer.from(b.buffer,b.byteOffset,b.byteLength)}
const range=(b,p,n)=>{check(Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>=0&&n>=0&&p<=b.length&&n<=b.length-p);return b.subarray(p,p+n)}
const u16=(b,p)=>range(b,p,2).readUInt16LE(),u32=(b,p)=>range(b,p,4).readUInt32LE()
const versionPairs=new Map([[0x00c1,0x5d],[0x00d9,0x6c],[0x0101,0x88],[0x010c,0xa4],[0x0112,0xb7]])
const MAX_CP=1_000_000,MAX_PIECES=20000,MAX_PRLS=200000

// Detect explicitly applied revision-delete/hide and binary/object character
// properties. This is not a Word layout/style interpreter. Reject unknown
// variable encodings rather than losing alignment in a property group.
function inspectPrls(b,counter){
  let p=0
  while(p<b.length){
    check(++counter.count<=MAX_PRLS)
    const sprm=u16(b,p),spra=sprm>>>13;p+=2
    let n=[1,1,2,4,2,2,0,3][spra]
    if(spra===6){
      check(![0xd608,0xd606].includes(sprm)) // extended table-definition encodings
      n=range(b,p,1)[0];p++
      check(n!==255)
    }
    const operand=range(b,p,n);p+=n
    if([0x0800,0x0811,0x083c,0x6817].includes(sprm)&&operand.some(Boolean))throw Error(hidden)
    if([0x0806,0x080a,0x0856].includes(sprm)&&operand.some(Boolean))throw Error(risky)
  }
}
function inspectChpx(word,plc,counter,cbMac){
  if(!plc.length)return
  check(plc.length>=12&&(plc.length-4)%8===0)
  const n=(plc.length-4)/8;check(n<=Math.ceil(cbMac/512)&&n<=MAX_PIECES)
  const pages=new Set()
  for(let i=0;i<n;i++){
    const first=u32(plc,i*4),end=u32(plc,(i+1)*4)
    check(first<end&&end<=cbMac)
    const pn=u32(plc,(n+1)*4+i*4)&0x003fffff;check(!pages.has(pn)&&pn*512+512<=cbMac);pages.add(pn)
    const page=range(word,pn*512,512),runs=page[511],off=(runs+1)*4
    check(runs>=1&&runs<=0x65&&off+runs<511)
    for(let j=0;j<runs;j++){
      check(u32(page,j*4)<u32(page,(j+1)*4)&&u32(page,(j+1)*4)<=cbMac)
      const chpx=page[off+j]*2
      if(!chpx)continue
      check(chpx>=off+runs&&chpx<511&&chpx+1+page[chpx]<=511)
      inspectPrls(range(page,chpx+1,page[chpx]),counter)
    }
  }
}
function inspectAssoc(b){
  if(!b.length)return
  check(u16(b,0)===0xffff&&u16(b,2)===18&&u16(b,4)===0)
  let p=6
  for(let i=0;i<18;i++){
    const count=u16(b,p);p+=2
    if(count===0xffff)continue
    check(count<=255)
    const data=range(b,p,count*2);p+=count*2
    // Non-default template, mail merge source/header and write password.
    if([1,8,9,17].includes(i)&&data.some(Boolean))throw Error(risky)
  }
  check(p===b.length)
}
const compressedMap=new Map([[0x82,0x201a],[0x83,0x0192],[0x84,0x201e],[0x85,0x2026],[0x86,0x2020],[0x87,0x2021],[0x88,0x02c6],[0x89,0x2030],[0x8a,0x0160],[0x8b,0x2039],[0x8c,0x0152],[0x91,0x2018],[0x92,0x2019],[0x93,0x201c],[0x94,0x201d],[0x95,0x2022],[0x96,0x2013],[0x97,0x2014],[0x98,0x02dc],[0x99,0x2122],[0x9a,0x0161],[0x9b,0x203a],[0x9c,0x0153],[0x9f,0x0178]])
function compressedText(b){
  const str=b.toString('latin1')
  return str.replace(/[\x80-\x9f]/g,c=>{const v=compressedMap.get(c.charCodeAt(0));check(v!==undefined);return String.fromCharCode(v)})
}
function extractPieces(word,clx,cpExpected,firstText,cbMac,counter){
  let pos=0,prcs=0
  while(pos<clx.length&&clx[pos]===1){
    const len=u16(clx,pos+1);pos+=3;check(++prcs<=MAX_PIECES&&len<=0x3fa2)
    inspectPrls(range(clx,pos,len),counter);pos+=len
  }
  check(range(clx,pos,1)[0]===2);const length=u32(clx,pos+1);pos+=5
  check(length===clx.length-pos&&length>=4&&(length-4)%12===0)
  const b=range(clx,pos,length),n=(length-4)/12;check(n<=MAX_PIECES&&u32(b,0)===0&&u32(b,n*4)===cpExpected)
  const parts=[]
  for(let i=0;i<n;i++){
    const start=u32(b,i*4),end=u32(b,(i+1)*4),chars=end-start
    check(chars>0&&end<=cpExpected)
    const ix=(n+1)*4+i*8,flags=u16(b,ix),fc=u32(b,ix+2),prm=u16(b,ix+6)
    check(!(flags&4)&&!(fc&0x80000000))
    if(prm&1)check((prm>>>1)<prcs)
    else if(prm>>>8){
      const prop=(prm>>>1)&127
      if([0x41,0x50,0x5c,0x7b].includes(prop))throw Error(hidden)
      if([0x47,0x4b,0x76].includes(prop))throw Error(risky)
    }
    const comp=!!(fc&0x40000000),raw=fc&0x3fffffff
    check(!comp||raw%2===0)
    const at=comp?raw/2:raw,bytes=chars*(comp?1:2)
    check(at>=firstText&&at<=cbMac&&bytes<=cbMac-at)
    const current=range(word,at,bytes)
    parts.push(comp?compressedText(current):current.toString('utf16le'))
  }
  const text=parts.join('')
  check(text.length===cpExpected&&text.isWellFormed())
  return text
}

// Only known inert local field caches are accepted. Instructions, including
// nested dynamic fields, links, macro buttons and resource references, are not
// returned. Every live subdocument (including omitted comments) is validated.
const safeField=new Set(['PAGE','NUMPAGES','SECTION','SECTIONPAGES','DATE','TIME','CREATEDATE','SAVEDATE','PRINTDATE','AUTHOR','TITLE','SUBJECT','KEYWORDS','LASTSAVEDBY','REVNUM'])
function checkedText(text){
  const stack=[],out=[]
  let fields=false,pictures=false,omitted=false
  const append=value=>{if(out.length<L.chars+1)out.push(value);else omitted=true}
  const validate=f=>{
    const match=/^\s*([A-Za-z]+)(?:\s|$)/.exec(f.code)
    check(match&&safeField.has(match[1].toUpperCase())&&!/(?:https?:|file:|\\\\|[A-Za-z]:[\\/]|\b(?:DDE|LINK|INCLUDETEXT|INCLUDEPICTURE|HYPERLINK|EMBED|CONTROL|MACROBUTTON)\b)/i.test(f.code),risky)
  }
  for(let i=0;i<text.length;i++){
    const c=text[i],f=stack.at(-1)
    if(c==='\u0013'){check(stack.length<32&&(!f||f.result),risky);stack.push({code:'',result:false});fields=true;continue}
    if(c==='\u0014'){check(f&&!f.result,risky);validate(f);f.result=true;continue}
    if(c==='\u0015'){check(f,risky);if(!f.result)validate(f);stack.pop();continue}
    if(f&&!f.result){check(f.code.length<2048&&(c==='\t'||c>=' ')&&c!=='\u007f',risky);f.code+=c;continue}
    if(['\u0001','\u0002','\u0005','\u0008'].includes(c)){pictures||=c==='\u0001'||c==='\u0008';continue}
    if(c==='\u0007'){append('\t');continue}
    if(['\r','\n','\u000b','\u000c','\u000e'].includes(c)){append('\n');continue}
    if(c==='\u001e'){append('\u2011');continue}
    if(c==='\u001f')continue
    check(c==='\t'||c>=' '&&c!=='\u007f')
    append(c)
  }
  check(!stack.length,risky)
  return {text:out.join(''),fields,pictures,omitted}
}
function addText(r,label,text){
  text=text.normalize('NFC')
  let at=0,part=1
  while(at<text.length){
    let end=Math.min(text.length,at+L.sectionChars)
    while(Buffer.byteLength(text.slice(at,end))>L.sectionBytes)end=at+Math.floor((end-at)/2)
    if(end<text.length&&/[\ud800-\udbff]/.test(text[end-1]))end--
    if(!r.add(part===1?label:label+' '+part,text.slice(at,end))){if(end<text.length)r.truncated=true;break}
    at=end;part++
  }
}

export function inspectLegacyDoc(streams){
  const get=name=>streams.get(name)
  const word=asBuffer(get('WordDocument'))
  check(word.length>=154&&u16(word,0)===0xa5ec&&u16(word,8)===0)
  const base=u16(word,2),flags=u16(word,10)
  check(versionPairs.has(base)&&u16(word,32)===14&&u16(word,62)===22)
  check(!(flags&0x8903)&&u32(word,14)===0,risky)
  const count=u16(word,152),tail=154+count*8
  check(count>=0x5d&&count<=0xb7)
  const cswNew=u16(word,tail);check([0,2,5].includes(cswNew))
  const version=cswNew?u16(word,tail+2):base,firstText=tail+2+cswNew*2
  check(versionPairs.get(version)===count&&firstText<=word.length)
  const cbMac=u32(word,64);check(cbMac>=firstText&&cbMac<=word.length)
  const lengths=[76,80,84,92,96,100,104].map(p=>u32(word,p))
  check(lengths.every(x=>x<=MAX_CP)&&u32(word,88)===0)
  const total=lengths.reduce((a,b)=>a+b,0),extra=lengths.slice(1).some(Boolean)?1:0
  check(total+extra<=MAX_CP)
  const table=asBuffer(get(flags&0x0200?'1Table':'0Table'))
  const span=i=>{
    const off=u32(word,154+i*8),len=u32(word,158+i*8)
    return len?range(table,off,len):Buffer.alloc(0)
  }
  // Master/subdocument links, external file names, customization/legacy macro
  // fields and form-data tables are deliberately not followed or interpreted.
  for(const i of [20,24,26,45,54,72])check(!span(i).length,risky)
  inspectAssoc(span(32))
  const counter={count:0};inspectChpx(word,span(12),counter,cbMac)
  const active=extractPieces(word,span(33),total+extra,firstText,cbMac,counter)
  check(!lengths[0]||active[lengths[0]-1]==='\r')
  if(extra)check(active[total]==='\r')
  const labels=['正文','脚注','页眉与页脚','批注','尾注','正文文本框','页眉文本框']
  const r=new DocumentResult('doc')
  r.warn('旧版 Word 97–2003：提取当前逻辑文字，不渲染分页、图片或完整继承样式。')
  let p=0
  for(const [i,len] of lengths.entries()){
    if(!len)continue
    const current=checkedText(active.slice(p,p+len));p+=len
    if(current.fields)r.warn('仅保留已缓存的安全字段文字，未更新或运行字段。')
    if(current.pictures)r.warn('图片与绘图已略过，未解析二进制内容。')
    if(i===3){r.warn('批注文字已略过。');continue}
    if(current.omitted)r.truncated=true
    addText(r,labels[i],current.text.trimEnd())
  }
  if(p!==total)throw Error(bad)
  return r.result()
}
