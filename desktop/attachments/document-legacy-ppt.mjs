// PowerPoint 97-2003 text subset. Input is ONLY the root stream map validated
// by the compound-file broker, not a filename, archive, URL or raw CFB.
// MS-PPT 2.1.2, 2.3.1-6, 2.4.1-2, 2.4.14.3/5, 2.5.1, 2.7.2,
// MS-ODRAW 2.2.1/14/40. Never render, resolve relationships, interpret
// drawing payloads, parse embedded streams, or extract obsolete edit data.
import {DocumentResult,documentLimits as L} from './document-limits.mjs'

const T=Object.freeze({
  document:0x03e8,documentAtom:0x03e9,endDocument:0x03ea,slide:0x03ee,slideAtom:0x03ef,
  notes:0x03f0,slidePersist:0x03f3,master:0x03f8,vbaInfo:0x03ff,vbaAtom:0x0400,
  drawingGroup:0x040b,drawing:0x040c,handout:0x0fc9,slideList:0x0ff0,
  currentUser:0x0ff6,userEdit:0x0ff5,persistDirectory:0x1772,
  textHeader:0x0f9f,textChars:0x0fa0,textBytes:0x0fa8,outlineRef:0x0f9e,
  objectRef:0x0bc1,interactAtom:0x0ff3,oleStorage:0x1011,crypto:0x2f14,
  dg:0xf002,group:0xf003,shape:0xf004,shapeFlags:0xf00a,textbox:0xf00d,clientData:0xf011
})
const MAX_RECORDS=100000,MAX_EDITS=128,MAX_PERSISTS=16384,MAX_DEPTH=48,MAX_SLIDES=512
const malformed='PPT 结构损坏、版本或记录不受支持'
const unsafe='PPT 包含加密、宏、外部链接、嵌入对象或不支持的交互内容'
function need(ok,reason=malformed){if(!ok)throw Error(reason)}
// Containers for which the current MS-PPT/MS-ODRAW specifications identify
// a sequence of record headers, not arbitrary data. Unknown container kinds
// are rejected; unknown atoms are opaque, skipped, and never interpreted.
const containers=new Set([
 T.document,T.slide,T.notes,T.master,T.handout,T.slideList,T.vbaInfo,
 0x03f2,0x03fa,0x0402,0x0407,0x0408,0x0409,T.drawingGroup,T.drawing,
 0x0410,0x0411,0x0413,0x0414,0x07d0,0x07d5,0x07d6,0x07e3,0x07e4,0x07e6,0x07f8,
 0x0fae,0x0fb3,0x0fb5,0x0fc8,0x0fd9,0x0ff2,0x1014,0x1388,0x1389,0x138a,
 0x2b02,0x2b04,0x2b06,0x2b08,0x2ee0,0x2ee4,0x36b3,
 0xf000,0xf001,T.dg,T.group,T.shape,0xf005,T.textbox,T.clientData,0xf118,0xf119,0xf11a,
 0xf125,0xf12a,0xf12b,0xf12c,0xf12d,0xf12e,0xf12f,0xf130,0xf131,
 0xf13c,0xf13d,0xf13e,0xf13f,0xf144,0xf145
])
// Explicit current macro/OLE/link/control, network/media actions, review-
// diff streams and command animations are outside this text-only subset.
const prohibited=new Set([
 T.objectRef,0x0fc3,0x0fcc,0x0fcd,0x0fce,0x0fd1,0x0fd3,0x0fd7,0x0fe4,0x0fee,0x0ffb,
 0x1004,0x1005,0x1006,0x1007,0x100d,0x100e,0x100f,0x1010,T.oleStorage,0x1012,0x1013,0x1018,
 0x177d,0x177e,0x177f,0x2ee7,0x2eec,0x2eed,0x2eee,T.crypto,0x3714,0x3715,0xf132,0xf13b
])
function stream(streams,name){
 need(streams instanceof Map&&streams.has(name))
 const b=streams.get(name)
 need(b instanceof Uint8Array&&b.byteLength>=8&&b.byteLength<=L.raw)
 return Buffer.from(b.buffer,b.byteOffset,b.byteLength)
}
function records(b,from,end,budget){
 const rows=[]
 need(Number.isSafeInteger(from)&&Number.isSafeInteger(end)&&from>=0&&from<=end&&end<=b.length)
 while(from<end){
   need(++budget.count<=MAX_RECORDS&&end-from>=8)
   const word=b.readUInt16LE(from),type=b.readUInt16LE(from+2),length=b.readUInt32LE(from+4)
   const body=from+8
   need(length<=end-body)
   rows.push({offset:from,body,end:body+length,type,version:word&15,instance:word>>>4,length})
   from=body+length
 }
 return rows
}
function atom(r,type,length,version=0,instance=0){
 need(r&&r.type===type&&r.length===length&&r.version===version&&(instance===null||r.instance===instance))
 return r
}
function currentEdit(current,budget){
 // Current User contains exactly one special atom. The optional UTF16
 // username is sometimes outside its declared recLen in interoperable
 // writers (Apache POI). Admit only those exact extents, never another
 // record or arbitrary tail. The username is not decoded or returned.
 need(++budget.count<=MAX_RECORDS&&current.length>=32&&current.length<=32+3*255)
 need(current.readUInt16LE(0)===0&&current.readUInt16LE(2)===T.currentUser&&current.readUInt32LE(8)===20)
 const declared=current.readUInt32LE(4),namelen=current.readUInt16LE(20),shortSize=32+namelen,fullSize=shortSize+2*namelen
 need(namelen<=255&&(current.length===shortSize||current.length===fullSize))
 need(declared===shortSize-8||current.length===fullSize&&declared===fullSize-8)
 need(current.readUInt32LE(12)===0xe391c05f,unsafe)
 need(current.readUInt16LE(22)===0x03f4&&current[24]===3)
 // LibreOffice 26.8 writes a minor storage byte of 3; it does not alter
 // any used fields. Both admitted layouts have the same record extents.
 need([0,3].includes(current[25]))
 need([8,9].includes(current.readUInt32LE(28+namelen)))
 return current.readUInt32LE(16)
}
function resolvePersists(b,current,budget){
 // Inspect only top-level header framing, never dead object payload bytes.
 const top=new Map(records(b,0,b.length,budget).map(r=>[r.offset,r]))
 const mapping=new Map(),visited=new Set()
 let pos=currentEdit(current,budget),docId,seed,entries=0
 for(;;){
   need(pos>0&&!visited.has(pos)&&visited.size<MAX_EDITS)
   visited.add(pos)
   const edit=top.get(pos)
   need(edit&&edit.type===T.userEdit&&edit.version===0&&edit.instance===0)
   need(edit.length!==32,unsafe);atom(edit,T.userEdit,28)
   need(b[edit.body+6]===0&&b[edit.body+7]===3)
   const prev=b.readUInt32LE(edit.body+8),dpos=b.readUInt32LE(edit.body+12)
   need(prev<pos&&dpos>prev&&dpos<pos)
   const d=top.get(dpos)
   need(d&&d.type===T.persistDirectory&&d.version===0&&d.instance===0&&d.length>=8&&d.end<=pos)
   const id=b.readUInt32LE(edit.body+16),limit=b.readUInt32LE(edit.body+20)
   need(id===1&&limit>0&&limit<=0xfffff)
   if(docId===undefined){docId=id;seed=limit}
   const unique=new Set()
   for(let at=d.body;at<d.end;){
     need(d.end-at>=4);const packed=b.readUInt32LE(at);at+=4
     const start=packed&0xfffff,count=packed>>>20
     need(start>0&&count>0&&start+count-1<=0xffffe&&count<=(d.end-at)/4&&entries+count<=MAX_PERSISTS)
     for(let n=0;n<count;n++){
       const key=start+n,off=b.readUInt32LE(at);at+=4;entries++
       need(key<=limit&&!unique.has(key)&&off>=prev&&off<dpos&&top.has(off))
       unique.add(key)
       // Traversing newest to oldest: an older definition may not override
       // the current persisted object even if its text is still present.
       if(!mapping.has(key))mapping.set(key,top.get(off))
     }
   }
   if(!prev)break
   pos=prev
 }
 need(mapping.size&&[...mapping.keys()].every(k=>k<=seed))
 return {mapping,docId}
}
function scanLive(b,root,budget){
 // Reject active features using live record headers only, before ANY
 // section is returned. Opaque unknown atoms are never traversed.
 const todo=[[root,0]],childCache=new Map()
 while(todo.length){
   const [row,depth]=todo.pop()
   need(depth<=MAX_DEPTH&&!prohibited.has(row.type),prohibited.has(row.type)?unsafe:malformed)
   const p=row.body
   if(row.type===T.vbaAtom){
     atom(row,T.vbaAtom,12,2)
     // A zero-storage, zero-macro marker is emitted by LibreOffice too.
     need(b.readUInt32LE(p)===0&&b.readUInt32LE(p+4)===0,unsafe)
   }
   if(row.type===T.interactAtom){
     atom(row,T.interactAtom,16)
     const action=b[p+8]
     need([0,3,7].includes(action)&&b.readUInt32LE(p)===0,unsafe)
   }
   if(row.type===T.shapeFlags){
     atom(row,T.shapeFlags,8,2,null)
     need((b.readUInt32LE(p+4)&0x10)===0,unsafe)
   }
   if([0xf00b,0xf121,0xf122].includes(row.type)){
     // FOPT table framing and complex data lengths are checked, but
     // the contents of complex shapes/blips are never dereferenced.
     need(row.version===3&&row.instance*6<=row.length)
     let extra=0
     for(let i=0;i<row.instance;i++){
       const off=p+i*6,id=b.readUInt16LE(off),value=b.readUInt32LE(off+2),prop=id&0x3fff
       if(id&0x8000){extra+=value;need(extra<=row.length-row.instance*6)}
       // Newer OOXML replacement content can supersede the binary shape;
       // do not return its old fallback as if it were current text.
       need(prop!==0x03a9,unsafe)
       // Name flags for images and fill/line blips: only literal comment
       // metadata (zero) can pass this subset; linked resources are refused.
       if([0x106,0x110,0x188,0x1c7].includes(prop))need(value===0,unsafe)
     }
     need(extra+row.instance*6===row.length)
   }
   if(row.type===0xf007){
     need(row.length>=36)
     // FBSE's tag of 0xFF identifies an external file. Never parse pictures
     // or resolve names/offsets to resources outside the admitted streams.
     need(b.readUInt16LE(p+18)!==0xff,unsafe)
   }
   if(row.version===15){
     need(containers.has(row.type)||row.type===0x0fd0)
     const nested=records(b,p,row.end,budget);childCache.set(row.offset,nested)
     if(row.type===T.vbaInfo)need(nested.length===1&&nested[0].type===T.vbaAtom,unsafe)
     if(row.type===0x0409)need(nested.length===1&&nested[0].type===0x040a,unsafe)
     for(let i=nested.length-1;i>=0;i--)todo.push([nested[i],depth+1])
   }else need(!containers.has(row.type))
 }
 return childCache
}
function getUnique(rows,type,required=true){
 const found=rows.filter(x=>x.type===type);need(found.length<2&&(!required||found.length===1));return found[0]
}
function textAtom(b,r){
 need(r.version===0&&r.instance===0&&(r.type===T.textBytes||r.type===T.textChars))
 const u16=r.type===T.textChars
 need(!u16||r.length%2===0)
 const count=u16?r.length/2:r.length
 let end=Math.min(count,L.sectionChars+1)
 // Validate every unit, including the unreturned tail; retain only bounded
 // prefix text and never split a Unicode surrogate pair.
 for(let i=0;i<count;i++){
   const ch=u16?b.readUInt16LE(r.body+i*2):b[r.body+i]
   need(ch!==0)
   if(u16&&ch>=0xd800&&ch<=0xdbff){
     need(i+1<count);const lo=b.readUInt16LE(r.body+2*(i+1));need(lo>=0xdc00&&lo<=0xdfff)
     if(end===i+1)end=i
     i++
   }else if(u16)need(ch<0xdc00||ch>0xdfff)
 }
 const text=b.subarray(r.body,r.body+end*(u16?2:1)).toString(u16?'utf16le':'latin1')
   .replace(/\r\n?|\u000b/g,'\n')
 return {text,truncated:end<count}
}
function header(b,r){
 atom(r,T.textHeader,4,0,null);need(b.readUInt32LE(r.body)<=8)
 return {text:'',truncated:false,seen:false}
}
function slideEntries(b,rows){
 const slides=[],ids=new Set(),refs=new Set()
 let slide,body
 const finish=()=>{if(slide)need(slide.outline.length===slide.count)}
 for(const row of rows){
   if(row.type===T.slidePersist){
     finish();atom(row,T.slidePersist,20)
     const ref=b.readUInt32LE(row.body),count=b.readUInt32LE(row.body+8),id=b.readUInt32LE(row.body+12)
     need(ref>0&&id>=0x100&&id<0x80000000&&count<=8&&!ids.has(id)&&!refs.has(ref)&&slides.length<MAX_SLIDES)
     ids.add(id);refs.add(ref);slide={id,ref,count,outline:[]};slides.push(slide);body=null
   }else if(row.type===T.textHeader){
     need(slide&&slide.outline.length<8);body=header(b,row);slide.outline.push(body)
   }else if(row.type===T.textChars||row.type===T.textBytes){
     need(body&&!body.seen);Object.assign(body,textAtom(b,row),{seen:true})
   }else{
     // No unbound text before a persisted slide. Styling and meta atoms
     // accompanying a real text header are opaque to this text subset.
     need(slide&&body)
   }
 }
 finish();return slides
}
function auxiliaryRefs(b,rows,instance){
 const ids=new Set(),refs=new Set(),out=[]
 for(const row of rows){
   atom(row,T.slidePersist,20)
   const ref=b.readUInt32LE(row.body),id=b.readUInt32LE(row.body+12)
   need(ref>0&&id>0&&!ids.has(id)&&!refs.has(ref)&&out.length<MAX_SLIDES)
   need(instance!==1||id>=0x80000000)
   ids.add(id);refs.add(ref);out.push({id,ref})
 }
 return out
}
function textboxText(b,rows,outline,used){
 let data,ref
 for(const row of rows){
   if(row.type===T.outlineRef){
     atom(row,T.outlineRef,4)
     need(ref===undefined&&!data)
     ref=b.readUInt32LE(row.body);need(ref<outline.length&&!used.has(ref))
   }else if(row.type===T.textHeader){
     need(ref===undefined&&!data);data=header(b,row)
   }else if(row.type===T.textChars||row.type===T.textBytes){
     need(data&&!data.seen);Object.assign(data,textAtom(b,row),{seen:true})
   }
 }
 if(ref!==undefined){used.add(ref);return outline[ref]}
 return data||null
}
function drawingText(b,slide,drawing,cache,result){
 const outline=slide.outline,seen=new Set(),shapeIds=new Set()
 let text='',truncated=false
 // Only the drawing tree of this actual current slide can contribute
 // text. Ignore stale/deleted shapes, not merely unreferenced edit records.
 const append=data=>{
   if(!data)return
   if(!data.text){truncated||=data.truncated;return}
   const next=(text?'\n':'')+data.text,remaining=Math.max(0,L.sectionChars+1-text.length)
   text+=next.slice(0,remaining);truncated||=data.truncated||next.length>remaining
 }
 const shapeState=row=>{
   const rows=cache.get(row.offset),flags=getUnique(rows,T.shapeFlags);atom(flags,T.shapeFlags,8,2,null)
   return {id:b.readUInt32LE(flags.body),bits:b.readUInt32LE(flags.body+4)}
 }
 const walk=(row,depth)=>{
   need(depth<=MAX_DEPTH)
   const rows=cache.get(row.offset);need(rows)
   if(row.type===T.shape){
     const {id,bits}=shapeState(row);need(id>0&&!shapeIds.has(id));shapeIds.add(id)
     if(bits&8)return // Deleted shapes can exist within the live drawing.
     const tb=getUnique(rows,T.textbox,false)
     if(tb)append(textboxText(b,cache.get(tb.offset),outline,seen))
     return
   }
   if(row.type===T.drawing){
     const dg=getUnique(rows,T.dg);need(!rows.some(x=>[T.group,T.shape,T.textbox].includes(x.type)))
     return walk(dg,depth+1)
   }
   if(row.type===T.group){
     // The first shape represents the group itself. A deleted group can
     // retain children whose individual deleted bits are not set.
     need(rows[0]?.type===T.shape)
     const {bits}=shapeState(rows[0]);need((bits&1)!==0)
     if(bits&8)return
   }
   for(const child of rows){
     if([T.group,T.shape].includes(child.type))walk(child,depth+1)
     else need(child.type!==T.textbox&&child.type!==T.dg)
   }
 }
 walk(drawing,0)
 // A referenced outline is live only when a real nondeleted shape resolves
 // it. Do not append orphaned placeholder text or guess from the raw list.
 for(let i=0;i<outline.length;i++)if(outline[i].text&&!seen.has(i))result.warn('忽略未被当前幻灯片形状引用的占位文字。')
 return {text,truncated}
}

