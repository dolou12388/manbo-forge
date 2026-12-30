import {DocumentResult,documentLimits as L,trimText} from './document-limits.mjs'

// Read-only BIFF8 subset, [MS-XLS]:
// https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/
// Record enumeration: https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/7c84e174-e96f-45e0-b23f-a5e81f8b5def
// This parser never evaluates a formula, follows a link, or interprets an
// embedded object. Only a fully preflighted Workbook and its current sheets
// may contribute cell values. Unknown active records are an explicit refusal.
const BAD='旧版 XLS 文件结构损坏或超出安全限制'
const UNSAFE='旧版 XLS 含无法安全读取的宏、外部链接、对象、加密或不支持的记录'
const check=(ok,msg=BAD)=>{if(!ok)throw Error(msg)}
const V=b=>new DataView(b.buffer,b.byteOffset,b.byteLength)
const u16=(b,p)=>V(b).getUint16(p,true),u32=(b,p)=>V(b).getUint32(p,true)
const sumLimit=2*1024*1024,recordsLimit=100000
const BOF=0x0809,EOF=0x000a,CONT=0x003c,SST=0x00fc
const globals=new Set([
  // BIFF8 workbook settings, format tables, ordinary view/print options
  0x00e1,0x00c1,0x00e2,0x005c,0x0042,0x0161,0x01c0,0x013d,0x009c,0x01af,0x01bc,
  0x003d,0x0040,0x008d,0x0022,0x000e,0x01b7,0x00da,0x0031,0x041e,0x00e0,0x0293,
  0x0160,0x008c,0x01c1,0x00ff,0x0092,0x000c,0x000f,0x0010,0x0011,0x0012,0x0013,
  0x0019,0x005f,0x0086,
  0x0085,0x00fc,0x00eb,0x0863,0x0018,0x01ae,0x0017
])
// Never admit CodeName, ObProj, Obj, HLink, DBQuery/QueryTable,
// ExternName, XCT/CRN, dialog/control, pivot/chart, smart document, or
// unsupported FRT/continuations by default.
const sheets=new Set([
  0x000c,0x000f,0x0011,0x0010,0x005f,0x0080,0x0225,0x0081,0x002a,0x002b,0x0082,
  0x0014,0x0015,0x0083,0x0084,0x0026,0x0027,0x0028,0x0029,0x00a1,0x0055,0x007d,
  0x0200,0x0208,0x00ec,0x023e,0x001d,0x0867,0x020b,0x00d7,0x000d,0x0012,0x0013,
  0x0019,0x001a,0x001b,0x0041,0x00a0,0x00e5,
  0x00fd,0x0203,0x027e,0x00bd,0x0204,0x0205,0x0201,0x00be,0x0006,0x0207,0x04bc
])
const ERR=new Map([[0,'#NULL!'],[7,'#DIV/0!'],[15,'#VALUE!'],[23,'#REF!'],[29,'#NAME?'],[36,'#NUM!'],[42,'#N/A'],[43,'#GETTING_DATA']])
function errorValue(n){check(ERR.has(n));return ERR.get(n)}
function boolValue(n){check(n===0||n===1);return n?'TRUE':'FALSE'}
function finite(n){check(Number.isFinite(n));return String(n)}
const nameOk=s=>s.length>=1&&s.length<=31&&!/[\u0000-\u001f\u007f\[\]:*?/\\]/u.test(s)&&!s.startsWith("'")&&!s.endsWith("'")
function validUnicode(s){check(typeof s.isWellFormed!=='function'||s.isWellFormed());return s}
function decode(b,wide){
  check(!wide||b.length%2===0)
  // Compressed BIFF8 Unicode stores the low byte of each UTF-16 unit,
  // NOT ANSI code-page characters (notably 0x80–0x9F).
  return Buffer.from(b.buffer,b.byteOffset,b.byteLength).toString(wide?'utf16le':'latin1')
}
function charsIn(b,at,count,wide){const end=at+count*(wide?2:1);check(end<=b.length);return {s:validUnicode(decode(b.subarray(at,end),wide)),end}}
function bof(b,dt){check(b.length===16&&u16(b,0)===0x0600&&u16(b,2)===dt,UNSAFE)}
function boundSheet(b){
  check(b.length>=9&&b[4]<=2&&b[5]===0,b[5]===0?BAD:UNSAFE)
  const n=b[6],wide=b[7];check(wide<=1)
  const {s,end}=charsIn(b,8,n,wide);check(end===b.length&&nameOk(s))
  return {offset:u32(b,0),name:s,hidden:b[4]!==0}
}
function unicodeRecord(b,at=0){
  check(b.length-at>=3)
  const n=u16(b,at),wide=b[at+2];check(wide<=1)
  const {s,end}=charsIn(b,at+3,n,wide);check(end===b.length)
  return s
}

