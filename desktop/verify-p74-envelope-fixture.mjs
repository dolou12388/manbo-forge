// Bounded synthetic PNG close to the observed 3.23 MB HTTP response, no user or downloaded pixels.
import {createHash,createCipheriv} from 'node:crypto'
import {deflateSync,crc32} from 'node:zlib'
const sig=Buffer.from([137,80,78,71,13,10,26,10])
function chunk(tag,data){const b=Buffer.concat([Buffer.from(tag),data]),h=Buffer.alloc(4),t=Buffer.alloc(4);h.writeUInt32BE(data.length);t.writeUInt32BE(crc32(b));return Buffer.concat([h,b,t])}
export function realisticPng(rows=787){
 const w=1024,h=1024,stride=1+w*3,raw=Buffer.alloc(stride*h)
 const random=createCipheriv('aes-256-ctr',createHash('sha256').update('P74 synthetic 3.23 MB response').digest(),Buffer.alloc(16))
 random.update(Buffer.alloc(stride*rows)).copy(raw)
 for(let i=0;i<h;i++)raw[i*stride]=0
 // Last 237 rows constant contrasting colors, a clearly visible synthetic test image.
 for(let y=rows;y<h;y++)for(let x=0;x<w;x++){const o=y*stride+1+x*3;raw[o]=x<512?230:23;raw[o+1]=x<512?54:186;raw[o+2]=x<512?38:95}
 const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=2
 const c=deflateSync(raw),chunks=[]
 for(let i=0;i<c.length;i+=16384)chunks.push(chunk('IDAT',c.subarray(i,i+16384)))
 return Buffer.concat([sig,chunk('IHDR',hdr),...chunks,chunk('IEND',Buffer.alloc(0))])
}
export async function chromiumEncoded(win,mime){
 const result=await win.webContents.executeJavaScript(`(async()=>{const c=document.createElement('canvas');c.width=1024;c.height=1024;const ctx=c.getContext('2d');ctx.fillStyle='#102035';ctx.fillRect(0,0,1024,1024);for(let y=0;y<1024;y+=64)for(let x=0;x<1024;x+=64){ctx.fillStyle='rgba('+[(x*13+y*7)%255,(y*11+x*3)%255,(x*5+y*17)%255,1].join(',')+')';ctx.fillRect(x,y,50,50)}return c.toDataURL(${JSON.stringify(mime)},0.91)})()`)
 const p='data:'+mime+';base64,'
 if(!result.startsWith(p))throw Error('Chromium could not generate '+mime+' synthetic image')
 const bytes=Buffer.from(result.slice(p.length),'base64')
 if(!bytes.length)throw Error('blank codec fixture')
 return bytes
}
