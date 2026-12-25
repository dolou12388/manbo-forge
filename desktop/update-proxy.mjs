import http from 'node:http'
import {randomBytes} from 'node:crypto'
import {Readable,Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {gunzipSync} from 'node:zlib'
import {bufferHash} from './release-manifest.mjs'
import {isUpdateFixture,validReleasePolicy} from './release-policy.mjs'

const permitted=(u,p)=>{
  const base=new URL(p.feed)
  if(u.username||u.password||u.hash)return false
  if(isUpdateFixture(p))return u.origin===base.origin
  return u.protocol==='https:'&&[base.hostname,...p.redirectHosts].includes(u.hostname)&&(!u.port||u.port==='443')
}
export async function releaseFetch(policy,name,{signal,range,send=fetch,method='GET'}={}){
  if(!validReleasePolicy(policy)||typeof name!=='string'||!(/^[A-Za-z0-9.-]{1,160}$/.test(name))||name==='.'||name==='..')throw Error('更新路径无效')
  if(!isUpdateFixture(policy)&&process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('更新禁止禁用 HTTPS TLS 证书校验')
  let u=new URL(name,policy.feed)
  const timeout=AbortSignal.timeout(range?60000:180000),s=signal?AbortSignal.any([timeout,signal]):timeout
  for(let i=0;i<5;i++){
    s.throwIfAborted()
    if(!permitted(u,policy))throw Error('更新地址重定向未获信任')
    const response=await send(u.href,{signal:s,redirect:'manual',credentials:'omit',method,headers:{'Accept-Encoding':'identity','User-Agent':'Manbo-Agent-Updater',...(range?{Range:range}:{})}})
    if([301,302,303,307,308].includes(response.status)){
      const loc=response.headers.get('location');await response.body?.cancel().catch(()=>{})
      if(!loc||loc.length>2048)throw Error('更新重定向无效')
      u=new URL(loc,u);continue
    }
    return response
  }
  throw Error('更新重定向次数超限')
}
export async function readBounded(response,cap,exact){
  if(!response.ok||!response.body||!Number.isSafeInteger(cap)||cap<1)throw Error('更新资料无法读取')
  const header=response.headers.get('content-length')
  if(header&&(!/^\d+$/.test(header)||Number(header)>cap||exact!==undefined&&Number(header)!==exact)){
    await response.body.cancel().catch(()=>{});throw Error('更新资料大小异常')
  }
  const reader=response.body.getReader(),chunks=[];let size=0
  try{
    for(;;){const {value,done}=await reader.read();if(done)break
      size+=value.byteLength;if(size>cap){await reader.cancel().catch(()=>{});throw Error('更新资料超出上限')}
      chunks.push(Buffer.from(value))
    }
    if(exact!==undefined&&size!==exact)throw Error('更新资料长度不匹配')
    return Buffer.concat(chunks)
  }finally{reader.releaseLock()}
}
const sendBytes=(res,raw,head=false)=>{res.writeHead(200,{'Content-Length':raw.length,'Content-Type':'application/octet-stream','Cache-Control':'no-store'});res.end(head?undefined:raw)}
export async function createUpdateProxy(policy,raw,manifest,{send=fetch}={}){
  const ac=new AbortController(),token=randomBytes(24).toString('hex'),prefix='/'+token+'/',cached=new Map()
  const sockets=new Set(),metrics={fullBytes:0,rangeBytes:0,rangeRequests:0,fullRequests:0,blockmapRequests:0}
  const server=http.createServer((req,res)=>{void (async()=>{
    if(!['GET','HEAD'].includes(req.method)||!req.url?.startsWith(prefix))return res.writeHead(404).end()
    const rel=req.url.slice(prefix.length).split('?')[0],head=req.method==='HEAD'
    if(rel==='latest.yml')return sendBytes(res,raw,head)
    const map=Object.hasOwn(manifest.blockMaps,rel)?manifest.blockMaps[rel]:null
    if(map){
      if(!cached.has(rel)){
        const data=await readBounded(await releaseFetch(policy,rel,{signal:ac.signal,send}),map.size,map.size)
        if(bufferHash(data)!==map.sha512)throw Error('差分文件校验失败')
        const parsed=JSON.parse(gunzipSync(data,{maxOutputLength:64*1024*1024}).toString('utf8'))
        if(!Array.isArray(parsed?.files)||parsed.files.length>20000)throw Error('差分文件结构异常')
        cached.set(rel,data)
      }
      metrics.blockmapRequests++;return sendBytes(res,cached.get(rel),head)
    }
    if(rel!==manifest.file.name)return res.writeHead(404).end()
    let range=req.headers.range,span=manifest.file.size,expectedStatus=200,expectedContentRange=''
    if(range!==undefined){
      if(typeof range!=='string')return res.writeHead(416).end()
      const match=/^bytes=(\d+)-(\d+)$/.exec(range)
      const start=match?Number(match[1]):-1,end=match?Number(match[2]):-1
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=manifest.file.size)return res.writeHead(416).end()
      span=end-start+1;expectedStatus=206;expectedContentRange='bytes '+start+'-'+end+'/'+manifest.file.size
    }
    if(head)return res.writeHead(expectedStatus,{'Content-Length':span,'Accept-Ranges':'bytes',...(range?{'Content-Range':expectedContentRange}:{})}).end()
    const remote=await releaseFetch(policy,rel,{signal:ac.signal,range,send})
    if(remote.status!==expectedStatus||!remote.body||
      (range&&remote.headers.get('content-range')!==expectedContentRange)||
      (remote.headers.get('content-length')!==null&&remote.headers.get('content-length')!==String(span))||
      ![null,'identity'].includes(remote.headers.get('content-encoding'))){
      await remote.body?.cancel().catch(()=>{});throw Error('更新服务器不支持预期文件范围或长度')
    }
    if(range)metrics.rangeRequests++;else metrics.fullRequests++
    res.writeHead(expectedStatus,{'Content-Type':'application/octet-stream','Content-Length':span,'Accept-Ranges':'bytes',...(range?{'Content-Range':expectedContentRange}:{})})
    let n=0
    await pipeline(Readable.fromWeb(remote.body),new Transform({transform(chunk,_encoding,cb){
      n+=chunk.length;if(n>span)return cb(Error('更新下载超出签名长度'))
      if(range)metrics.rangeBytes+=chunk.length;else metrics.fullBytes+=chunk.length
      cb(null,chunk)
    },flush(cb){cb(n===span?null:Error('更新下载中断'))}}),res)
  })().catch(()=>{if(!res.headersSent)res.writeHead(502).end();else res.destroy()})})
  server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s))})
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const close=()=>{ac.abort();for(const s of sockets)s.destroy();server.close()}
  return {url:'http://127.0.0.1:'+server.address().port+prefix,metrics,close}
}