// SST XLUnicodeRichExtendedString: fixed-size header remains within one
// record, character continuation gets a new fHighByte byte and may change
// compression; runs and ExtRst are length-delimited opaque data.
// https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/173d9f51-e5d3-43da-8de2-be7f22e119b9
class Parts {
  constructor(parts){this.parts=parts;this.i=0;this.p=0}
  advance(){while(this.i<this.parts.length&&this.p===this.parts[this.i].length){this.i++;this.p=0}}
  peek(){this.advance();check(this.i<this.parts.length);return this.parts[this.i]}
  fixed(n){const cur=this.peek();check(this.p+n<=cur.length);const b=cur.subarray(this.p,this.p+n);this.p+=n;return b}
  skip(n){check(Number.isSafeInteger(n)&&n>=0&&n<=L.raw);while(n){const cur=this.peek(),k=Math.min(n,cur.length-this.p);this.p+=k;n-=k}}
  text(n,wide){
    const chunks=[]
    while(n){
      if(this.i>=this.parts.length)check(false)
      if(this.p===this.parts[this.i].length){this.advance();check(this.i<this.parts.length);wide=this.fixed(1)[0];check(wide<=1)}
      const cur=this.parts[this.i],unit=wide?2:1,avail=cur.length-this.p,take=Math.min(n,Math.floor(avail/unit))
      check(take>0)
      chunks.push(decode(cur.subarray(this.p,this.p+take*unit),wide));this.p+=take*unit;n-=take
      if(n)check(this.p===cur.length) // UTF-16 units may not straddle records.
    }
    return validUnicode(chunks.join(''))
  }
  done(){this.advance();return this.i===this.parts.length}
}
function sharedStrings(parts){
  const r=new Parts(parts),header=r.fixed(8),total=u32(header,0),unique=u32(header,4)
  check(unique<=L.cells&&total>=unique&&total<=1000000)
  const out=[];let chars=0
  for(let i=0;i<unique;i++){
    // Compute optional-header length before consuming its fields. A malicious
    // split fixed header must not accidentally consume a continuation flag.
    const h=r.fixed(3),n=u16(h,0),flags=h[2];check((flags&~0x0d)===0&&n<=32767)
    const optional=(flags&8?2:0)+(flags&4?4:0)
    let runs=0,ext=0
    if(optional){
      check(r.i<r.parts.length&&r.p+optional<=r.parts[r.i].length)
      const v=r.fixed(optional)
      if(flags&8)runs=u16(v,0)
      if(flags&4)ext=u32(v,flags&8?2:0)
    }
    chars+=n;check(chars<=sumLimit&&runs<=n+1&&ext<=L.raw)
    out.push(r.text(n,flags&1))
    // FormatRun (4 bytes) and ExtRst are not interpreted/executed.
    r.skip(runs*4+ext)
  }
  check(r.done());return out
}
function rk(b,at){
  const n=u32(b,at)
  let number
  if(n&2)number=(n|0)>>2
  else{const tmp=new DataView(new ArrayBuffer(8));tmp.setUint32(4,n&0xfffffffc,true);number=tmp.getFloat64(0,true)}
  return finite((n&1)?number/100:number)
}
function coord(row,col){check(Number.isInteger(row)&&row>=0&&row<=65535&&Number.isInteger(col)&&col>=0&&col<=255);let s='',c=col+1;while(c){c--;s=String.fromCharCode(65+c%26)+s;c=Math.floor(c/26)}return s+(row+1)}
function rowsOf(bytes){
  const v=V(bytes),array=[]
  let p=0
  while(p<bytes.length){
    if(bytes.length-p<4||u32(bytes,p)===0){
      // Zero padding is permitted only after all advertised worksheet ends.
      check(bytes.subarray(p).every(v=>v===0));break
    }
    check(array.length<recordsLimit)
    const id=v.getUint16(p,true),len=v.getUint16(p+2,true)
    check(len<=8224&&p+4+len<=bytes.length)
    array.push({id,offset:p,end:p+4+len,b:bytes.subarray(p+4,p+4+len)});p+=4+len
  }
  return array
}
function drawing(b,group){
  // A conservative passive Escher scaffold only. Linked images, complex
  // properties, embedded clients/objects and other drawing records are not
  // needed to read worksheet cells. Do not inflate any image or payload.
  const containers=new Set([0xf000,0xf002,0xf003,0xf004]),atoms=new Set([0xf006,0xf008,0xf009,0xf00a,0xf00b,0xf11e])
  const stack=[{p:0,end:b.length,depth:0}],v=V(b);let first=true,seen=0
  while(stack.length){
    const s=stack.at(-1);if(s.p===s.end){stack.pop();continue}
    check(s.end-s.p>=8&&++seen<=2048&&s.depth<32)
    const ver=v.getUint16(s.p,true),type=v.getUint16(s.p+2,true),n=v.getUint32(s.p+4,true),at=s.p+8
    check(n<=s.end-at)
    if(first){check(type===(group?0xf000:0xf002)&&n===b.length-8);first=false}
    s.p=at+n
    if((ver&15)===15){check(containers.has(type),UNSAFE);stack.push({p:at,end:at+n,depth:s.depth+1})}
    else{
      check(atoms.has(type),UNSAFE)
      if(type===0xf00b){
        check(n===(ver>>>4)*6,UNSAFE)
        for(let p=at;p<at+n;p+=6)check([0x00bf,0x0181,0x01c0].includes(v.getUint16(p,true)),UNSAFE)
      }
    }
  }
  check(!first)
}
function future(b,id){check(b.length===(id===0x0863?21:23)&&u16(b,0)===id&&(id===0x0867||u32(b,12)===b.length),UNSAFE)}
const trustedFunctions=new Set([
  // Explicit pure worksheet-function ID ranges reviewed against MS-XLS Ftab:
  // https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/00b5dd7d-51ca-4938-b7b7-483fe0e5933b
  // COUNT..GROWTH, PV..OFFSET, math/text/date/lookups/statistics. No
  // XLM GOTO/HALT/EXEC/SET.NAME/FILES/REGISTER/CALL/GET.* macro commands,
  // UDF/Cetab, INDIRECT or HYPERLINK/RTD.
  ...Array.from({length:53},(_,i)=>i),
  ...Array.from({length:23},(_,i)=>56+i),
  82,83,86,97,98,99,100,101,102,105,109,
  ...Array.from({length:11},(_,i)=>111+i),
  124,126,127,128,129,130,131,140,141,142,143,144,
  162,163,164,165,167,168,169,183,184,189,190,
  ...Array.from({length:7},(_,i)=>193+i),
  ...Array.from({length:13},(_,i)=>204+i),
  219,220,221,222,227,228,229,230,231,232,233,234,235,247,252,261,
  ...Array.from({length:64},(_,i)=>269+i),
  336,337,342,343,344,345,346,347,350,351,354,360,361,362,363,364,365,366,367
])
// PTG validation is structural only, never evaluation or construction of a
// formula string. ExternName/PtgNameX, XLM command, and unknown tokens are
// rejected even when a plausible cached value is present.
function tokens(b,{xti=0,names=0,shared=false}={}){
  let p=0,count=0
  while(p<b.length){
    const t=b[p],base=t>=0x20?0x20|(t&0x1f):t
    let n
    check(++count<=4096&&t<=0x7f)
    if(shared)check(![0x0f,0x10,0x11,0x29,0x2a,0x2b,0x3a,0x3b,0x3c,0x3d].includes(base),UNSAFE)
    if(t>=3&&t<=0x16)n=1
    else if(t===0x17){check(p+3<=b.length&&b[p+2]<=1);n=3+b[p+1]*(b[p+2]?2:1)}
    else if(t===0x19){check(p+4<=b.length);const flag=b[p+1];check([1,2,4,8,16,64,65].includes(flag),UNSAFE);n=4+(flag===4?2*(u16(b,p+2)+1):0);if(flag===2||flag===8)check(p+4+u16(b,p+2)<=b.length)}
    else if(t===0x1c||t===0x1d)n=2
    else if(t===0x1e)n=3
    else if(t===0x1f)n=9
    else if(base===0x21||base===0x22){
      n=base===0x21?3:4;check(p+n<=b.length)
      const fn=u16(b,p+(n===3?1:2));check(trustedFunctions.has(fn),UNSAFE)
    }
    else if(base===0x23){n=5;check(p+n<=b.length&&u32(b,p+1)>=1&&u32(b,p+1)<=names,UNSAFE)}
    else if([0x24,0x2a,0x2c].includes(base))n=5
    else if([0x25,0x2b,0x2d].includes(base))n=9
    else if(base===0x29)n=3
    else if([0x3a,0x3b,0x3c,0x3d].includes(base)){n=base===0x3a||base===0x3c?7:11;check(p+n<=b.length&&u16(b,p+1)<xti,UNSAFE)}
    else check(false,UNSAFE)
    check(p+n<=b.length);p+=n
  }
  check(count>0)
}
function lbl(b,ctx,sheetCount){
  check(b.length>=15)
  const f=u16(b,0),n=b[3],cce=u16(b,4),wide=b[14]
  check((f&0xe)===0&&b[2]===0&&wide<=1&&n>0&&u16(b,6)===0&&u16(b,8)<=sheetCount&&b.subarray(10,14).every(v=>v===0),UNSAFE)
  const {s,end}=charsIn(b,15,n,wide)
  if(f&0x20)check(n===1&&[6,7,13].includes(s.charCodeAt(0))||['Print_Area','Print_Titles','_FilterDatabase'].includes(s),UNSAFE)
  else check(!/(?:^|\.)auto[_ .]?(?:open|close|activate|deactivate)$/i.test(s),UNSAFE)
  check(end+cce===b.length);tokens(b.subarray(end),ctx)
}
function literalCell(b,kind,ss){
  check(b.length>=6)
  if(kind===0x00fd){check(b.length===10&&u32(b,6)<ss.length);return {str:true,value:ss[u32(b,6)]}}
  if(kind===0x0203){check(b.length===14);return {value:finite(V(b).getFloat64(6,true))}}
  if(kind===0x027e){check(b.length===10);return {value:rk(b,6)}}
  if(kind===0x0205){check(b.length===8&&b[7]<=1);return {value:b[7]?errorValue(b[6]):boolValue(b[6])}}
  if(kind===0x0204)return {str:true,value:unicodeRecord(b,6)}
  if(kind===0x0201){check(b.length===6);return null}
  check(false)
}
function formulaValue(b,next,ctx){
  // FormulaValue: https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/39a0757a-c7bb-4e85-b144-3e7837b059d7
  check(b.length>=22)
  const cce=u16(b,20),flags=u16(b,14)
  check((flags&~0x2d)===0&&cce>0&&22+cce===b.length,UNSAFE)
  let shared
  if(flags&8){check(cce===5&&b[22]===1,UNSAFE);shared={row:u16(b,23),col:u16(b,25)};coord(shared.row,shared.col)}
  else tokens(b.subarray(22),ctx)
  let value,str=false,consume=false
  if(u16(b,12)!==0xffff){value=finite(V(b).getFloat64(6,true))}
  else if(b[6]===0){check(next?.id===0x0207);value=unicodeRecord(next.b);str=true;consume=true}
  else if(b[6]===1)value=boolValue(b[8])
  else if(b[6]===2)value=errorValue(b[8])
  else if(b[6]===3){value='';str=true}
  else check(false)
  return {value,str,formula:true,consume,stale:!!(flags&1),shared}
}
// A shared definition only authorizes cached values anchored at its exact
// first Formula. Count every user, reject overlaps and orphan definitions;
// no formula is expanded or evaluated.
// https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/984826cc-8bb7-412b-9907-7bbb9b08b4ad
function sharedDefinition(b,row,col,ctx,defs){
  check(b.length>=11&&defs.size<512)
  const lo=u16(b,0),hi=u16(b,2),left=b[4],right=b[5],count=b[7],cce=u16(b,8)
  check(lo<=row&&row<=hi&&left<=col&&col<=right&&b[6]===0&&count>0&&count<=(hi-lo+1)*(right-left+1)&&b.length===10+cce)
  for(const d of defs.values())check(d.hi<lo||d.lo>hi||d.right<left||d.left>right)
  tokens(b.subarray(10),{...ctx,shared:true})
  return {lo,hi,left,right,count,used:0}
}
function render(out,sheet,cells){
  let text='',bytes=0,cut=false
  const sorted=[...cells].sort((a,b)=>a[0]-b[0])
  for(const [code,v] of sorted){
    if(!v)continue
    const line=coord(code>>>8,code&255)+'：'+(v.str?JSON.stringify(v.value):v.value)+(v.formula?(v.stale?'（公式旧缓存，需重算）':'（公式缓存）'):'')+'\n'
    const t=trimText(line,Math.max(0,L.sectionChars-text.length),Math.max(0,L.sectionBytes-bytes))
    text+=t.text;bytes+=Buffer.byteLength(t.text)
    if(t.truncated){cut=true;break}
  }
  return out.add('工作表：'+sheet.name,text,cut)
}

