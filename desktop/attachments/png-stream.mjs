import {createInflate} from 'node:zlib'
import {Readable} from 'node:stream'
import {MiB} from './image-format.mjs'
// A tolerant display codec can return a partially decoded PNG. Validate the
// complete bounded raster/filter stream before handing it to Chromium. Zlib
// runs on the worker pool; output is counted in chunks, never stored in full.
export async function validatePngStream({clean:b,width:w,height:h}){
  const channels=({0:1,2:3,3:1,4:2,6:4})[b[25]],bits=channels*b[24]
  const passes=b[28]?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]]
  const rows=passes.flatMap(([x,y,dx,dy])=>{
    const c=Math.ceil((w-x)/dx),n=Math.ceil((h-y)/dy)
    return c>0&&n>0?[{left:n,length:1+Math.ceil(c*bits/8)}]:[]
  })
  const expected=rows.reduce((a,r)=>a+r.left*r.length,0)
  if(!expected||expected>66*MiB)throw Error('PNG 解码内存超限')
  const compressed=[]
  for(let o=8;o<b.length;){const n=b.readUInt32BE(o);if(b.toString('ascii',o+4,o+8)==='IDAT')compressed.push(b.subarray(o+8,o+8+n));o+=12+n}
  let total=0,index=0,used=0
  const z=createInflate({chunkSize:32768}),input=Readable.from(compressed)
  const timer=setTimeout(()=>z.destroy(Error('timeout')),10000)
  try{
    input.pipe(z)
    for await(const block of z){
      if((total+=block.length)>expected)throw Error()
      for(let pos=0;pos<block.length;){
        const row=rows[index];if(!row||!used&&block[pos]>4)throw Error()
        const take=Math.min(block.length-pos,row.length-used)
        pos+=take;used+=take
        if(used===row.length){used=0;if(!--row.left)index++}
      }
    }
    if(total!==expected||index!==rows.length||used||z.bytesWritten!==compressed.reduce((n,c)=>n+c.length,0))throw Error()
  }catch{throw Error('PNG 像素数据不完整或损坏')}
  finally{clearTimeout(timer);input.destroy();z.destroy()}
}