export function inspectLegacyPpt(streams){
 const current=stream(streams,'Current User'),b=stream(streams,'PowerPoint Document')
 need(current.length+b.length<=L.raw)
 const budget={count:0},result=new DocumentResult('ppt')
 const {mapping,docId}=resolvePersists(b,current,budget)
 const usedObjects=new Set()
 // A persist map may contain obsolete nonreferenced objects. No payload is
 // extracted from them; explicit forbidden storage types still fail closed.
 for(const row of mapping.values())need(!prohibited.has(row.type),unsafe)
 const live=(id,types)=>{
   const row=mapping.get(id)
   need(row&&types.includes(row.type)&&row.version===15&&row.instance===0&&!usedObjects.has(row.offset))
   usedObjects.add(row.offset)
   const cache=scanLive(b,row,budget)
   return {row,cache}
 }
 const doc=live(docId,[T.document]),rows=doc.cache.get(doc.row.offset)
 const info=getUnique(rows,T.documentAtom);atom(info,T.documentAtom,40,1)
 need(rows[0]===info)
 const end=getUnique(rows,T.endDocument);atom(end,T.endDocument,0);need(rows.at(-1)===end)
 const lists=new Map()
 for(const row of rows.filter(x=>x.type===T.slideList)){
   need([0,1,2].includes(row.instance)&&!lists.has(row.instance));lists.set(row.instance,doc.cache.get(row.offset))
 }
 const masters=auxiliaryRefs(b,lists.get(1)||[],1),notes=auxiliaryRefs(b,lists.get(2)||[],2)
 const masterIds=new Set(masters.map(x=>x.id)),noteIds=new Set(notes.map(x=>x.id))
 for(const x of masters)live(x.ref,[T.master,T.slide])
 for(const x of notes)live(x.ref,[T.notes])
 for(const [off,type] of [[24,T.notes],[28,T.handout]]){
   const id=b.readUInt32LE(info.body+off);if(id)live(id,[type])
 }
 const slides=slideEntries(b,lists.get(0)||[])
 // The entire current presentation is inspected even if the display/model
 // text budget has been consumed, to avoid trusting a partly checked file.
 for(const [i,slide] of slides.entries()){
   const {row,cache}=live(slide.ref,[T.slide]),children=cache.get(row.offset)
   const props=getUnique(children,T.slideAtom);atom(props,T.slideAtom,24,2);need(children[0]===props)
   const masterId=b.readUInt32LE(props.body+12),notesId=b.readUInt32LE(props.body+16)
   need((!masterId||masterIds.has(masterId))&&(!notesId||noteIds.has(notesId)))
   const drawing=getUnique(children,T.drawing),data=drawingText(b,slide,drawing,cache,result)
   if(i<L.sections)result.add('幻灯片 '+(i+1),data.text,data.truncated)
   else result.truncated=true
 }
 result.warn('仅提取当前幻灯片的文字形状，顺序为文件中的形状顺序，不代表实际播放可见性；不渲染图片、图表、艺术字、版式、母版、备注或其他嵌入内容。')
 if(!result.sections.some(x=>x.text.trim()))result.warn('当前幻灯片未包含可提取的文字形状。')
 return result.result()
}