export function inspectLegacyXls(streams){
  check(streams instanceof Map&&streams.has('Workbook')&&!streams.has('Book'),UNSAFE)
  const bytes=streams.get('Workbook')
  check(bytes instanceof Uint8Array&&bytes.length<=L.raw)
  const records=rowsOf(bytes);check(records.length>=4&&records[0].id===BOF);bof(records[0].b,5)
  let i=1,ss=null,books=[],xtis=[],labels=[],bounds=[],globalEnd,sstSeen=false
  const byName=new Set()
  for(;i<records.length;i++){
    const r=records[i],b=r.b
    if(r.id===EOF){check(b.length===0);globalEnd=r.end;i++;break}
    check(globals.has(r.id),UNSAFE)
    if(r.id===0x85){check(bounds.length<L.sections);const entry=boundSheet(b),key=entry.name.toUpperCase();check(!byName.has(key));byName.add(key);bounds.push(entry)}
    else if(r.id===SST){
      check(!sstSeen);sstSeen=true;const parts=[b]
      while(records[i+1]?.id===CONT){const v=records[++i].b;check(v.length>0);parts.push(v)}
      ss=sharedStrings(parts)
    }else if(r.id===0x01ae){check(b.length===4&&u16(b,2)===0x0401&&books.length===0,UNSAFE);books.push(u16(b,0))}
    else if(r.id===0x17){check(b.length>=2&&2+u16(b,0)*6===b.length&&xtis.length+u16(b,0)<=L.cells);for(let p=2;p<b.length;p+=6)xtis.push([u16(b,p),u16(b,p+2),u16(b,p+4)])}
    else if(r.id===0x18){check(labels.length<L.cells);labels.push(b)}
    else if(r.id===0xeb)drawing(b,true)
    else if(r.id===0x0863)future(b,r.id)
  }
  check(bounds.length>0&&globalEnd===records[i]?.offset&&books.every(n=>n===bounds.length))
  for(const [book,first,last] of xtis)check(book<books.length&&first<=last&&last<bounds.length,UNSAFE)
  const context={xti:xtis.length,names:labels.length}
  for(const b of labels)lbl(b,context,bounds.length)
  // Sheets are read in physical order, then emitted in BoundSheet8 order.
  // Every hidden sheet is fully preflighted too; no unsafe late record may
  // escape validation merely because a visible sheet reaches output limits.
  const ordered=[...bounds].sort((a,b)=>a.offset-b.offset),values=new Map()
  check(ordered[0].offset===globalEnd&&new Set(ordered.map(x=>x.offset)).size===bounds.length)
  let cellCount=0,formulaCount=0
  for(const sheet of ordered){
    check(records[i]?.id===BOF&&records[i].offset===sheet.offset);bof(records[i++].b,0x10)
    const cells=new Map(),defs=new Map();let seenWs=false,ended=false
    const put=(row,col,v)=>{
      coord(row,col);const id=row*256+col
      check(!cells.has(id)&&++cellCount<=L.cells);cells.set(id,v)
    }
    while(i<records.length){
      const r=records[i++],b=r.b
      if(r.id===EOF){check(b.length===0);ended=true;break}
      check(sheets.has(r.id),UNSAFE)
      if(r.id===0x81){check(!seenWs&&b.length===2&&(u16(b,0)&0x10)===0,UNSAFE);seenWs=true}
      else if(r.id===0xec)drawing(b,false)
      else if(r.id===0x0867)future(b,r.id)
      else if([0x00fd,0x0203,0x027e,0x0204,0x0205,0x0201].includes(r.id)){check(b.length>=6);put(u16(b,0),u16(b,2),literalCell(b,r.id,ss||[]))}
      else if(r.id===0xbd||r.id===0xbe){
        const unit=r.id===0xbd?6:2
        check(b.length>=6+unit&&(b.length-6)%unit===0)
        const row=u16(b,0),first=u16(b,2),last=u16(b,b.length-2)
        check(first<=last&&last<=255&&last-first+1===(b.length-6)/unit)
        for(let c=first;c<=last;c++)put(row,c,r.id===0xbd?{value:rk(b,6+(c-first)*unit)}:null)
      }else if(r.id===6){
        check(b.length>=22)
        const row=u16(b,0),col=u16(b,2)
        if(records[i]?.id===0x04bc){
          check((u16(b,14)&8)!==0&&u16(b,20)===5&&b.length===27&&b[22]===1&&u16(b,23)===row&&u16(b,25)===col)
          const key=row*256+col;check(!defs.has(key))
          defs.set(key,sharedDefinition(records[i++].b,row,col,context,defs))
        }
        const f=formulaValue(b,records[i],context)
        if(f.shared){
          const d=defs.get(f.shared.row*256+f.shared.col)
          check(d&&d.lo<=row&&row<=d.hi&&d.left<=col&&col<=d.right&&++d.used<=d.count)
        }
        if(f.consume)i++;put(row,col,f);formulaCount++
      }else if(r.id===0x04bc)check(false) // orphan shared definition
      else if(r.id===0x0207)check(false) // orphan String record
    }
    check(ended&&seenWs&&[...defs.values()].every(d=>d.used===d.count));values.set(sheet,cells)
  }
  check(i===records.length)
  const out=new DocumentResult('xls')
  out.warn('旧版 XLS 仅提取工作表文字和原始数值，不还原样式、日期显示、图形或打印布局。')
  if(formulaCount)out.warn('公式内容不执行或重算；仅展示文件中保存的缓存结果，可能已经过时。')
  const hidden=bounds.filter(s=>s.hidden).length
  if(hidden)out.warn('已核验并省略 '+hidden+' 个隐藏工作表的内容。')
  const visible=bounds.filter(s=>!s.hidden)
  for(let i=0;i<visible.length;i++){const sheet=visible[i];if(!render(out,sheet,values.get(sheet))){if(i+1<visible.length)out.truncated=true;break}}
  if(hidden===bounds.length)out.warn('没有可读取的可见工作表。')
  return out.result()
}
