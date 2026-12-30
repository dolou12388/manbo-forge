import {documentLimits} from './document-limits.mjs'

// Strict read-only Microsoft Compound File Binary admission for legacy Office.
// MS-CFB §§2.2–2.7: https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-cfb/28488197-8193-49d7-84d8-dfd692418ccd
// Intentionally root-only. There is no OLE object loader, file-system path,
// decompression, macro interpreter or link resolution in this module.
const FREE=0xffffffff,END=0xfffffffe,FAT=0xfffffffd,DIF=0xfffffffc
const MAGIC=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]
const metadata=['\u0005SummaryInformation','\u0005DocumentSummaryInformation','\u0001CompObj','\u0001Ole']
const mainNames={doc:['WordDocument','0Table','1Table','Data'],xls:['Workbook','Book'],ppt:['Current User','PowerPoint Document','Pictures']}
const MAX_DIR_ENTRIES=4096,MAX_STREAMS=32
const invalid='旧版 Office 复合文件结构无效或超出安全限制'
const unsafe='旧版 Office 文档包含嵌入对象、宏、加密或未知存储/流；拒绝读取'
const check=(ok,msg=invalid)=>{if(!ok)throw Error(msg)}
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength)
const u16=(v,p)=>v.getUint16(p,true),u32=(v,p)=>v.getUint32(p,true)

