// Deterministic 1024 x 1024 synthetic raster, deliberately high entropy.
import {crc32,deflateSync} from 'node:zlib'
import {createHash,createCipheriv} from 'node:crypto'
import {requestImage} from './image-studio.mjs'
import {inspectImage} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'
import assert from 'node:assert/strict'
export function realPng(channels=3,{interlaced=false,parts=true,metadata=true}={}){
 const w=1024,h=w,bits=channels*8,hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=channels===3?2:6;hdr[12]=Number(interlaced)
 const salt=Buffer.from('P74 isolated synthetic pixel fixture; never a user image')
 const random=createCipheriv('aes-256-ctr',createHash('sha256').update(salt).digest(),Buffer.alloc(16))
 const passes=interlaced?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]]
 const scans=Buffer.concat(passes.flatMap(([x,y,dx,dy])=>{
  const rows=Math.ceil((h-y)/dy),cols=Math.ceil((w-x)/dx),stride=1+cols*channels
  const b=random.update(Buffer.alloc(rows*stride))
  for(let r=0;r<rows;r++)b[r*stride]=r%5
  return b
 }))
 const chunk=(type,body)=>{const head=Buffer.alloc(4),trailer=Buffer.alloc(4),raw=Buffer.concat([Buffer.from(type),body]);head.writeUInt32BE(body.length);trailer.writeUInt32BE(crc32(raw));return Buffer.concat([head,raw,trailer])}
 const compressed=deflateSync(scans),streams=[];const step=parts?8192:compressed.length
 for(let i=0;i<compressed.length;i+=step)streams.push(chunk('IDAT',compressed.subarray(i,i+step)))
 const sig=Buffer.from([137,80,78,71,13,10,26,10])
 const chunks=[sig,chunk('IHDR',hdr),...streams,chunk('IEND',Buffer.alloc(0))]
 const clean=Buffer.concat(chunks),png=metadata?Buffer.concat([chunks[0],chunks[1],chunk('tEXt',Buffer.from('Comment\u0000P74 fixture metadata')),...chunks.slice(2)]):clean
 return {png,clean,w,h,channels,interlaced}
}
export async function parserProbe(nativeImage=null){
 const results=[]
 for(const channels of [3,4])for(const interlaced of [false,true]){
  const {png,clean,w,h}=realPng(channels,{interlaced})
  const parsed=inspectImage(png,'image/png');await validatePngStream(parsed)
  assert.deepEqual(parsed.clean,clean)
  const json=JSON.stringify({created:1700000000,data:[{b64_json:png.toString('base64')}]})
  const t=Date.now(),result=await requestImage({model:'gpt-image-2',op:'generate',prompt:'offline proof'},{
   key:'offline-fixture-key',signal:new AbortController().signal,send:async(url,o)=>{assert.equal(url,'https://api.manbo.cloud/v1/images/generations');assert.equal(o.method,'POST');return new Response(json,{headers:{'content-type':'application/json; charset=utf-8','content-length':String(Buffer.byteLength(json))}})}
  });assert.equal(result.width,w);assert.equal(result.height,h);assert.deepEqual(result.bytes,clean)
  if(nativeImage){const image=nativeImage.createFromBuffer(result.bytes);assert.equal(image.isEmpty(),false);assert.deepEqual(image.getSize(),{width:w,height:h})}
  results.push({channels,interlaced,bytes:png.length,jsonBytes:Buffer.byteLength(json),sha256:result.sha256,parserMs:Date.now()-t,decodedByElectron:!!nativeImage})
 }
 return results
}
export async function malformedProbes(){
 const response=(data,status=200,mime='application/json')=>new Response(typeof data==='string'?data:JSON.stringify(data),{status,headers:{'content-type':mime}})
 const image=realPng(3)
 const invalidPng=Buffer.from(image.png);invalidPng[invalidPng.length-1]^=1
 const cases=[
  {label:'missing inline image in HTTP 200',res:()=>response({data:[{url:'https://fixture.invalid/img.png'}]})},
  {label:'invalid base64 in HTTP 200',res:()=>response({data:[{b64_json:'----'}]})},
  {label:'non-PNG in HTTP 200',res:()=>response({data:[{b64_json:'bm90IGEgcG5n'}]})},
  {label:'bad chunk CRC in large HTTP 200',res:()=>response({data:[{b64_json:invalidPng.toString('base64')}]})},
  {label:'invalid response envelope in HTTP 200',res:()=>response('malformed json')},
  {label:'HTML content type',res:()=>response('<html>blocked</html>',200,'text/html')},
  {label:'upstream HTTP 503',res:()=>response({error:{message:'isolated problem'}},503)}
 ]
 const results=[]
 for(const c of cases){let requests=0,message='';try{await requestImage({model:'gpt-image-2',op:'generate',prompt:'offline error proof'},{key:'offline-fixture-key',signal:new AbortController().signal,send:async()=>{requests++;return c.res()}})}catch(e){message=e.message}
  assert.equal(requests,1);assert.ok(message);results.push({label:c.label,message,requests})
 }
 return results
}
if(process.argv[2]==='--probe'){
 const r=await parserProbe();console.log(JSON.stringify(r,null,2))
}
