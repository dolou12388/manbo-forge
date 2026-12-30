import {readOdfZip} from './document-zip.mjs'
import {walkXml,attr} from './document-xml.mjs'
import {DocumentResult,documentLimits as L} from './document-limits.mjs'

// OASIS ODF 1.3 part 2 (packages), part 3 (schema). This is a narrow,
// read-only text/serialized-cell extractor, not an ODF renderer or evaluator.
const ns=Object.fromEntries(['office','text','table','draw','style','presentation','manifest','script','form','xhtml'].map(n=>[n,'urn:oasis:names:tc:opendocument:xmlns:'+n+':1.0']))
ns.draw='urn:oasis:names:tc:opendocument:xmlns:drawing:1.0'
ns.meta='urn:oasis:names:tc:opendocument:xmlns:meta:1.0'
const xl='http://www.w3.org/1999/xlink',xml='http://www.w3.org/XML/1998/namespace'
const mime={odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',odp:'application/vnd.oasis.opendocument.presentation'}
const bodyType={odt:'text',ods:'spreadsheet',odp:'presentation'}
const rootXml=new Set(['content.xml','styles.xml','meta.xml','settings.xml'])
const image=/^Pictures\/[^/]+\.(?:png|jpe?g|gif|bmp|tiff?|webp)$/i
const invalid=()=>{throw Error('OpenDocument 文件结构无效或与扩展名不符')}
const unsafe=()=>{throw Error('拒绝加密、脚本、外部资源或嵌入对象的 OpenDocument 文件')}
const is=(x,n,l)=>x?.uri===ns[n]&&x.local===l
const get=(x,n,l)=>attr(x,l,ns[n])
function pathType(name){
  if(name==='mimetype'||name==='META-INF/manifest.xml')return 'special'
  if(rootXml.has(name))return 'text/xml'
  if(name==='manifest.rdf')return 'application/rdf+xml'
  if(name==='Thumbnails/thumbnail.png'||image.test(name))return 'image'
  if(/^(?:META-INF|Pictures|Thumbnails)\/$/.test(name)||/^Configurations2\/(?:[^/]+\/)*$/.test(name))return 'dir'
  unsafe()
}
function checkManifest(bytes,names,expected){
  let depth=0,foundRoot=false;const entries=new Map(),folded=new Set()
  walkXml(bytes,{open(x){
    depth++;secureOpen(x,null,names)
    if(depth===1){if(!is(x,'manifest','manifest'))invalid();return}
    // All children of entries (including encryption/key data) are excluded.
    if(depth!==2||!is(x,'manifest','file-entry'))unsafe()
    const name=get(x,'manifest','full-path'),type=get(x,'manifest','media-type')
    if(typeof name!=='string'||typeof type!=='string'||folded.has(name.toLowerCase()))invalid()
    folded.add(name.toLowerCase());entries.set(name,type)
    if(name==='/'){if(type!==expected||foundRoot)invalid();foundRoot=true;return}
    if(name==='mimetype'||name==='META-INF/manifest.xml'||!names.has(name))invalid()
    const t=pathType(name)
    // Administrative configuration directories may be present but never
    // contain files or active configuration. Embedded subdocuments rejected.
    if(t==='dir'){
      if(type!==''&&!(name==='Configurations2/'&&type==='application/vnd.sun.xml.ui.configuration'))unsafe()
    }else if(t==='text/xml'){
      if(!['text/xml','application/xml',''].includes(type))invalid()
    }else if(t==='application/rdf+xml'){
      if(type!==t)invalid()
    }else if(t==='image'){
      const ext=name.slice(name.lastIndexOf('.')+1).toLowerCase(),expectedImage='image/'+({jpg:'jpeg',tif:'tiff'}[ext]||ext)
      if(type!==expectedImage&&type!=='')unsafe()
    }else invalid()
  },text(s){if(s.trim())invalid()},close(){depth--}})
  if(!foundRoot||!entries.has('content.xml'))invalid()
  for(const name of names)if(!name.endsWith('/')&&pathType(name)!=='special'&&!entries.has(name))invalid()
}
const rejected=Object.freeze({
  office:new Set(['script','binary-data','dde-source']),
  text:new Set(['script','execute-macro','dde-connection','dde-connection-decl','dde-connection-decls','section-source','database-display','database-name','database-next','database-row-select','database-row-number']),
  draw:new Set(['object','object-ole','applet','plugin','floating-frame','control']),
  table:new Set(['table-source','cell-range-source','dde-link','dde-links','database-source-sql','database-source-table','database-source-query','source-service','consolidation','data-pilot-source-service','external-ref']),
  presentation:new Set(['event-listener','sound']),
})
function rejectFormula(value){
  // Preserve only serialized cached values. Never execute formulas, including
  // those from unknown extensions. Refuse recognizable dynamic/external
  // references rather than interpreting them as a trustworthy calculation.
  if(typeof value!=='string'||value.length>8192||/[#\\]|(?:file|http|https|ftp|smb|mailto|vnd\.[\w.-]+):/i.test(value)||
     /(?:^|[^\w])(?:DDE|WEBSERVICE|HYPERLINK|FILTERXML|RTD|CALL|REGISTER|EXEC|IMPORTDATA|IMPORTXML|INDIRECT(?:\.EXT)?)\s*\(/i.test(value))unsafe()
}
function secureOpen(x,parent,names){
  if(is(parent,'office','scripts')||is(parent,'office','event-listeners')||is(parent,'office','forms'))unsafe()
  if(x.uri===ns.script||x.uri===ns.form||/^(?:event-listener|script|macro|object|object-ole|oleobject|embedded-object|binary-data|applet|plugin|floating-frame|dde-source|dde-link)$/i.test(x.local))unsafe()
  for(const [n,blocked] of Object.entries(rejected))if(x.uri===ns[n]&&blocked.has(x.local))unsafe()
  for(const a of Object.values(x.attributes)){
    if(a.uri===xml&&a.local==='base')unsafe()
    if(a.local==='href'){
      const v=a.value
      if(is(x,'meta','template')&&a.uri===xl&&v==='')continue
      if(a.uri!==xl||typeof v!=='string'||v.length>512||/[:?%\\\u0000-\u001f\u007f]/.test(v))unsafe()
      if(/^#[^/#]+$/.test(v))continue
      const relative=v.replace(/^\.\//,'')
      if(!image.test(relative)||relative.split('/').some(s=>s==='.'||s==='..'||!s)||!names.has(relative))unsafe()
    }
    // Additional URI-bearing features explicitly unsupported. Metadata
    // RDF vocabularies are not dereferenced or used to produce text.
    if(a.local==='formula'||a.local==='expression'||a.local==='condition')rejectFormula(a.value)
  }
}
function secureText(s,parent){
  if((is(parent,'office','scripts')||is(parent,'office','event-listeners')||is(parent,'office','forms'))&&s.trim())unsafe()
}
const hidden=(x)=>is(x,'office','annotation')||is(x,'office','annotation-end')||is(x,'text','tracked-changes')||is(x,'text','deletion')||is(x,'text','hidden-text')||is(x,'text','hidden-paragraph')||is(x,'presentation','notes')
const paragraph=x=>is(x,'text','p')||is(x,'text','h')
const positive=(value,otherwise=1)=>{
  if(value===undefined)return otherwise
  if(!/^\+?\d{1,10}$/.test(value))invalid()
  const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>1_000_000_000)invalid();return n
}
const advance=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n)||n>Number.MAX_SAFE_INTEGER/2)invalid();return n}
class Collector{
  constructor(cap=L.chars){this.cap=cap;this.text='';this.truncated=false}
  append(s){
    const left=Math.max(0,this.cap-this.text.length)
    if(s.length>left)this.truncated=true
    this.text+=s.slice(0,left)
  }
  spaces(n){
    const left=Math.max(0,this.cap-this.text.length)
    if(n>left)this.truncated=true
    this.text+=' '.repeat(Math.min(n,left))
  }
  reset(){this.text='';this.truncated=false}
}
function addCollector(result,label,c){
  if(c.truncated)result.truncated=true
  // 8192 UTF-16 units are at most 24576 UTF-8 bytes; do not split pairs.
  for(let start=0;start<c.text.length;){
    if(result.sections.length>=L.sections||result.chars>=L.chars||result.bytes>=L.bytes){result.truncated=true;break}
    let end=Math.min(c.text.length,start+8192)
    if(end<c.text.length&&/[\ud800-\udbff]/.test(c.text[end-1]))end--
    const suffix=start===0&&end===c.text.length?'':' · 片段 '+(Math.floor(start/8191)+1)
    if(!result.add(label+suffix,c.text.slice(start,end))&&end<c.text.length)result.truncated=true
    start=end
  }
}
function whitespace(x,c){
  if(is(x,'text','s')){c.spaces(positive(get(x,'text','c')));return}
  if(is(x,'text','tab'))c.append('\t')
  else if(is(x,'text','line-break'))c.append('\n')
}
function span(n,size){return size===1?String(n):n+'–'+(n+size-1)}
function cacheCell(x){
  const type=get(x,'office','value-type')
  const field={float:'value',percentage:'value',currency:'value',boolean:'boolean-value',date:'date-value',time:'time-value',string:'string-value'}[type]
  if(field&&typeof field==='string')return get(x,'office',field)
  return undefined
}

function extractContent(kind,bytes,names,result){
  const stack=[],bodyExpected=bodyType[kind],rootText=new Collector(),sheetNames=new Set()
  let bodyCount=0,bodyKinds=0,inBody=false,skipDepth=0,pCount=0,sheet,slide,row,cell,seenSheets=0,seenSlides=0,cells=0
  const collector=()=>kind==='odt'?rootText:kind==='odp'?slide?.text:cell?.text
  const finishSheet=()=>{
    if(sheet.counted&&!sheet.text.text)result.add('工作表 '+sheet.name,'')
    else if(sheet.counted)addCollector(result,'工作表 '+sheet.name,sheet.text)
    if(sheet.text.truncated)result.truncated=true
    sheet=undefined
  }
  const finishSlide=()=>{
    if(slide.counted&&!slide.text.text)result.add('幻灯片 '+slide.number+(slide.name?' · '+slide.name:''),'')
    else if(slide.counted)addCollector(result,'幻灯片 '+slide.number+(slide.name?' · '+slide.name:''),slide.text)
    if(slide.text.truncated)result.truncated=true
    slide=undefined
  }
  walkXml(bytes,{
    open(x){
      const parent=stack.at(-1),depth=stack.length+1
      secureOpen(x,parent,names)
      stack.push(x)
      if(depth===1&&!is(x,'office','document-content'))invalid()
      if(depth===2&&is(x,'office','body'))bodyCount++
      if(depth===3&&is(parent,'office','body')){
        if(!is(x,'office',bodyExpected)||++bodyKinds!==1)invalid()
        inBody=true
      }
      if(!inBody)return
      if(skipDepth)return
      if(hidden(x)){skipDepth=depth;return}
      if(kind==='ods'){
        if(is(x,'table','table')){
          if(depth!==4||sheet||!is(parent,'office','spreadsheet'))invalid()
          seenSheets++
          const name=get(x,'table','name')
          if(typeof name!=='string'||!name||name.length>255||sheetNames.has(name.toLowerCase()))invalid()
          sheetNames.add(name.toLowerCase())
          sheet={name,depth,nextRow:1,text:new Collector(),counted:seenSheets<=L.sections}
          if(!sheet.counted)result.truncated=true
        }else if(is(x,'table','table-row')){
          if(!sheet||row||cell||!['table','table-row-group','table-header-rows','table-rows'].some(n=>is(parent,'table',n)))invalid()
          const count=positive(get(x,'table','number-rows-repeated')),start=sheet.nextRow
          sheet.nextRow=advance(start,count)
          row={start,count,depth,nextCol:1,hidden:get(x,'table','visibility')!==undefined&&get(x,'table','visibility')!=='visible'}
        }else if(is(x,'table','table-cell')||is(x,'table','covered-table-cell')){
          if(!row||cell||!is(parent,'table','table-row'))invalid()
          const count=positive(get(x,'table','number-columns-repeated')),start=row.nextCol
          row.nextCol=advance(start,count)
          cell={start,count,depth,x,text:new Collector(L.sectionChars),covered:is(x,'table','covered-table-cell')}
        }
      }else if(kind==='odp'&&is(x,'draw','page')){
        if(depth!==4||slide||!is(parent,'office','presentation'))invalid()
        seenSlides++
        slide={depth,number:seenSlides,name:get(x,'draw','name')||'',text:new Collector(),counted:seenSlides<=L.pages}
        if(!slide.counted)result.truncated=true
      }
      if(paragraph(x)){pCount++;return}
      const c=collector()
      if(c&&pCount)whitespace(x,c)
    },
    text(s){secureText(s,stack.at(-1));if(inBody&&!skipDepth&&pCount)collector()?.append(s)},
    close(){
      const x=stack.at(-1),depth=stack.length
      if(inBody){
        if(skipDepth){
          if(skipDepth===depth)skipDepth=0
        }else{
          if(paragraph(x)){if(pCount<1)invalid();pCount--;collector()?.append('\n')}
          if(kind==='ods'){
            if(cell?.depth===depth){
              let value=cell.text.text.replace(/\n$/,'')
              if(!value&&!(cell.covered))value=cacheCell(cell.x)??''
              if(!value&&get(cell.x,'table','formula')!==undefined&&!cell.covered){value='[公式结果未缓存]';result.warn('公式仅提供文件中的缓存值，未计算公式。')}
              if(!cell.covered&&value){
                if(++cells>L.cells||!sheet.counted)result.truncated=true
                else sheet.text.append('R'+span(row.start,row.count)+' C'+span(cell.start,cell.count)+(row.hidden?'（隐藏行）':'')+'：'+value+'\n')
              }
              if(cell.text.truncated)result.truncated=true
              cell=undefined
            }
            if(row?.depth===depth){if(cell)invalid();row=undefined}
            if(sheet?.depth===depth){if(row||cell)invalid();finishSheet()}
          }else if(kind==='odp'&&slide?.depth===depth)finishSlide()
        }
        if(depth===3){if(pCount||sheet||slide||row||cell||skipDepth)invalid();inBody=false}
      }
      stack.pop()
    }
  })
  if(bodyCount!==1||bodyKinds!==1||inBody)invalid()
  if(kind==='odt')addCollector(result,'正文',rootText)
  if(kind==='ods')result.warn('读取工作表保存的文字和值，重复行列以编号范围表示，可能包含隐藏单元格；未计算公式或恢复版式。')
  if(kind==='odp')result.warn('读取幻灯片文字，可能包含隐藏幻灯片；未读取备注、母版或恢复版式。')
}
export function inspectOdf(kind,bytes){
  if(!Object.hasOwn(mime,kind))invalid()
  const {files,names}=readOdfZip(bytes)
  // Exact MIME match (not a trim/conversion), no extension-only dispatch.
  if(!files.get('mimetype').equals(Buffer.from(mime[kind],'ascii')))invalid()
  for(const name of names)pathType(name)
  checkManifest(files.get('META-INF/manifest.xml'),names,mime[kind])
  // Even non-output parts must pass scope-free XML validation and security.
  for(const [name,data] of files)if(name!=='mimetype'&&name!=='META-INF/manifest.xml'&&name!=='content.xml'){
    const parents=[]
    walkXml(data,{open(x){secureOpen(x,parents.at(-1),names);parents.push(x)},text(s){secureText(s,parents.at(-1))},close(){parents.pop()}})
  }
  const result=new DocumentResult(kind)
  extractContent(kind,files.get('content.xml'),names,result)
  result.warn('仅提取本地已保存文字；忽略图片、批注、修改痕迹和部分隐藏文字，不执行脚本、公式或链接。')
  if(!result.sections.some(s=>s.text.trim()))result.warn('文件未发现可提取的文字。')
  return result.result()
}
