import {DocumentResult,documentLimits as L} from './document-limits.mjs'

// MSFT-RTF 1.9.1: byte grammar, Unicode fallback and group-scoped state.
// Deliberately extract a safe text subset; never invoke a rich-text renderer.
const invalid=()=>{throw Error('RTF 文档损坏或超出安全解析限制')}
const unsupported=()=>{throw Error('RTF 使用了不支持的编码或复杂文本结构')}
const unsafe=()=>{throw Error('拒绝 RTF 的嵌入对象、字段、外部资源、二进制或活动内容')}
const alpha=b=>b>=65&&b<=90||b>=97&&b<=122
const digit=b=>b>=48&&b<=57
const codepages=Object.freeze({
  1250:'windows-1250',1251:'windows-1251',1252:'windows-1252',1253:'windows-1253',1254:'windows-1254',1255:'windows-1255',1256:'windows-1256',1257:'windows-1257',1258:'windows-1258',
  874:'windows-874',932:'shift_jis',936:'gbk',949:'euc-kr',950:'big5',54936:'gb18030',65001:'utf-8',10000:'macintosh'
})
const charset=Object.freeze({77:10000,128:932,129:949,130:-1,134:936,136:950,161:1253,162:1254,163:1258,177:1255,178:1256,186:1257,204:1251,222:874,238:1250,255:-1,2:-1})
const ignored=new Set([
  'fonttbl','colortbl','stylesheet','info','generator','listtable','listoverridetable','listtext','pntext','pntxta','pntxtb','revtbl','rsidtbl',
  'pict','shppict','nonshppict','shp','shptxt','shpinst','shprslt','footnote','annotation','aftnsep','aftnsepc','ftnsep','ftnsepc',
  'header','headerl','headerr','headerf','footer','footerl','footerr','footerf','atnauthor','atnid','atnref','atntime','atndate',
  'bkmkstart','bkmkend','xmlnstbl','latentstyles','themedata','colorschememapping','defchp','defpap','pgdsctbl','datastore','userprops','mmathPr','mathPr'
])
const forbidden=/^(?:object|obj[a-z]*|oleclsid|oleobj|pubobject|field|fldinst|fldrslt|datafield|formfield|filetbl|template|bin|fromhtml|htmltag|mhtmltag|htmlrtf|mailmerge|xmlopen|xmlattr|password|passwordhash|readprot|private|linkself)$/i
const special=Object.freeze({par:'\n',line:'\n',tab:'\t',cell:'\t',row:'\n',nestcell:'\t',nestrow:'\n',page:'\n',sect:'\n',emdash:'—',endash:'–',emspace:'\u2003',enspace:'\u2002',qmspace:'\u2005',bullet:'•',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”'})
export function inspectRtf(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<7||bytes.length>L.raw)invalid()
  const b=Buffer.from(bytes)
  if(!b.subarray(0,6).equals(Buffer.from('{\\rtf1','ascii'))||alpha(b[6])||digit(b[6]))invalid()
  const stack=[],fonts=new Map(),result=new DocumentResult('rtf')
  let output='',pendingHigh='',truncated=false,defaultFont,structure=0,fallback=0,rootClosed=false,versionSeen=false,index=0
  let run=Buffer.allocUnsafe(8192),runLength=0,decoder,encoding
  const current=()=>stack.at(-1)
  const visible=()=>{const f=current();return f&&!f.skip&&!f.hidden&&!f.webHidden&&!f.deleted}
  function emit(s){
    if(!s.length)return
    s=pendingHigh+s;pendingHigh=''
    if(/[\ud800-\udbff]$/.test(s)){pendingHigh=s.at(-1);s=s.slice(0,-1)}
    if(!s.isWellFormed()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))invalid()
    if(truncated)return
    const left=L.chars-output.length
    if(s.length>left){
      let end=Math.max(0,left)
      if(end&&/[\ud800-\udbff]/.test(s[end-1]))end--
      output+=s.slice(0,end);truncated=true
    }else output+=s
  }
  function activePage(){
    const f=current(),id=f.associated&&f.associatedFont!==undefined?f.associatedFont:(f.font??defaultFont),font=fonts.get(id)
    return font?.cp??(font?.charset===undefined||font.charset===0||font.charset===1?f.cp:(charset[font.charset]??-1))
  }
  function flush(final=true){
    if(!decoder&&!runLength){if(final){encoding=undefined}return}
    const data=run.subarray(0,runLength)
    if(decoder){
      try{emit(decoder.decode(data,{stream:!final}))}catch{unsupported()}
    }else{
      if(data.some(v=>v>127))unsupported()
      emit(data.toString('ascii'))
    }
    runLength=0
    if(final){decoder=undefined;encoding=undefined}
  }
  function byte(value){
    if(fallback){fallback--;return}
    if(!visible())return
    const cp=activePage()
    if(encoding!==cp){
      flush();encoding=cp
      const name=codepages[cp]
      if(name)try{decoder=new TextDecoder(name,{fatal:true})}catch{unsupported()}
    }
    run[runLength++]=value
    if(runLength===run.length)flush(false)
  }
  function tick(){if(++structure>L.xmlNodes)invalid()}
  const bool=n=>n===undefined||n!==0
  function fontEntry(f){
    if(f.font===undefined)return undefined
    if(!fonts.has(f.font)){if(fonts.size>=4096)invalid();fonts.set(f.font,{})}
    return fonts.get(f.font)
  }
  function control(name,n){
    tick()
    // Security checks are independent of whether the group/fallback is
    // skipped. A forbidden control cannot hide inside an ignored destination.
    if(forbidden.test(name))unsafe()
    if(fallback){fallback--;return}
    const f=current()
    if(name==='rtf'){
      if(versionSeen||stack.length!==1||!f.first||n!==1)invalid()
      versionSeen=true;f.first=false;return
    }
    if(ignored.has(name)){
      if(name==='fonttbl')f.fontTable=true
      f.skip=true;f.first=false;return
    }
    if(name==='upr'||name==='ud'){
      if(!f.skip)unsupported()
      f.first=false;return
    }
    f.first=false
    switch(name){
      case 'ansi':f.cp=1252;break
      case 'mac':f.cp=10000;break
      case 'pc':f.cp=437;break
      case 'pca':f.cp=850;break
      case 'ansicpg':if(!Number.isInteger(n)||n<1||n>65535)invalid();f.cp=n;break
      case 'deff':if(!Number.isInteger(n)||n<0||n>65535)invalid();defaultFont=n;break
      case 'f':if(!Number.isInteger(n)||n<0||n>65535)invalid();f.font=n;if(f.fontTable)fontEntry(f);break
      case 'af':if(!Number.isInteger(n)||n<0||n>65535)invalid();f.associatedFont=n;break
      case 'dbch':f.associated=true;break
      case 'loch':case 'hich':f.associated=false;break
      case 'fcharset':{
        if(!Number.isInteger(n)||n<0||n>255)invalid()
        if(f.fontTable){const entry=fontEntry(f);if(entry)entry.charset=n}
        else if(!f.skip)unsupported()
        break
      }
      case 'cpg':{
        if(!Number.isInteger(n)||n<1||n>65535)invalid()
        if(f.fontTable){const entry=fontEntry(f);if(entry)entry.cp=n}
        else if(!f.skip)f.cp=n
        break
      }
      case 'uc':if(!Number.isInteger(n)||n<0||n>32)invalid();f.uc=n;break
      case 'u':
        if(!Number.isInteger(n)||n< -32768||n>32767)invalid()
        if(visible())emit(String.fromCharCode(n<0?n+65536:n))
        fallback=f.uc
        break
      case 'v':f.hidden=bool(n);break
      case 'webhidden':f.webHidden=bool(n);break
      case 'deleted':f.deleted=bool(n);break
      case 'plain':f.hidden=f.webHidden=f.deleted=false;f.font=defaultFont;f.associated=false;break
      default:
        if(Object.hasOwn(special,name)&&visible())emit(special[name])
    }
  }
  while(index<b.length){
    const c=b[index++]
    if(rootClosed){if(![9,10,13,32].includes(c))invalid();continue}
    if(c===123){
      flush();fallback=0;tick()
      if(stack.length>=L.xmlDepth||(!stack.length&&index!==1))invalid()
      const parent=current()
      stack.push(parent?{...parent,first:true}:{first:true,cp:1252,uc:1,skip:false,hidden:false,webHidden:false,deleted:false,fontTable:false,associated:false})
      continue
    }
    if(!stack.length)invalid()
    if(c===125){
      flush();fallback=0;tick();stack.pop()
      if(!stack.length)rootClosed=true
      continue
    }
    if(!versionSeen&&c!==92)invalid()
    if(c===92){
      if(index>=b.length)invalid()
      const next=b[index++]
      if(next===39){
        if(index+2>b.length)invalid()
        const h=b.subarray(index,index+2).toString('ascii')
        if(!/^[a-f0-9]{2}$/i.test(h))invalid()
        index+=2;tick();current().first=false;byte(parseInt(h,16));continue
      }
      if(next===92||next===123||next===125){tick();current().first=false;byte(next);continue}
      flush()
      if(alpha(next)){
        const start=index-1
        while(index<b.length&&alpha(b[index])){index++;if(index-start>64)invalid()}
        const name=b.subarray(start,index).toString('ascii')
        let sign=1,n
        if(b[index]===45){if(!digit(b[index+1]))invalid();sign=-1;index++}
        if(digit(b[index])){
          const ns=index;while(index<b.length&&digit(b[index])){index++;if(index-ns>10)invalid()}
          n=sign*Number(b.subarray(ns,index).toString('ascii'))
          if(!Number.isSafeInteger(n)||Math.abs(n)>2147483648)invalid()
        }
        if(b[index]===32)index++
        control(name,n);continue
      }
      tick()
      // Ignorable destination marker is structural even inside a fallback.
      if(next===42){if(!current().first)invalid();current().skip=true;continue}
      if(fallback){fallback--;continue}
      current().first=false
      if(next===126&&visible())emit('\u00a0')
      else if(next===45&&visible())emit('\u00ad')
      else if(next===95&&visible())emit('\u2011')
      else if(next===13||next===10){if(next===13&&b[index]===10)index++;if(visible())emit('\n')}
      else if(![126,45,95,13,10,58,124].includes(next))unsupported()
      continue
    }
    if(c===10||c===13)continue // line wrapping in the RTF source
    if(c<32&&c!==9||c===127)invalid()
    current().first=false;byte(c)
  }
  flush()
  if(!rootClosed||stack.length||!versionSeen||pendingHigh)invalid()
  if(truncated)result.truncated=true
  for(let start=0;start<output.length;){
    let end=Math.min(output.length,start+8192)
    if(end<output.length&&/[\ud800-\udbff]/.test(output[end-1]))end--
    if(!result.add('正文 '+(result.sections.length+1),output.slice(start,end))&&end<output.length){result.truncated=true;break}
    start=end
  }
  result.warn('仅提取 RTF 正文文字，略过图片、注释、元数据、页眉页脚、部分隐藏文字和复杂版式；未执行任何字段或外部内容。')
  if(!result.sections.length)result.warn('文件未发现可提取的文字。')
  return result.result()
}
