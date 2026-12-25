import http from 'node:http'
import net from 'node:net'
import dns from 'node:dns'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {manboFamily} from './public-homepage-policy.mjs'

const MAX_CLIENTS=64, MAX_UPSTREAM=24, MAX_DNS_RECORDS=32, MAX_HEADERS=16384
const MAX_BODY=16*1024*1024, MAX_RESPONSE=64*1024*1024, MAX_TUNNEL=128*1024*1024
const DNS_DEADLINE=5000, TCP_DEADLINE=8000, HTTP_DEADLINE=60000, IDLE=45000, TUNNEL_DEADLINE=300000
const realm='ManboBrowser'
const codeText={400:'Bad Request',403:'Forbidden',407:'Proxy Authentication Required',413:'Payload Too Large',429:'Too Many Requests',502:'Bad Gateway',503:'Service Unavailable',504:'Gateway Timeout'}
function problem(code){const e=new Error(codeText[code]||'Proxy request denied');e.statusCode=code;return e}
function v4num(address){return address.split('.').reduce((n,x)=>n*256+Number(x),0)}
const deniedV4=[
 ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
 ['192.31.196.0',24],['192.52.193.0',24],['192.88.99.0',24],['192.168.0.0',16],['192.175.48.0',24],['198.18.0.0',15],
 ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]
].map(([address,bits])=>[Math.floor(v4num(address)/2**(32-bits)),2**(32-bits)])
function v6num(address){
 const canonical=new URL('http://['+address+']').hostname.slice(1,-1)
 const [left,right]=canonical.split('::')
 let a=left?left.split(':'):[],b=right?right.split(':'):[]
 if(right!==undefined)a=[...a,...Array(8-a.length-b.length).fill('0'),...b]
 if(a.length!==8||a.some(x=>! /^[0-9a-f]{1,4}$/.test(x)))throw problem(403)
 return a.reduce((n,x)=>(n<<16n)+BigInt(parseInt(x,16)),0n)
}
const deniedV6=[['2001::',23],['2001:db8::',32],['2002::',16],['2620:4f:8000::',48],['3fff::',20]]
 .map(([address,bits])=>[v6num(address)>>BigInt(128-bits),BigInt(128-bits)])
