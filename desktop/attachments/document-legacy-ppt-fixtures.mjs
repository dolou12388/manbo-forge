// Synthetic, non-user PPT stream builders for exact known-text and malformed
// graph tests only. CFB envelope tests use the separate shared test builder.
function u16(n){const b=Buffer.alloc(2);b.writeUInt16LE(n);return b}
export function pptU32(n){const b=Buffer.alloc(4);b.writeUInt32LE(n>>>0);return b}
export function pptRecord(type,parts=[],version=0,instance=0){
 const body=Buffer.isBuffer(parts)?parts:Buffer.concat(parts)
 const head=Buffer.concat([u16((instance<<4)|version),u16(type),pptU32(body.length)])
 return Buffer.concat([head,body])
}
export const pptContainer=(type,parts=[],instance=0)=>pptRecord(type,parts,15,instance)
function bodyText(text,ansi=false){
 return [pptRecord(0x0f9f,pptU32(4)),pptRecord(ansi?0x0fa8:0x0fa0,Buffer.from(text,ansi?'latin1':'utf16le'))]
}
export function pptShape(id,{text='',ansi=false,deleted=false,ole=false,group=false,outline,extra=[],textExtra=[]}={}){
 const flags=pptRecord(0xf00a,[pptU32(id),pptU32((group?1:0)|(deleted?8:0)|(ole?16:0))],2,0)
 const textRows=outline!==undefined?[pptRecord(0x0f9e,pptU32(outline))]:text?bodyText(text,ansi):[]
 return pptContainer(0xf004,[flags,...extra,...(textRows.length||textExtra.length?[pptContainer(0xf00d,[...textRows,...textExtra])]:[])])
}
export function pptSlide({shapes=[],extra=[],masterId=0,notesId=0}={}){
 const a=Buffer.alloc(24);a.writeUInt32LE(masterId>>>0,12);a.writeUInt32LE(notesId>>>0,16)
 return pptContainer(0x03ee,[pptRecord(0x03ef,a,2),pptContainer(0x040c,[pptContainer(0xf002,shapes)]),...extra])
}
function slideList(slides,instance=0){
 const list=[]
 for(const s of slides){
   const a=Buffer.alloc(20);a.writeUInt32LE(s.ref,0);a.writeUInt32LE((s.outline||[]).length,8);a.writeUInt32LE(s.id>>>0,12)
   list.push(pptRecord(0x03f3,a))
   for(const t of s.outline||[])list.push(...bodyText(typeof t==='string'?t:t.text,!!t.ansi))
 }
 return pptContainer(0x0ff0,list,instance)
}
export function pptDocument(slides,{extra=[],masters=[],notes=[],notesMaster=0,handout=0}={}){
 const d=Buffer.alloc(40)
 for(const off of [0,4,8,12,16,20])d.writeUInt32LE(3600,off)
 d.writeUInt32LE(notesMaster,24);d.writeUInt32LE(handout,28)
 return pptContainer(0x03e8,[pptRecord(0x03e9,d,1),...extra,
  ...(masters.length?[slideList(masters,1)]:[]),slideList(slides),...(notes.length?[slideList(notes,2)]:[]),pptRecord(0x03ea)])
}
function currentUser(pos,token){
 const b=Buffer.alloc(24);b.writeUInt32LE(20,0);b.writeUInt32LE(token>>>0,4);b.writeUInt32LE(pos,8)
 b.writeUInt16LE(0x03f4,14);b[16]=3;b.writeUInt32LE(8,20)
 return pptRecord(0x0ff6,b)
}
export function pptStreamFixture(edits,{token=0xe391c05f,encryptedEdit=false}={}){
 const parts=[],positions=[];let cursor=0,last=0,seed=1
 function push(x){const n=cursor;parts.push(x);cursor+=x.length;return n}
 for(const [i,objects] of edits.entries()){
   const table=[]
   for(const [id,object] of objects){
     seed=Math.max(seed,id);const off=push(object);table.push(pptU32(0x100000|id),pptU32(off))
   }
   const dir=push(pptRecord(0x1772,table))
   const edit=Buffer.alloc(encryptedEdit&&i===edits.length-1?32:28)
   edit[7]=3;edit.writeUInt32LE(last,8);edit.writeUInt32LE(dir,12);edit.writeUInt32LE(1,16);edit.writeUInt32LE(seed,20)
   last=push(pptRecord(0x0ff5,edit));positions.push({dir,edit:last})
 }
 return {streams:new Map([['Current User',currentUser(last,token)],['PowerPoint Document',Buffer.concat(parts)]]),positions}
}
export function simplePptFixture(slides,{documentExtra=[],extraObjects=[],...options}={}){
 const rows=slides.map((s,i)=>({id:s.id??0x100+i,ref:s.ref??2+i,outline:s.outline||[],...s}))
 const objects=[[1,pptDocument(rows,{extra:documentExtra})],...rows.map((s,i)=>[s.ref,pptSlide({...s,shapes:s.shapes||[pptShape(i+1,{text:s.text,ansi:s.ansi})]})]),...extraObjects]
 return pptStreamFixture([objects],options)
}
