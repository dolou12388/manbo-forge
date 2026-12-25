// Strict XML with resource bounds and no DTD, user-defined entity or resolver.
import sax from 'sax'
import {documentLimits as L} from './document-limits.mjs'
const deny=()=>{throw Error('Office XML 损坏、包含 DTD/实体、或结构超过安全限制')}
export function decodeDocumentText(bytes){
  let enc='utf-8',start=0
  if(bytes[0]===0xff&&bytes[1]===0xfe){enc='utf-16le';start=2}else if(bytes[0]===0xfe&&bytes[1]===0xff){enc='utf-16be';start=2}
  else if(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)start=3
  try{return new TextDecoder(enc,{fatal:true}).decode(bytes.subarray(start))}catch{throw Error('文本必须使用有效 UTF-8 或带 BOM 的 UTF-16 编码')}
}
export function walkXml(bytes,handlers={}){
  if(!bytes||bytes.length>L.xml)deny()
  const text=decodeDocumentText(bytes)
  if(/<!\s*(?:DOCTYPE|ENTITY)/i.test(text)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))deny()
  const p=sax.parser(true,{xmlns:true,strictEntities:true,position:false,trim:false,normalize:false})
  let depth=0,nodes=0,roots=0
  p.onerror=deny;p.ondoctype=deny;p.onsgmldeclaration=deny
  p.onprocessinginstruction=x=>{if(x.name.toLowerCase()!=='xml')deny()}
  p.onopentag=x=>{
    if(!depth)roots++
    if(++nodes>L.xmlNodes||++depth>L.xmlDepth||Object.keys(x.attributes).length>128||x.name.length>256)deny()
    handlers.open?.(x)
  }
  p.ontext=s=>handlers.text?.(s);p.oncdata=s=>handlers.text?.(s)
  p.onclosetag=x=>{handlers.close?.(x);depth--}
  try{p.write(text).close()}catch(e){if(e.message==='Office XML 损坏、包含 DTD/实体、或结构超过安全限制')throw e;deny()}
  if(depth||roots!==1)deny()
}
export const attr=(node,name,ns='')=>Object.values(node.attributes).find(a=>a.local===name&&(ns===null||a.uri===ns))?.value
export function attrs(node){return Object.fromEntries(Object.values(node.attributes).filter(a=>a.uri==='').map(a=>[a.local,a.value]))}