// Strictly routable unicast, not multicast, documentation, VPN/shared, link-local, transition/NAT64 or private scopes.
export function isPublicBrowserIP(address){
 if(typeof address!=='string'||address.includes('%'))return false
 if(net.isIPv4(address)){const n=v4num(address);return !deniedV4.some(([base,div])=>Math.floor(n/div)===base)}
 if(!net.isIPv6(address))return false
 try{const n=v6num(address);return n>>125n===1n&&!deniedV6.some(([prefix,shift])=>n>>shift===prefix)}catch{return false}
}
const badSuffix=['localhost','local','localdomain','internal','home.arpa','lan','onion','test','example','invalid']
function parseAuthority(raw,portRequired,expectedPort){
 if(typeof raw!=='string'||raw.length<1||raw.length>270||/[^\x21-\x7e]|[%\\@/#?]/.test(raw))throw problem(400)
 const m=raw.match(/^(\[[0-9A-Fa-f:.]+\]|[a-zA-Z0-9.-]+)(?::([0-9]+))?$/)
 if(!m)throw problem(400)
 const [,domain,portText]=m,rawHost=domain.toLowerCase()
 if(portRequired&&!portText||portText&&portText!==String(expectedPort))throw problem(403)
 let host=rawHost
 if(host.startsWith('[')){
  host=host.slice(1,-1)
  if(!net.isIPv6(host)||new URL('http://['+host+']').hostname!=='['+host+']')throw problem(400)
 }else{
  const canonical=(()=>{try{return new URL('http://'+host).hostname}catch{throw problem(400)}})()
  if(canonical!==host)throw problem(400)
  if(!net.isIPv4(host)){
   if(host.length>253||!host.includes('.')||host.endsWith('.')||!host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)))throw problem(403)
   if(badSuffix.some(x=>host===x||host.endsWith('.'+x)))throw problem(403)
  }
 }
 if(manboFamily(host)&&(!['manbo.cloud','www.manbo.cloud'].includes(host)||expectedPort!==443))throw problem(403)
 if(net.isIP(host)&&!isPublicBrowserIP(host))throw problem(403)
 return {host,authority:rawHost,port:expectedPort}
}
function getOne(req,name){
 const list=[]
 for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()===name)list.push(req.rawHeaders[i+1])
 if(list.length!==1)throw problem(400)
 return list[0]
}
export function parseBrowserProxyTarget(req,tunnel=false){
 const raw=req.url
 if(tunnel){
  const result=parseAuthority(raw,true,443),provided=parseAuthority(getOne(req,'host'),false,443)
  if(provided.host!==result.host)throw problem(400)
  return result
 }
 if(typeof raw!=='string'||raw.length>8192||/[\x00-\x20\x7f\\]/.test(raw)||raw.includes('#'))throw problem(400)
 const match=raw.match(/^http:\/\/([^/?]+)([/?].*)?$/)
 if(!match)throw problem(400)
 const result=parseAuthority(match[1],false,80),provided=parseAuthority(getOne(req,'host'),false,80)
 if(provided.host!==result.host)throw problem(400)
 const url=new URL(raw)
 if(url.protocol!=='http:'||url.username||url.password||url.port||url.hash||url.hostname!==(result.host.includes(':')?'['+result.host+']':result.host))throw problem(400)
 return {...result,path:url.pathname+url.search}
}
async function boundedResolve(host,resolveHost,stop){
 if(net.isIP(host))return {address:host,family:net.isIP(host)}
 let timer,abort
 try{
  const records=await Promise.race([
   Promise.resolve().then(()=>resolveHost(host)),
   new Promise((_,reject)=>timer=setTimeout(()=>reject(problem(504)),DNS_DEADLINE)),
   new Promise((_,reject)=>{abort=()=>reject(problem(503));if(stop.aborted)abort();else stop.addEventListener('abort',abort,{once:true})})
  ])
  if(stop.aborted)throw problem(503)
  if(!Array.isArray(records)||records.length===0||records.length>MAX_DNS_RECORDS)throw problem(403)
  const validated=records.map(x=>{
   if(!x||net.isIP(x.address)!==x.family||!isPublicBrowserIP(x.address))throw problem(403)
   return {address:x.address,family:x.family}
  })
  return validated.find(x=>x.family===4)||validated[0]
 }finally{clearTimeout(timer);if(abort)stop.removeEventListener('abort',abort)}
}
const hopHeaders=new Set(['connection','proxy-connection','keep-alive','te','trailer','transfer-encoding','upgrade','proxy-authorization','proxy-authenticate','proxy-authentication-info'])
function stripHop(headers,{request=false}={}){
 const extra=new Set(String(headers.connection||'').toLowerCase().split(',').map(t=>t.trim()))
 const out=Object.create(null)
 for(const [key,value] of Object.entries(headers)){
  const k=key.toLowerCase()
  if(!hopHeaders.has(k)&&!extra.has(k)&&!(request&&['host','expect'].includes(k))&&value!==undefined)out[k]=value
 }
 return out
}
function respondHTTP(res,code){
 if(res.destroyed)return
 if(res.headersSent){res.destroy();return}
 const headers={'Connection':'close','Cache-Control':'no-store','Content-Length':'0'}
 if(code===407)headers['Proxy-Authenticate']='Basic realm="'+realm+'"'
 res.writeHead(code,codeText[code]||'Bad Gateway',headers);res.end()
}
function respondSocket(socket,code){
 if(socket.destroyed)return
 socket.end('HTTP/1.1 '+code+' '+(codeText[code]||'Bad Gateway')+'\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n'+(code===407?'Proxy-Authenticate: Basic realm="'+realm+'"\r\n':'')+'\r\n')
}
function statusOf(e){return Number.isInteger(e?.statusCode)&&codeText[e.statusCode]?e.statusCode:502}
const lookupPublic=host=>dns.promises.lookup(host+'.',{all:true,verbatim:true})
// Factories are trusted, main-process-only dependency seams for isolated tests. No user/worker/session preference
// may provide them. Every path validates all DNS results before calling either transport, even with injected seams.
export async function createBrowserProxy({
 resolveHost=lookupPublic,
 connectSocket=options=>net.createConnection(options),
 requestHttp=(options,callback)=>http.request(options,callback)
}={}){
 const user=randomBytes(18).toString('hex'),password=randomBytes(32).toString('hex')
 const auth=Buffer.from('Basic '+Buffer.from(user+':'+password).toString('base64'))
 const clients=new Set(),outgoing=new Set(),active=new Set()
 let closed=false,port=0,start=Date.now(),calls=0,closePromise
 function authorized(req){
  try{const raw=Buffer.from(getOne(req,'proxy-authorization'));return raw.length===auth.length&&timingSafeEqual(raw,auth)}catch{return false}
 }
 function admit(req){
  if(closed)throw problem(503)
  if(!authorized(req))throw problem(407)
  if(req.rawHeaders.length>256)throw problem(400)
  const now=Date.now()
  if(now-start>=60000){start=now;calls=0}
  if(++calls>1200||active.size>=MAX_UPSTREAM)throw problem(429)
 }
 function register(){
  const op=new AbortController()
  active.add(op)
  return {signal:op.signal,finish(){op.abort();active.delete(op)}}
 }
 function track(socket){
  if(!socket)return
  if(closed){socket.destroy();return}
  outgoing.add(socket);socket.once('close',()=>outgoing.delete(socket))
 }
 const server=http.createServer({maxHeaderSize:MAX_HEADERS,headersTimeout:10000,requestTimeout:HTTP_DEADLINE,keepAliveTimeout:3000})
 server.maxConnections=MAX_CLIENTS;server.maxHeadersCount=0;server.maxRequestsPerSocket=80;server.timeout=IDLE
 server.on('connection',socket=>{
  if(closed||socket.remoteAddress!=='127.0.0.1'||clients.size>=MAX_CLIENTS){socket.destroy();return}
  clients.add(socket);socket.once('close',()=>clients.delete(socket));socket.on('error',()=>{});socket.setTimeout(IDLE,()=>socket.destroy())
 })
 server.on('clientError',(_,socket)=>respondSocket(socket,400))
 server.on('dropRequest',(_,socket)=>respondSocket(socket,429))
 server.on('checkContinue',(req,res)=>respondHTTP(res,400))
 server.on('checkExpectation',(req,res)=>respondHTTP(res,400))
 // No plain-text WebSocket Upgrade route. WSS uses a TLS tunnel and is handled by Chromium over CONNECT.
 server.on('upgrade',(req,socket)=>respondSocket(socket,authorized(req)?403:407))
 server.on('request',async(req,res)=>{
  let op,up,timer,connectTimer,remote,requestBytes=0,responseBytes=0,done=false
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(connectTimer);if(up&&!up.destroyed)up.destroy();if(remote&&!remote.destroyed)remote.destroy();op?.finish()}
  const fail=code=>{respondHTTP(res,code);finish();if(!req.complete)req.resume()}
  res.once('close',finish);res.once('finish',finish);req.once('aborted',finish)
  try{
   admit(req)
   if(!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method))throw problem(403)
   const target=parseBrowserProxyTarget(req)
   if(req.headers['content-length']!==undefined&&(!/^[0-9]+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>MAX_BODY))throw problem(413)
   op=register()
   timer=setTimeout(()=>fail(504),HTTP_DEADLINE)
   req.pause()
   const ip=await boundedResolve(target.host,resolveHost,op.signal)
   if(done||closed||op.signal.aborted)return finish()
   const headers=stripHop(req.headers,{request:true});headers.host=target.authority;headers.connection='close'
   // Never pass original host to the dialer. agent:false disallows pooled/reused or ambient proxy agent sockets.
   up=requestHttp({hostname:ip.address,port:80,family:ip.family,path:target.path,method:req.method,headers,agent:false,maxHeaderSize:MAX_HEADERS},response=>{
    remote=response
    if(done||closed){response.destroy();return}
    const status=response.statusCode
    if(!Number.isInteger(status)||status===101||status===407||status<200||status>599){fail(502);return}
    const bytes=response.headers['content-length']
    if(bytes!==undefined&&(!/^[0-9]+$/.test(bytes)||Number(bytes)>MAX_RESPONSE)){fail(413);return}
    const h=stripHop(response.headers);h.connection='close'
    try{res.writeHead(status,h)}catch{fail(502);return}
    response.on('data',chunk=>{
     responseBytes+=chunk.length
     if(responseBytes>MAX_RESPONSE){res.destroy();finish();return}
     if(!res.write(chunk)){response.pause();res.once('drain',()=>{if(!done)response.resume()})}
    })
    response.once('end',()=>{if(!done)res.end()})
    response.once('aborted',()=>{res.destroy();finish()});response.once('error',()=>{res.destroy();finish()})
   })
   up.on('socket',socket=>{
    track(socket)
    if(socket.connecting){connectTimer=setTimeout(()=>fail(504),TCP_DEADLINE);socket.once('connect',()=>clearTimeout(connectTimer))}
   })
   up.setTimeout(IDLE,()=>fail(504))
   up.on('error',()=>{if(!done)fail(502)})
   req.on('data',chunk=>{
    requestBytes+=chunk.length
    if(requestBytes>MAX_BODY){fail(413);return}
    if(!done&&!up.write(chunk)){req.pause();up.once('drain',()=>{if(!done)req.resume()})}
   })
   req.once('end',()=>{if(!done)up.end()});req.resume()
  }catch(e){fail(statusOf(e))}
 })
 server.on('connect',async(req,client,head)=>{
  let op,up,timer,handshakeTimer,connected=false,done=false,total=0,hello=null
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(handshakeTimer);if(up&&!up.destroyed)up.destroy();if(!client.destroyed)client.destroy();op?.finish()}
  const fail=code=>{if(connected)return finish();respondSocket(client,code);if(up&&!up.destroyed)up.destroy();clearTimeout(timer);op?.finish();done=true}
  client.once('close',finish);client.once('error',finish);client.pause()
  try{
   admit(req)
   const target=parseBrowserProxyTarget(req,true)
   if(req.headers['transfer-encoding']||req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')throw problem(400)
   if(head.length>MAX_HEADERS)throw problem(413)
   op=register()
   timer=setTimeout(()=>fail(504),TCP_DEADLINE+DNS_DEADLINE)
   const ip=await boundedResolve(target.host,resolveHost,op.signal)
   if(done||closed||op.signal.aborted)return finish()
   up=connectSocket({host:ip.address,port:443,family:ip.family});track(up)
   up.on('error',()=>fail(502));up.once('close',finish);up.setTimeout(IDLE,finish)
   up.once('connect',()=>{
    if(done||closed||op.signal.aborted)return finish()
    connected=true;clearTimeout(timer);timer=setTimeout(finish,TUNNEL_DEADLINE)
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    handshakeTimer=setTimeout(finish,TCP_DEADLINE)
    let validTLS=false
    const relay=(source,destination,chunk)=>{
     total+=chunk.length
     if(total>MAX_TUNNEL)return finish()
     if(!destination.write(chunk)){source.pause();destination.once('drain',()=>{if(!done)source.resume()})}
    }
    const clientData=chunk=>{
     if(done)return
     if(validTLS){relay(client,up,chunk);return}
     // CONNECT is restricted to a TLS ClientHello, not an arbitrary plaintext tunnel.
     hello=hello?Buffer.concat([hello,chunk]):chunk
     if(hello.length<6)return
     const n=hello.readUInt16BE(3)
     if(hello[0]!==0x16||hello[1]!==3||hello[2]<1||hello[2]>3||n<4||n>18432||hello[5]!==1){finish();return}
     validTLS=true;clearTimeout(handshakeTimer)
     relay(client,up,hello);hello=null
    }
    client.on('data',clientData);up.on('data',chunk=>{if(!validTLS)return finish();relay(up,client,chunk)})
    client.once('end',()=>up.end());up.once('end',()=>client.end())
    if(head.length)clientData(head)
    if(!done)client.resume()
   })
  }catch(e){fail(statusOf(e))}
 })
 await new Promise((resolve,reject)=>{
  server.once('error',reject)
  server.listen({host:'127.0.0.1',port:0,exclusive:true},()=>{server.removeListener('error',reject);server.on('error',()=>close());resolve()})
 })
 port=server.address().port
 function matches(info){
  return !closed&&info?.isProxy===true&&info.scheme==='basic'&&info.host==='127.0.0.1'&&Number(info.port)===port&&info.realm===realm
 }
 function authenticate(info,callback){if(!matches(info)||typeof callback!=='function')return false;callback(user,password);return true}
 function close(){
  if(closePromise)return closePromise
  closed=true
  for(const op of active)op.abort()
  for(const c of clients)c.destroy()
  for(const s of outgoing)s.destroy()
  closePromise=new Promise(resolve=>server.close(()=>resolve()))
  return closePromise
 }
 const sessionConfig=Object.freeze({mode:'fixed_servers',proxyRules:'http://127.0.0.1:'+port,proxyBypassRules:'<-loopback>'})
 return Object.freeze({port,sessionConfig,proxyRules:sessionConfig.proxyRules,matches,authenticate,close})
}
