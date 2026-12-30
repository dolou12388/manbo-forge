// Synthetic Office CFB fixtures only; allocates real FAT/DIFAT and miniFAT
// chains in both v3 and v4 sector sizes. No host document or path access.
const FREE=0xffffffff,END=0xfffffffe,FAT=0xfffffffd,DIF=0xfffffffc
export function cfbFixtureDetailed(streams,{major=3}={}){
  const rows=streams instanceof Map?[...streams]:Object.entries(streams)
  const sectorSize=major===3?512:4096,per=sectorSize/4,dirSectors=Math.ceil((rows.length+1)*128/sectorSize)
  const records=rows.map(([name,data])=>({name,data:new Uint8Array(data),start:END}))
  let miniCount=0
  for(const e of records)if(e.data.length>0&&e.data.length<4096){
    e.start=miniCount;miniCount+=Math.ceil(e.data.length/64)
  }
  const miniSize=miniCount*64,miniFatSectors=Math.ceil(miniCount/per),miniStreamSectors=Math.ceil(miniSize/sectorSize)
  const regularSectors=records.filter(e=>e.data.length>=4096).reduce((sum,e)=>sum+Math.ceil(e.data.length/sectorSize),0)
  const used=dirSectors+miniFatSectors+miniStreamSectors+regularSectors
  let fatCount=1,difCount=0
  for(;;){
    const nextFat=Math.ceil((used+fatCount+difCount)/per),nextDif=Math.ceil(Math.max(0,nextFat-109)/(per-1))
    if(nextFat===fatCount&&nextDif===difCount)break
    fatCount=nextFat;difCount=nextDif
  }
  const count=used+fatCount+difCount,bytes=new Uint8Array((count+1)*sectorSize),d=new DataView(bytes.buffer)
  const put16=(p,x)=>d.setUint16(p,x,true),put32=(p,x)=>d.setUint32(p,x,true)
  const sector=id=>(id+1)*sectorSize
  const dir=sector(0),miniFatStart=miniFatSectors?dirSectors:END
  const miniRootStart=miniStreamSectors?dirSectors+miniFatSectors:END
  const fatStart=used,difStart=difCount?used+fatCount:END
  bytes.set([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])
  put16(0x18,0x3e);put16(0x1a,major);put16(0x1c,0xfffe);put16(0x1e,major===3?9:12);put16(0x20,6)
  put32(0x28,major===4?dirSectors:0);put32(0x2c,fatCount);put32(0x30,0);put32(0x38,4096)
  put32(0x3c,miniFatStart);put32(0x40,miniFatSectors);put32(0x44,difStart);put32(0x48,difCount)
  const fatIds=Array.from({length:fatCount},(_,i)=>fatStart+i)
  for(let i=0;i<109;i++)put32(0x4c+i*4,fatIds[i]??FREE)
  for(let i=0;i<difCount;i++){
    const off=sector(difStart+i)
    for(let j=0;j<per-1;j++)put32(off+j*4,fatIds[109+i*(per-1)+j]??FREE)
    put32(off+sectorSize-4,i+1===difCount?END:difStart+i+1)
  }
  const fat=new Uint32Array(fatCount*per).fill(FREE),miniFat=new Uint32Array(miniFatSectors*per).fill(FREE)
  const link=(array,start,n)=>{for(let i=0;i<n;i++)array[start+i]=i+1===n?END:start+i+1}
  link(fat,0,dirSectors)
  if(miniFatSectors)link(fat,miniFatStart,miniFatSectors)
  if(miniStreamSectors)link(fat,miniRootStart,miniStreamSectors)
  let next=dirSectors+miniFatSectors+miniStreamSectors
  for(const e of records){
    if(e.data.length===0)continue
    if(e.data.length<4096){
      link(miniFat,e.start,Math.ceil(e.data.length/64))
      bytes.set(e.data,sector(miniRootStart)+e.start*64)
    }else{
      e.start=next
      const sectors=Math.ceil(e.data.length/sectorSize)
      link(fat,next,sectors);bytes.set(e.data,sector(next));next+=sectors
    }
  }
  for(let i=0;i<fatCount;i++)fat[fatStart+i]=FAT
  for(let i=0;i<difCount;i++)fat[difStart+i]=DIF
  for(let i=0;i<fat.length;i++)put32(sector(fatStart+Math.floor(i/per))+(i%per)*4,fat[i])
  for(let i=0;i<miniFat.length;i++)put32(sector(miniFatStart+Math.floor(i/per))+(i%per)*4,miniFat[i])
  const index=records.map((e,i)=>({i:i+1,name:e.name})).sort((a,b)=>a.name.length-b.name.length||(a.name.toUpperCase()<b.name.toUpperCase()?-1:1))
  const byId=new Map()
  function tree(list){if(!list.length)return FREE;const m=Math.floor(list.length/2),id=list[m].i;byId.set(id,{left:tree(list.slice(0,m)),right:tree(list.slice(m+1))});return id}
  const child=tree(index)
  function entry(id,name,type,size,start,left=FREE,right=FREE,child=FREE){
    const off=dir+id*128
    for(let i=0;i<name.length;i++)put16(off+i*2,name.charCodeAt(i))
    put16(off+64,(name.length+1)*2);bytes[off+66]=type;bytes[off+67]=1
    put32(off+68,left);put32(off+72,right);put32(off+76,child);put32(off+116,start);put32(off+120,size)
  }
  entry(0,'Root Entry',5,miniSize,miniRootStart,FREE,FREE,child)
  records.forEach((e,i)=>{const id=i+1,{left,right}=byId.get(id);entry(id,e.name,2,e.data.length,e.start,left,right)})
  return {bytes,sectorSize,sector,dir,record:id=>records[id-1],fat: id=>sector(fatStart+Math.floor(id/per))+(id%per)*4,miniFat:id=>sector(miniFatStart+Math.floor(id/per))+(id%per)*4,entry:id=>dir+id*128}
}
export function cfbFixture(streams,options){return cfbFixtureDetailed(streams,options).bytes}
