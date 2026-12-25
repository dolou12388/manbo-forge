// Synthetic pixels only; no file metadata, personal screenshot, or persisted answer.
import {deflateSync} from 'node:zlib'
import {randomInt} from 'node:crypto'
const digits=['111101101101111','010110010010111','111001111100111','111001111001111','101101111001001','111100111001111','111100111101111','111001010010010','111101111101111','111101111001111']
export function syntheticPair(){
  return [false,true].map(symbol=>{
    const w=72,h=42,raw=Buffer.alloc((w*3+1)*h),n=randomInt(10),shift=randomInt(2)?4:40,c=[randomInt(35,160),randomInt(35,160),randomInt(35,160)]
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const dx=Math.floor((x-shift)/5),dy=Math.floor((y-5)/5)
      const ink=symbol ? ((Math.abs(x-shift-9)<3&&y>5&&y<31)||(Math.abs(y-18)<3&&Math.abs(x-shift-9)<12)) : dx>=0&&dx<3&&dy>=0&&dy<5&&digits[n][dy*3+dx]==='1'
      const rgb=ink?[10,12,15]:y>31?c:[250,250,250]
      Buffer.from(rgb).copy(raw,y*(w*3+1)+1+x*3)
    }
    function chunk(name,data){const body=Buffer.concat([Buffer.from(name),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);let crc=0xffffffff;for(const b of body){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}tail.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([head,body,tail])}
    const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=2
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
  })
}