// Expose canonical Office stream names for a fixed parser contract, not
// aliases, untrusted directory paths, slack sectors or storage metadata.
export function readLegacyCfb(kind,bytes){
  check(Object.hasOwn(mainNames,kind),'不支持此旧版 Office 文件类型')
  check(bytes instanceof Uint8Array&&bytes.byteLength>=512&&bytes.byteLength<=documentLimits.raw)
  const h=dv(bytes)
  check(MAGIC.every((b,i)=>bytes[i]===b))
  check(bytes.subarray(8,24).every(v=>v===0)&&u16(h,0x1c)===0xfffe)
  const major=u16(h,0x1a),shift=u16(h,0x1e)
  check((major===3&&shift===9||major===4&&shift===12)&&u16(h,0x20)===6&&bytes.subarray(0x22,0x28).every(v=>v===0))
  const sectorSize=1<<shift,sectorCount=bytes.length/sectorSize-1,per=sectorSize/4
  check(Number.isSafeInteger(sectorCount)&&sectorCount>=3&&bytes.subarray(512,sectorSize).every(v=>v===0)&&u32(h,0x38)===4096)
  const regular=id=>Number.isInteger(id)&&id>=0&&id<sectorCount
  const sector=id=>{check(regular(id));return bytes.subarray((id+1)*sectorSize,(id+2)*sectorSize)}
  const fatCount=u32(h,0x2c),difCount=u32(h,0x48),dirCount=u32(h,0x28),miniCount=u32(h,0x40)
  check(fatCount>=Math.ceil(sectorCount/per)&&fatCount<=sectorCount&&difCount<=sectorCount&&miniCount<=sectorCount)
  check(major===3?dirCount===0:dirCount>0&&dirCount<=sectorCount)
  const owners=new Int32Array(sectorCount).fill(-1)
  const claim=(id,owner)=>{check(regular(id)&&owners[id]===-1);owners[id]=owner}
  const fatIds=[],difIds=[]
  const fatRef=id=>{if(fatIds.length<fatCount){claim(id,1);fatIds.push(id)}else check(id===FREE)}
  for(let i=0;i<109;i++)fatRef(u32(h,0x4c+4*i))
  let dif=u32(h,0x44)
  if(!difCount)check(dif===END)
  for(let i=0;i<difCount;i++){
    claim(dif,2);difIds.push(dif)
    const s=dv(sector(dif))
    for(let j=0;j<per-1;j++)fatRef(u32(s,4*j))
    dif=u32(s,sectorSize-4)
  }
  check(dif===END&&fatIds.length===fatCount)
  const fat=new Uint32Array(sectorCount)
  let at=0
  for(const id of fatIds){
    const s=dv(sector(id));for(let i=0;i<per;i++){
      const n=u32(s,4*i)
      if(at>=sectorCount){check(n===FREE);continue}
      check(regular(n)||[FREE,END,FAT,DIF].includes(n));fat[at++]=n
    }
  }
  check(at===sectorCount&&fatIds.every(id=>fat[id]===FAT)&&difIds.every(id=>fat[id]===DIF))

  // Every regular and mini sector may be owned by at most one chain. Exact
  // chain length is checked before bytes are allocated/copied; do not stop
  // at a claimed size while silently accepting overlap or a broken tail.
  const chain=(table,start,owned,owner,count,max=count??owned.length)=>{
    if(count===0){check(start===END||start===FREE);return []}
    const ids=[]
    while(start!==END){
      check(Number.isInteger(start)&&start>=0&&start<owned.length&&start<table.length&&owned[start]===-1&&ids.length<max)
      owned[start]=owner;ids.push(start);start=table[start]
    }
    check(ids.length>0&&(count===undefined||ids.length===count))
    return ids
  }
  const join=(ids,size,read,unit)=>{
    check(Number.isSafeInteger(size)&&size>=0&&size<=bytes.length&&Math.ceil(size/unit)===ids.length)
    const dest=new Uint8Array(size)
    for(let i=0;i<ids.length;i++){
      const offset=i*unit,take=Math.min(unit,size-offset)
      dest.set(read(ids[i]).subarray(0,take),offset)
    }
    return dest
  }
  const dirIds=chain(fat,u32(h,0x30),owners,3,major===4?dirCount:undefined,MAX_DIR_ENTRIES*128/sectorSize)
  const directory=join(dirIds,dirIds.length*sectorSize,sector,sectorSize),d=dv(directory)
  const entries=[],allow=new Map([...mainNames[kind],...metadata].map(n=>[n.toLowerCase(),n]))
  const actualNames=new Set()
  for(let p=0;p<directory.length;p+=128){
    const index=p/128,type=directory[p+66]
    if(!type){check(index!==0);entries.push(null);continue}
    check(index===0?type===5:type===2,unsafe)
    const n=u16(d,p+64);check(n>=2&&n<=64&&n%2===0&&u16(d,p+n-2)===0)
    let name=''
    for(let j=0;j<n-2;j+=2){const c=u16(d,p+j);check(c!==0);name+=String.fromCharCode(c)}
    const color=directory[p+67],left=u32(d,p+68),right=u32(d,p+72),child=u32(d,p+76),start=u32(d,p+116)
    const sizeLow=u32(d,p+120),sizeHigh=u32(d,p+124)
    check((color===0||color===1)&&sizeHigh===0&&sizeLow<=bytes.length)
    const key=index===0?'Root Entry':allow.get(name.toLowerCase())
    if(index===0){check(name==='Root Entry'&&left===FREE&&right===FREE)}
    else {
      // Other root streams, including object-native or linked-object
      // data, ObjectPool, VBA, encryption and unrecognized stores,
      // are not opened. Property/CompObj metadata is opaque and ignored by
      // content extractors; it never resolves a link.
      check(key&&!actualNames.has(key)&&child===FREE,unsafe)
      actualNames.add(key)
    }
    entries.push({key,type,left,right,child,start,size:sizeLow})
  }
  check(actualNames.size>0&&actualNames.size<=MAX_STREAMS)
  const root=entries[0]
  // Traverse only the root's sibling tree, checking unique reachability.
  // We don't depend on red-black balance or lexical ordering for lookup.
  // Inactive (type=0) directory slack is not decoded or exposed.
  const seen=new Set(),stack=[root.child]
  while(stack.length){
    const id=stack.pop()
    if(id===FREE)continue
    check(id>0&&id<entries.length&&entries[id]?.type===2&&!seen.has(id))
    seen.add(id);const e=entries[id];stack.push(e.left,e.right)
  }
  check(seen.size===actualNames.size)
  const miniIds=chain(fat,u32(h,0x3c),owners,4,miniCount)
  const miniSize=root.size
  check(miniSize%64===0)
  const rootIds=chain(fat,root.start,owners,5,Math.ceil(miniSize/sectorSize))
  check((miniSize===0)===(miniCount===0))
  const miniStore=join(rootIds,miniSize,sector,sectorSize),miniCapacity=miniSize/64
  const miniFat=new Uint32Array(miniCapacity),miniOwner=new Int32Array(miniCapacity).fill(-1)
  let mi=0
  for(const id of miniIds){const s=dv(sector(id));for(let i=0;i<per;i++){
    const n=u32(s,4*i)
    if(mi>=miniCapacity){check(n===FREE);continue}
    check(n===FREE||n===END||n<miniCapacity)
    miniFat[mi++]=n
  }}
  check(mi===miniCapacity)
  const result=new Map()
  let total=0
  for(const id of seen){
    const e=entries[id],small=e.size<4096
    total+=e.size;check(total<=bytes.length)
    const unit=small?64:sectorSize
    const ids=chain(small?miniFat:fat,e.start,small?miniOwner:owners,6+id,Math.ceil(e.size/unit))
    const value=join(ids,e.size,small?(n=>miniStore.subarray(n*64,(n+1)*64)):sector,unit)
    if(e.key==='\u0001Ole'){
      // Ordinary self-contained Office documents (e.g. LibreOffice PPT)
      // may identify their root container with an empty embedded-form
      // OLEStream header. Only the exact flag-zero, no-moniker form is
      // allowed, never linked/external OLE data. MS-OLEDS §§2.3.3,3.1.
      check((value.length===16||value.length===20)&&u32(dv(value),0)===0x02000001&&value.subarray(4).every(v=>v===0),unsafe)
    }
    result.set(e.key,value)
  }
  // No orphan allocated sector/mini-sector or unclaimed allocation-table
  // entry is accepted. FREE physical sectors can hold stale bytes; no output
  // stream ever includes them or bytes beyond its logical size.
  for(let i=0;i<sectorCount;i++)check(owners[i]!==-1?fat[i]!==FREE:fat[i]===FREE)
  for(let i=0;i<miniCapacity;i++)check(miniOwner[i]!==-1?miniFat[i]!==FREE:miniFat[i]===FREE)
  if(kind==='doc')check(result.get('WordDocument')?.length&&((result.get('0Table')?.length||0)+(result.get('1Table')?.length||0)>0))
  if(kind==='xls')check(result.get('Workbook')?.length||result.get('Book')?.length)
  if(kind==='ppt')check(result.get('Current User')?.length&&result.get('PowerPoint Document')?.length)
  return result
}
