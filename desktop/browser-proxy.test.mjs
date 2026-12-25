import {test,expect} from 'bun:test'
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'
import {createBrowserProxy,isPublicBrowserIP,parseBrowserProxyTarget} from './browser-proxy.mjs'
const publicIP='93.184.216.34'
const fakeHost='fixture-public.example.net'
function rawReq(url,headers=['Host',fakeHost]){return {url,rawHeaders:headers}}
const listen=server=>new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',()=>ok(server.address().port))})
const closeServer=server=>new Promise(ok=>server.close(ok))
function credential(proxy){
 let captured=null
 expect(proxy.authenticate({isProxy:true,scheme:'basic',host:'127.0.0.1',port:proxy.port,realm:'ManboBrowser'},(u,p)=>captured='Basic '+Buffer.from(u+':'+p).toString('base64'))).toBe(true)
 return captured
}
function ask(proxy,{url='http://'+fakeHost+'/',auth=credential(proxy),method='GET',headers={},body}={}){
 return new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:proxy.port,path:url,method,agent:false,headers:{host:fakeHost,...(auth?{'proxy-authorization':auth}:{}),...headers}},res=>{
   const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString(),headers:res.headers}))
  });req.on('error',reject);req.end(body)
 })
}
function openTunnel(proxy,target,auth=credential(proxy)){
 return new Promise((resolve,reject)=>{
  const socket=net.connect({host:'127.0.0.1',port:proxy.port})
  let acc=Buffer.alloc(0)
  const data=b=>{
   acc=Buffer.concat([acc,b]);const end=acc.indexOf('\r\n\r\n')
   if(end<0)return
   socket.off('data',data);socket.removeListener('error',reject);socket.pause()
   const rest=acc.subarray(end+4);if(rest.length)socket.unshift(rest)
   resolve({socket,status:Number(acc.toString().match(/^HTTP\/1.1 (\d+)/)?.[1])})
  }
  socket.on('error',reject);socket.on('data',data);socket.once('connect',()=>socket.write('CONNECT '+target+' HTTP/1.1\r\nHost: '+target+'\r\n'+(auth?'Proxy-Authorization: '+auth+'\r\n':'')+'\r\n'))
 })
}
test('IANA private, special, transition and mixed-address validation',()=>{
 for(const ip of ['0.0.0.0','0.1.0.0','10.8.0.1','100.64.1.3','100.127.255.255','127.1.2.3','169.254.169.254','172.16.0.1','172.31.255.255','192.0.0.9','192.0.2.1','192.168.0.3','192.88.99.10','192.31.196.1','192.52.193.9','192.175.48.1','198.18.0.1','198.51.100.1','203.0.113.2','224.0.0.5','255.255.255.255','::','::1','::ffff:127.0.0.1','::ffff:93.184.216.34','64:ff9b::a00:1','100::','fc00::1','fe80::a','2001::1234','2001:db8::1','2002:7f00:1::1','3fff::2','ff02::1','fe80::1%eth0','192.168.000.1'])expect(isPublicBrowserIP(ip)).toBe(false)
 for(const ip of [publicIP,'8.8.8.8','100.63.255.255','172.32.0.1','2001:4860:4860::8888','2606:4700::1111'])expect(isPublicBrowserIP(ip)).toBe(true)
})
test('strict proxy authority, path and port prevent alternate local-IP and scheme forms',()=>{
 expect(parseBrowserProxyTarget(rawReq('http://'+fakeHost+'/api?q=1'))).toEqual({host:fakeHost,authority:fakeHost,port:80,path:'/api?q=1'})
 expect(parseBrowserProxyTarget(rawReq(fakeHost+':443',['Host',fakeHost+':443']),true).host).toBe(fakeHost)
 for(const url of ['http://localhost/','http://127.0.0.1/','http://127.1/','http://2130706433/','http://0x7f000001/','http://0177.0.0.1/','http://127%2e0%2e0%2e1/','http://169.254.169.254/','http://[::1]/','http://[::ffff:7f00:1]/','http://printer.local/','http://x.home.arpa/','http://x.internal/','http://printer/','http://foo.com./','http://foo.com:81/','http://foo.com:080/','http://user@foo.com/','http://evil.com\\@foo.com/','file:///C:/','https://foo.com/','ws://foo.com/','http://foo.com/#secret','/relative','http://foo.com/\r\njunk'])expect(()=>parseBrowserProxyTarget(rawReq(url))).toThrow()
 for(const host of ['abc:443','foo.com:8443','foo.com:0443','foo.com','foo.com:80','127.0.0.1:443','foo.com:443/','foo.com:443@bar.com','[::ffff:7f00:1]:443'])expect(()=>parseBrowserProxyTarget(rawReq(host,['Host',host]),true)).toThrow()
 expect(()=>parseBrowserProxyTarget(rawReq('http://'+fakeHost+'/', ['Host',fakeHost,'Host',fakeHost]))).toThrow()
 expect(()=>parseBrowserProxyTarget(rawReq('http://'+fakeHost+'/', ['Host','other.example.net']))).toThrow()
})
test('real authenticated HTTP forwarding pins validated address; strips proxy/hop headers and never follows redirect',async()=>{
 const received=[],dials=[],resolutions=[]
 const fixture=http.createServer((req,res)=>{
  let s='';req.setEncoding('utf8');req.on('data',b=>s+=b);req.on('end',()=>{
   received.push({method:req.method,url:req.url,headers:req.headers,body:s})
   if(req.url==='/redirect'){res.writeHead(302,{Location:'http://127.0.0.1/private','Proxy-Authenticate':'Basic realm="evil"'});res.end();return}
   res.writeHead(200,{'Content-Type':'application/json','Connection':'close, x-private-hop','X-Private-Hop':'DROP'})
   res.end(JSON.stringify({method:req.method,echo:s}))
  })
 })
 const port=await listen(fixture)
 const proxy=await createBrowserProxy({resolveHost:async host=>{resolutions.push(host);return [{address:publicIP,family:4}]},requestHttp:(options,cb)=>{dials.push(options);return http.request({...options,hostname:'127.0.0.1',port},cb)}})
 try{
  expect(proxy.sessionConfig.proxyBypassRules).toBe('<-loopback>')
  expect(proxy.authenticate({isProxy:false,scheme:'basic',host:'127.0.0.1',port:proxy.port,realm:'ManboBrowser'},()=>{throw Error('credential leaked')})).toBe(false)
  expect(proxy.authenticate({isProxy:true,scheme:'basic',host:'127.0.0.1',port:proxy.port,realm:'other'},()=>{throw Error('credential leaked')})).toBe(false)
  const unauth=await ask(proxy,{auth:null});expect(unauth.status).toBe(407);expect(unauth.headers['proxy-authenticate']).toContain('ManboBrowser')
  expect((await ask(proxy,{auth:'Basic bad'})).status).toBe(407)
  expect(resolutions).toHaveLength(0)
  const response=await ask(proxy,{url:'http://'+fakeHost+'/api?q=x',method:'POST',body:'hello',headers:{'content-type':'text/plain','connection':'close, x-ignore','x-ignore':'DROP','proxy-connection':'keep-alive'}})
  expect(response.status).toBe(200);expect(JSON.parse(response.body)).toEqual({method:'POST',echo:'hello'})
  expect(response.headers['x-private-hop']).toBeUndefined()
  expect(dials[0].hostname).toBe(publicIP);expect(dials[0].port).toBe(80);expect(dials[0].family).toBe(4);expect(dials[0].agent).toBe(false)
  expect(received[0].headers.host).toBe(fakeHost);expect(received[0].headers['proxy-authorization']).toBeUndefined();expect(received[0].headers['proxy-connection']).toBeUndefined();expect(received[0].headers['x-ignore']).toBeUndefined()
  const redir=await ask(proxy,{url:'http://'+fakeHost+'/redirect'});expect(redir.status).toBe(302);expect(redir.headers['proxy-authenticate']).toBeUndefined()
  expect(received).toHaveLength(2)
  expect((await ask(proxy,{url:'http://127.0.0.1/',headers:{host:'127.0.0.1'}})).status).toBe(403);expect(received).toHaveLength(2)
 }finally{await proxy.close();fixture.closeAllConnections?.();await closeServer(fixture)}
})
test('DNS rebinding, all-record checking, malformed/family-mismatch responses and cancellation',async()=>{
 let resolutions=0,dials=0,records=[{address:publicIP,family:4},{address:'127.0.0.1',family:4}]
 const proxy=await createBrowserProxy({resolveHost:async()=>{resolutions++;return records},requestHttp:()=>{dials++;throw Error('fixture should not dial')}})
 try{
  expect((await ask(proxy)).status).toBe(403);expect(dials).toBe(0)
  records=[{address:publicIP,family:4},{address:'::1',family:6}];expect((await ask(proxy)).status).toBe(403)
  records=[{address:publicIP,family:6}];expect((await ask(proxy)).status).toBe(403)
  records=[];expect((await ask(proxy)).status).toBe(403)
  records=[{address:publicIP,family:4}];expect((await ask(proxy)).status).toBe(502);expect(dials).toBe(1)
  records=[{address:'192.168.1.1',family:4}];expect((await ask(proxy)).status).toBe(403);expect(dials).toBe(1)
  expect(resolutions).toBe(6)
  const c=await openTunnel(proxy,fakeHost+':8443');expect(c.status).toBe(403);c.socket.destroy()
 }finally{await proxy.close()}
})
test('CONNECT pins numeric public socket; rejects plaintext first bytes, destroys active sockets on close',async()=>{
 const fixture=net.createServer()
 const peerSockets=new Set(),connects=[],received=[]
 fixture.on('connection',c=>{peerSockets.add(c);c.on('data',b=>received.push(b));c.on('close',()=>peerSockets.delete(c));c.on('error',()=>{})})
 const port=await listen(fixture)
 const p=await createBrowserProxy({resolveHost:async()=>[{address:publicIP,family:4}],connectSocket:options=>{connects.push(options);return net.connect({...options,host:'127.0.0.1',port})}})
 try{
  const noAuth=await openTunnel(p,fakeHost+':443',null);expect(noAuth.status).toBe(407);noAuth.socket.destroy()
  const noPrivate=await openTunnel(p,'[::1]:443');expect(noPrivate.status).toBe(403);noPrivate.socket.destroy()
  const tunnel=await openTunnel(p,fakeHost+':443');expect(tunnel.status).toBe(200)
  expect(connects[0]).toEqual({host:publicIP,port:443,family:4})
  const closed=new Promise(ok=>tunnel.socket.once('close',ok))
  tunnel.socket.on('error',()=>{});tunnel.socket.resume();tunnel.socket.write('GET / HTTP/1.1\r\nHost: '+fakeHost+'\r\n\r\n')
  await closed;expect(received).toHaveLength(0)
  const good=await openTunnel(p,fakeHost+':443');expect(good.status).toBe(200)
  const shutdown=new Promise(ok=>good.socket.once('close',ok));good.socket.on('error',()=>{});good.socket.resume()
  good.socket.write(Buffer.from([0x16,0x03,0x01,0x00,0x04,0x01,0x00,0x00,0x00]))
  for(let i=0;i<40&&!received.length;i++)await new Promise(r=>setTimeout(r,10))
  expect(received.length).toBe(1)
  await p.close();await shutdown
  expect(p.matches({isProxy:true,scheme:'basic',host:'127.0.0.1',port:p.port,realm:'ManboBrowser'})).toBe(false)
 }finally{await p.close();for(const c of peerSockets)c.destroy();await closeServer(fixture)}
})


// Exhaust only the controlled fixture's upstream slots, then revoke scope while DNS is pending. No actual DNS/network.
test('bounded concurrency rejects the next request and close aborts pending resolution without any dial',async()=>{
 let resolveCount=0,dialCount=0
 const pending=[]
 const p=await createBrowserProxy({resolveHost:()=>{resolveCount++;return new Promise(ok=>pending.push(ok))},requestHttp:()=>{dialCount++;throw Error('must never dial')}})
 const reqs=[]
 try{
  const auth=credential(p)
  for(let i=0;i<24;i++)reqs.push(ask(p,{auth,url:'http://'+fakeHost+'/pending'+i}).catch(()=>null))
  for(let i=0;i<60&&resolveCount!==24;i++)await new Promise(r=>setTimeout(r,10))
  expect(resolveCount).toBe(24)
  expect((await ask(p,{auth})).status).toBe(429)
  expect(resolveCount).toBe(24);expect(dialCount).toBe(0)
  await p.close()
  for(const ok of pending)ok([{address:publicIP,family:4}])
  await Promise.all(reqs);expect(dialCount).toBe(0)
 }finally{await p.close();for(const ok of pending)ok([{address:publicIP,family:4}]);await Promise.all(reqs)}
})
