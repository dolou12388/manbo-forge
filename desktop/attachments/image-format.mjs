// Structural admission BEFORE codecs, allocation of decoded pixel buffers or the SDK.
// Keep only pixel-bearing data. Labels, profiles, thumbnails and arbitrary metadata
// are not forwarded to a decoder or persisted. Exif orientation is read separately.
import {crc32} from 'node:zlib'
export const MiB=1024*1024
export const limits=Object.freeze({count:8,raw:20*MiB,turnRaw:32*MiB,pixels:16_000_000,side:16384,edge:2048,thumb:192,encoded:2*MiB,wire:4*MiB,thumbBytes:192*1024})
const denied=()=>{throw Error('图片格式损坏、内容与类型不符，或使用了不支持的编码')}
const animated=()=>{throw Error('仅支持静态图片，请先导出单帧')}
export function checkDimensions(w,h){
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>limits.side||h>limits.side||w*h>limits.pixels)throw Error('图片尺寸过大或无效（最多 1600 万像素）')
}
function exif(b){
  if(b.subarray(0,6).equals(Buffer.from('Exif\0\0')))b=b.subarray(6)
  if(b.length<8)denied()
  const e=b.toString('ascii',0,2)
  if(e!=='II'&&e!=='MM')denied()
  const u16=o=>e==='II'?b.readUInt16LE(o):b.readUInt16BE(o)
  const u32=o=>e==='II'?b.readUInt32LE(o):b.readUInt32BE(o)
  if(u16(2)!==42)denied()
  const pos=u32(4);if(pos<8||pos+2>b.length)denied()
  const count=u16(pos);if(count>4096||pos+2+12*count+4>b.length)denied()
  let result=1,found=false
  for(let i=0;i<count;i++){
    const j=pos+2+i*12
    if(u16(j)!==0x112)continue
    if(found||u16(j+2)!==3||u32(j+4)!==1)denied()
    result=u16(j+8);if(result<1||result>8)denied();found=true
  }
  return result
}
const sig=Buffer.from([137,80,78,71,13,10,26,10])
function png(b){
  if(!b.subarray(0,8).equals(sig))denied()
  const chunks=[sig];let w,h,colour,orient=1,seenExif=false,idat=false,end=false,endedIdat=false,palette=false,trns=false,count=0,compressed=0
  for(let off=8;off<b.length;){
    if(off+12>b.length||++count>8192)denied()
    const n=b.readUInt32BE(off),name=b.toString('latin1',off+4,off+8),start=off+8,stop=start+n,next=stop+4
    if(next>b.length||!/^[a-zA-Z]{4}$/.test(name)||crc32(b.subarray(off+4,stop))!==b.readUInt32BE(stop))denied()
    if(name==='acTL'||name==='fcTL'||name==='fdAT')animated()
    if(!w&&name!=='IHDR')denied()
    if(idat&&name!=='IDAT')endedIdat=true
    if(name==='IHDR'){
      if(w||n!==13)denied()
      w=b.readUInt32BE(start);h=b.readUInt32BE(start+4);checkDimensions(w,h)
      const depth=b[start+8];colour=b[start+9]
      if(!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[colour]?.includes(depth)||b[start+10]||b[start+11]||b[start+12]>1)denied()
      // Bound the codec's worst-case pre-unfilter inflation, including 16-bit RGBA.
      if(w*h*({0:1,2:3,3:1,4:2,6:4})[colour]*Math.max(1,depth/8)>64*MiB)throw Error('图片解码内存超限')
    }else if(name==='PLTE'){
      if(idat||palette||n<3||n>768||n%3||[0,4].includes(colour))denied();palette=true
    }else if(name==='tRNS'){
      if(idat||trns||([4,6].includes(colour))||(colour===0&&n!==2)||(colour===2&&n!==6)||(colour===3&&(!palette||!n||n>256)))denied();trns=true
    }else if(name==='IDAT'){if(endedIdat||colour===3&&!palette)denied();idat=true;compressed+=n}
    else if(name==='IEND'){if(n||!idat||!compressed||next!==b.length)denied();end=true}
    else if(name==='eXIf'){if(seenExif)denied();orient=exif(b.subarray(start,stop));seenExif=true}
    else if(name[0]===name[0].toUpperCase())denied()
    if(['IHDR','PLTE','tRNS','IDAT','IEND'].includes(name))chunks.push(b.subarray(off,next))
    off=next
  }
  if(!end)denied()
  return {width:w,height:h,orientation:orient,clean:Buffer.concat(chunks)}
}
function jpeg(b){
  if(b[0]!==255||b[1]!==216)denied()
  let o=2,w,h,orient=1,seenExif=false,scanned=false,count=0
  const parts=[b.subarray(0,2)]
  while(o<b.length){
    if(++count>8192||b[o++]!==255)denied()
    while(o<b.length&&b[o]===255)o++
    const marker=b[o++],start=o-2
    if(marker===217){if(!scanned||!w||o!==b.length)denied();parts.push(b.subarray(start,o));return {width:w,height:h,orientation:orient,clean:Buffer.concat(parts)}}
    if(o+2>b.length||marker===0||marker===216||marker===1||marker>=208&&marker<=215)denied()
    const n=b.readUInt16BE(o),p=o+2,end=o+n
    if(n<2||end>b.length)denied()
    if([192,193,194].includes(marker)){
      if(w||n<11||b[p]!==8)denied()
      h=b.readUInt16BE(p+1);w=b.readUInt16BE(p+3);checkDimensions(w,h)
      if(![1,3,4].includes(b[p+5])||n!==8+3*b[p+5])denied()
    }else if(marker===225&&b.subarray(p,p+6).equals(Buffer.from('Exif\0\0'))){
      if(seenExif)denied();orient=exif(b.subarray(p,end));seenExif=true
    }else if(marker===226&&b.subarray(p,p+4).equals(Buffer.from('MPF\0')))animated()
    else if(!(marker>=224&&marker<=239)&&![196,219,218,221,254].includes(marker))denied()
    if(!(marker>=224&&marker<=239)&&marker!==254)parts.push(b.subarray(start,end))
    o=end
    if(marker===218){
      if(!w||n<8)denied();scanned=true
      const beg=o
      while(o<b.length){
        if(b[o]!==255){o++;continue}
        let k=o+1;while(k<b.length&&b[k]===255)k++
        if(b[k]===0||(b[k]>=208&&b[k]<=215)){o=k+1;continue}
        break
      }
      if(o===beg)denied();parts.push(b.subarray(beg,o))
    }
  }
  denied()
}
function webp(b){
  if(b.length<20||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)denied()
  let w,h,cw,ch,orient=1,seenExif=false,alpha=false,count=0
  const keep=[]
  for(let o=12;o<b.length;){
    if(o+8>b.length||++count>64)denied()
    const k=b.toString('ascii',o,o+4),n=b.readUInt32LE(o+4),p=o+8,e=p+n,next=e+(n%2)
    if(next>b.length||(n%2&&b[e]!==0))denied()
    if(k==='ANIM'||k==='ANMF')animated()
    if(k==='VP8X'){
      if(cw||w||o!==12||n!==10)denied();if(b[p]&2)animated()
      if(b[p]&0xc1||b[p+1]||b[p+2]||b[p+3])denied()
      cw=1+b.readUIntLE(p+4,3);ch=1+b.readUIntLE(p+7,3);checkDimensions(cw,ch)
      const x=Buffer.from(b.subarray(o,next));x[8]&=0x10;keep.push(x)
    }else if(k==='VP8 '){
      if(w||n<10||b[p]&1||!b.subarray(p+3,p+6).equals(Buffer.from([0x9d,1,0x2a])))denied()
      w=b.readUInt16LE(p+6)&0x3fff;h=b.readUInt16LE(p+8)&0x3fff;checkDimensions(w,h);keep.push(b.subarray(o,next))
    }else if(k==='VP8L'){
      if(w||alpha||n<5||b[p]!==0x2f||b[p+4]>>5)denied()
      const v=b.readUInt32LE(p+1);w=1+(v&0x3fff);h=1+((v>>>14)&0x3fff);checkDimensions(w,h);keep.push(b.subarray(o,next))
    }else if(k==='ALPH'){if(w||alpha||!cw||!n)denied();alpha=true;keep.push(b.subarray(o,next))}
    else if(k==='EXIF'){if(seenExif)denied();orient=exif(b.subarray(p,e));seenExif=true}
    else if(!['ICCP','XMP '].includes(k))denied()
    o=next
  }
  if(!w||cw&&(cw!==w||ch!==h))denied()
  const header=Buffer.from(b.subarray(0,12));header.writeUInt32LE(4+keep.reduce((a,x)=>a+x.length,0),4)
  return {width:w,height:h,orientation:orient,clean:Buffer.concat([header,...keep])}
}
export function inspectImage(raw,mime){
  if(!(raw instanceof Uint8Array)||raw.byteLength===0||raw.byteLength>limits.raw)throw Error('每张图片须为 1 字节至 20 MiB')
  const read={'image/png':png,'image/jpeg':jpeg,'image/webp':webp}
  if(!Object.hasOwn(read,mime))throw Error('仅支持静态 PNG、JPEG、WebP 图片')
  // Cross the ownership boundary once. Shared memory may change during validation.
  if(typeof SharedArrayBuffer!=='undefined'&&raw.buffer instanceof SharedArrayBuffer)throw Error('不支持共享图片缓冲区')
  const bytes=Buffer.from(raw)
  // Diagnostics only. A signature must never override the declared type, bypass
  // structural checks, or cause the bytes to be tried with a different decoder.
  const actual=bytes.subarray(0,8).equals(sig)?'image/png'
    :bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg'
    :bytes.subarray(0,4).equals(Buffer.from('RIFF'))&&bytes.subarray(8,12).equals(Buffer.from('WEBP'))?'image/webp':null
  if(actual&&actual!==mime){
    const labels={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WebP'}
    throw Error('图片标为 '+labels[mime]+'，文件头为 '+labels[actual]+'。请按实际格式重新导出并添加。')
  }
  return read[mime](bytes)
}
