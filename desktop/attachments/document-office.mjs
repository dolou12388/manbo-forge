import {readOfficeZip} from './document-zip.mjs'
import {walkXml,attr,attrs} from './document-xml.mjs'
import {documentLimits as L,DocumentResult} from './document-limits.mjs'
import path from 'node:path'
const family={
  docx:['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main'],
  xlsx:['http://schemas.openxmlformats.org/spreadsheetml/2006/main','http://purl.oclc.org/ooxml/spreadsheetml/main'],
  pptx:['http://schemas.openxmlformats.org/presentationml/2006/main','http://purl.oclc.org/ooxml/presentationml/main'],
  drawing:['http://schemas.openxmlformats.org/drawingml/2006/main','http://purl.oclc.org/ooxml/drawingml/main'],
  rel:['http://schemas.openxmlformats.org/officeDocument/2006/relationships','http://purl.oclc.org/ooxml/officeDocument/relationships']
}
const packageRel='http://schemas.openxmlformats.org/package/2006/relationships',contentTypes='http://schemas.openxmlformats.org/package/2006/content-types'
const invalid=()=>{throw Error('Office 文档结构无效或与文件扩展名不符')}
const has=(key,x,name)=>family[key].includes(x.uri)&&x.local===name
const knownRels=new Set(['officeDocument','worksheet','slide','sharedStrings'])
const unsafeType=/macroenabled|vbaproject|activex|oleobject|macrosheet|externallink|embeddedpackage|customui/i
const get=(files,name)=>{const file=files.get(name);if(!file)invalid();return file}
function internalTarget(base,target){
  // Reject escapes, URI schemes, encoded variants, fragments and characters
  // ambiguous between URI paths and Windows filesystem paths. No path I/O.
  if(typeof target!=='string'||!target||/[\\:%?#\u0000-\u001f\u007f]/.test(target)||target.startsWith('//'))invalid()
  const root=target.startsWith('/')?'':path.posix.dirname(base)
  const rel=path.posix.normalize(path.posix.join(root,target.replace(/^\//,'')))
  if(rel==='.'||rel.startsWith('../')||rel.startsWith('/'))invalid()
  return rel
}
function relName(base){return base?path.posix.join(path.posix.dirname(base),'_rels',path.posix.basename(base)+'.rels'):'_rels/.rels'}
function relationships(files,base,res){
  const map=new Map(),file=files.get(relName(base));let started=false
  if(!file)return map
  walkXml(file,{open(x){
    if(!started){started=true;if(x.uri!==packageRel||x.local!=='Relationships')invalid();return}
    if(x.uri!==packageRel||x.local!=='Relationship')invalid()
    const row=attrs(x),type=row.Type?.split('/').at(-1)
    if(!row.Id||!row.Type||!row.Target||map.has(row.Id)||row.Id.length>128)invalid()
    if(unsafeType.test(row.Type))throw Error('拒绝带宏、ActiveX、OLE 或外链工作簿的 Office 文件')
    if(row.TargetMode==='External'){
      if(type!=='hyperlink')throw Error('拒绝 Office 外部资源、外链数据或远程模板')
      res.warn('文档超链接仅按文档文字处理，未访问外部网址。');map.set(row.Id,{type,external:true});return
    }
    if(row.TargetMode&&row.TargetMode!=='Internal')invalid()
    const target=internalTarget(base,row.Target)
    map.set(row.Id,{type,target})
  }})
  return map
}
function refId(x){for(const ns of family.rel){const id=attr(x,'id',ns);if(id)return id}return ''}
function packageMap(files,kind,res){
  const manifest=get(files,'[Content_Types].xml'),typeByName=new Map();let manifestRoot=false
  walkXml(manifest,{open(x){
    if(!manifestRoot){manifestRoot=true;if(x.uri!==contentTypes||x.local!=='Types')invalid();return}
    if(x.uri!==contentTypes||(x.local!=='Default'&&x.local!=='Override'))invalid()
    const a=attrs(x)
    if(!a.ContentType||unsafeType.test(a.ContentType))throw Error('禁止宏、嵌入可执行内容或外部工作簿')
    if(x.local==='Override'){
      if(!a.PartName?.startsWith('/'))invalid();const name=internalTarget('',a.PartName)
      if(typeByName.has(name))invalid();typeByName.set(name,a.ContentType)
    }
  }})
  const base=relationships(files,'',res),targets=[...base.values()].filter(r=>r.type==='officeDocument'&&!r.external)
  if(targets.length!==1)invalid()
  const entry=targets[0].target
  const type={docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'}[kind]
  if(typeByName.get(entry)!==type)invalid()
  // Parse all .rels even those not needed for text. No external asset reaches
  // filesystem/network access; external data, embedded templates and VBA fail closed.
  const rels=new Map()
  for(const [name] of files)if(name.endsWith('.rels')&&name!=='_rels/.rels'){
    const m=/^(.*\/)?_rels\/([^/]+)\.rels$/.exec(name);if(!m)invalid()
    const src=(m[1]||'')+m[2]
    rels.set(src,relationships(files,src,res))
  }
  // Reject XML bombs/unsupported syntax even in omitted document parts.
  for(const [name,bytes] of files)if(name.endsWith('.xml')&&name!=='[Content_Types].xml')walkXml(bytes)
  return {entry,rels}
}
function collector(limit=L.sectionChars){
  let text='',truncated=false
  return {append(s){if(!s)return;if(text.length>=limit){truncated=true;return}text+=s.slice(0,limit-text.length);if(text.length>=limit&&s.length>0)truncated=true},get text(){return text},get truncated(){return truncated}}
}
function Word(files,entry,res){
  const elements=[]
  let b=collector(),label='正文',heading=false,hasText=false
  function flush(){
    const text=b.text.trim()
    if(text||b.truncated){
      hasText||=!!text
      res.add(label,text,b.truncated)
    }
    b=collector()
  }
  walkXml(get(files,entry),{open(x){
    if(!elements.length&&!has('docx',x,'document'))invalid()
    elements.push(x)
    if(!heading&&elements.length===5&&has('docx',elements[1],'body')&&has('docx',elements[2],'p')&&has('docx',elements[3],'pPr')){
      const val=attr(x,'val',x.uri)||''
      if(has('docx',x,'pStyle')&&/^(?:Heading|标题)\s*[1-9]$/i.test(val)||has('docx',x,'outlineLvl')&&/^[0-8]$/.test(val)){
        flush();heading=true
      }
    }
    if(has('docx',x,'tab'))b.append('\t');else if(has('docx',x,'br')||has('docx',x,'cr'))b.append('\n')},text(s){
    if(has('docx',elements.at(-1)||{},'t')&&!elements.some(x=>has('docx',x,'del')))b.append(s)
  },close(){
    const x=elements.pop()
    if(heading&&elements.length===2&&has('docx',x,'p')){
      label=b.text.trim().slice(0,120)||'正文';heading=false
    }
    if(has('docx',x,'p')||has('docx',x,'tr'))b.append('\n');else if(has('docx',x,'tc'))b.append('\t')
  }})
  flush()
  if(!hasText)res.warn('未提取到 DOCX 正文文字；未执行 OCR。')
  // Include bounded local header/footer/footnotes/endnotes parts as extra sections.
  for(const [name,bytes] of files){
    if(!/^word\/(?:header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(name))continue
    const c=collector(),stack=[]
    walkXml(bytes,{open(x){stack.push(x)},text(s){if(has('docx',stack.at(-1)||{},'t'))c.append(s)},close(){if(has('docx',stack.pop(),'p'))c.append('\n')}})
    if(!res.add(name.split('/').at(-1).replace('.xml',''),c.text.trim(),c.truncated))break
  }
  res.warn('仅提取正文及部分文字型附注；忽略图片、批注、图形、嵌入对象和排版。')
}
function textSST(bytes){
  const values=[],stack=[];let item=null,total=0
  walkXml(bytes,{open(x){stack.push(x);if(has('xlsx',x,'si'))item=collector(8192)},text(s){
    if(item&&has('xlsx',stack.at(-1)||{},'t')&&!stack.some(x=>has('xlsx',x,'rPh')))item.append(s)
  },close(){
    if(has('xlsx',stack.pop(),'si')){
      if(!item||values.length>=L.cells||(total+=item.text.length)>L.xml)throw Error('共享字符串超限')
      values.push(item.text);item=null
    }
  }})
  return values
}
function sheet(files,name,strings,res){
  const out=collector(),stack=[];let cell,row,cells=0
  walkXml(get(files,name),{open(x){
    stack.push(x)
    if(has('xlsx',x,'row'))row={index:attr(x,'r')||'',cells:[]}
    if(has('xlsx',x,'c')){if(++cells>L.cells)throw Error('工作表单元格超出本地预算');cell={ref:attr(x,'r')||'',type:attr(x,'t')||'n',v:collector(8192),f:collector(4096),t:collector(8192)}}
  },text(s){
    if(!cell)return
    const x=stack.at(-1)||{}
    if(has('xlsx',x,'v'))cell.v.append(s);else if(has('xlsx',x,'f'))cell.f.append(s);else if(has('xlsx',x,'t')&&!stack.some(k=>has('xlsx',k,'rPh')))cell.t.append(s)
  },close(){
    const x=stack.pop()
    if(has('xlsx',x,'c')){
      if(!cell||!row)invalid()
      let value=cell.type==='inlineStr'?cell.t.text:cell.v.text
      if(cell.type==='s'){if(!/^\d+$/.test(value)||strings[+value]===undefined)invalid();value=strings[+value]}
      if(cell.type==='b')value=value==='1'?'TRUE':value==='0'?'FALSE':value
      if(cell.f.text)value='[公式（未执行）: '+cell.f.text+']'+(value?' [缓存值: '+value+']':'')
      if(cell.v.truncated||cell.t.truncated||cell.f.truncated)out.append('（单元格截断）')
      if(cell.ref&&!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(cell.ref))invalid()
      if(value)row.cells.push((cell.ref?cell.ref+': ':'?: ')+value.replace(/[\r\n\t]+/g,' '))
      cell=null
    }else if(has('xlsx',x,'row')){
      if(row?.cells.length)out.append(row.cells.join('\t')+'\n')
      row=null
    }
  }})
  return out
}
function Excel(files,entry,rels,res){
  const list=[]
  walkXml(get(files,entry),{open(x){if(has('xlsx',x,'sheet'))list.push({id:refId(x),name:attr(x,'name')||''})}})
  if(!list.length)invalid()
  const sst=[...rels.values()].filter(r=>r.type==='sharedStrings'&&!r.external)
  if(sst.length>1)invalid()
  const strings=sst.length?textSST(get(files,sst[0].target)):[]
  for(let i=0;i<list.length;i++){
    if(i>=L.sections){res.truncated=true;break}
    const r=rels.get(list[i].id);if(!r||r.type!=='worksheet'||r.external)invalid()
    const out=sheet(files,r.target,strings,res)
    if(!res.add('工作表 '+(i+1)+'：'+list[i].name.slice(0,80),out.text.trim(),out.truncated)){res.truncated=true;break}
  }
  res.warn('只提取单元格、原公式文字及已有缓存值；公式未执行，不保证缓存、日期显示或隐藏数据为最新。')
}
function PowerPoint(files,entry,rels,res){
  const list=[]
  walkXml(get(files,entry),{open(x){if(has('pptx',x,'sldId'))list.push(refId(x))}})
  if(!list.length)invalid()
  for(let i=0;i<list.length;i++){
    if(i>=L.sections){res.truncated=true;break}
    const r=rels.get(list[i]);if(!r||r.type!=='slide'||r.external)invalid()
    const stack=[],b=collector()
    walkXml(get(files,r.target),{open(x){stack.push(x);if(has('drawing',x,'br'))b.append('\n')},text(s){if(has('drawing',stack.at(-1)||{},'t'))b.append(s)},close(){if(has('drawing',stack.pop(),'p'))b.append('\n')}})
    if(!res.add('第 '+(i+1)+' 张幻灯片',b.text.trim(),b.truncated)){res.truncated=true;break}
  }
  res.warn('仅提取各页可解析文字，不读取图片/演讲者批注、不执行嵌入内容。')
}
export function inspectOffice(kind,bytes){
  const res=new DocumentResult(kind),files=readOfficeZip(bytes),{entry,rels}=packageMap(files,kind,res),edges=rels.get(entry)||new Map()
  if(kind==='docx')Word(files,entry,res);else if(kind==='xlsx')Excel(files,entry,edges,res);else PowerPoint(files,entry,edges,res)
  return res.result()
}
