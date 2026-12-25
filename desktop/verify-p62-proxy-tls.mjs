// Run under Electron's bundled Node (ELECTRON_RUN_AS_NODE=1). Bun 1.4.2's Windows
// TLS-over-existing-socket test crashes its own native runtime; production uses Electron's Node.
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import {fixtureCertificate} from './verify-tls-fixture.cjs'
import {createBrowserProxy} from './browser-proxy.mjs'
const fakeHost='fixture-public.example.net'
const publicIP='93.184.216.34'
const {key,cert}=fixtureCertificate()
const arrived=[],peers=new Set(),rawPeers=new Set()
const fixture=tls.createServer({key,cert},socket=>{
 peers.add(socket);socket.on('error',()=>{});socket.once('close',()=>peers.delete(socket))
 socket.on('data',b=>{arrived.push(b.toString());socket.end('tls-fixture-pong')})
})
fixture.on('tlsClientError',()=>{})
fixture.on('connection',s=>{rawPeers.add(s);s.once('close',()=>rawPeers.delete(s))})
const port=await new Promise((ok,fail)=>{fixture.once('error',fail);fixture.listen(0,'127.0.0.1',()=>ok(fixture.address().port))})
const p=await createBrowserProxy({resolveHost:async()=>[{address:publicIP,family:4}],connectSocket:opt=>{assert.deepEqual(opt,{host:publicIP,port:443,family:4});return net.connect({...opt,host:'127.0.0.1',port})}})
let auth
assert.equal(p.authenticate({isProxy:true,scheme:'basic',host:'127.0.0.1',port:p.port,realm:'ManboBrowser'},(u,p)=>auth='Basic '+Buffer.from(u+':'+p).toString('base64')),true)
function openTunnel(){
 return new Promise((resolve,reject)=>{
  const socket=net.connect({host:'127.0.0.1',port:p.port});let acc=Buffer.alloc(0)
  const data=b=>{
   acc=Buffer.concat([acc,b]);const end=acc.indexOf('\r\n\r\n')
   if(end<0)return
   socket.off('data',data);socket.removeListener('error',reject);socket.pause()
   assert.equal(Number(acc.toString().match(/^HTTP\/1.1 (\d+)/)?.[1]),200)
   const rest=acc.subarray(end+4);if(rest.length)socket.unshift(rest)
   resolve(socket)
  }
  socket.on('error',reject);socket.on('data',data);socket.once('connect',()=>socket.write('CONNECT '+fakeHost+':443 HTTP/1.1\r\nHost: '+fakeHost+':443\r\nProxy-Authorization: '+auth+'\r\n\r\n'))
 })
}
async function peer(host,ca){
 const socket=await openTunnel()
 return new Promise((resolve,reject)=>{
  const stream=tls.connect({socket,servername:host,...(ca?{ca}:{}),rejectUnauthorized:true},()=>{stream.write('encrypted-fixture-ping')})
  const timer=setTimeout(()=>{stream.destroy();reject(Error('fixture timeout'))},6000)
  let data='';stream.on('data',b=>data+=b.toString());stream.once('end',()=>{clearTimeout(timer);stream.destroy();resolve({data,authorized:stream.authorized})})
  stream.once('error',e=>{clearTimeout(timer);stream.destroy();reject(e)})
  socket.resume()
 })
}
try{
 const valid=await peer(fakeHost,cert)
 assert.deepEqual(valid,{data:'tls-fixture-pong',authorized:true});assert.deepEqual(arrived,['encrypted-fixture-ping'])
 await assert.rejects(peer('other.example.net',cert),{code:'ERR_TLS_CERT_ALTNAME_INVALID'})
 await assert.rejects(peer(fakeHost,null),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'})
 assert.equal(arrived.length,1)
 console.log('P62 PROXY TLS PASS: verified encrypted payload, hostname and trust mismatch reject, numeric socket pin')
}finally{await p.close();for(const c of peers)c.destroy();for(const c of rawPeers)c.destroy();await new Promise(ok=>fixture.close(ok))}
