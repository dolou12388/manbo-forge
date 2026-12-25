import {test,expect} from 'bun:test'
import {generateKeyPairSync} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import http from 'node:http'
import {dump} from 'js-yaml'
import {validDistributionPolicy,validReleasePolicy} from './release-policy.mjs'
import {artifactFor,bufferHash,compareVersions,signLatest,parseVerifiedLatest,matchesUpdaterInfo} from './release-manifest.mjs'
import {releaseFetch,createUpdateProxy} from './update-proxy.mjs'
import {acceptedInstallerSignature} from './installer-signature.mjs'
const keys=generateKeyPairSync('ed25519')
const policy={mode:'fixture',enabled:true,appId:'cloud.manbo.agent.fixture.abcd',productName:'Manbo Agent Fixture abcd',exeName:'Manbo Agent Fixture abcd',artifactPrefix:'Manbo-Agent-Fixture-abcd',fixtureRoot:'D:\\test\\manbo-installer-fixture-abcd',publisher:'Manbo Isolated Update Fixture abcd',signerSha256:'A'.repeat(64),feed:'http://127.0.0.1:41999/',publicKey:keys.publicKey.export({type:'spki',format:'pem'}),redirectHosts:[]}
const version='0.18.2',name=artifactFor(policy.artifactPrefix,version),asset=Buffer.from('installer bytes for testing'),map=gzipSync(Buffer.from(JSON.stringify({files:[{}]})))
const manifest=(mutate=m=>m)=>{const info=mutate({version,files:[{url:name,sha512:bufferHash(asset),size:asset.length}],path:name,sha512:bufferHash(asset),releaseDate:'2026-12-24T00:00:00Z',manboBlockMaps:[{name:name+'.blockmap',sha512:bufferHash(map),size:map.length}]});return {info,raw:signLatest(Buffer.from(dump(info)),keys.privateKey)}}
test('strict production trust anchor and fixture identity, no unexpected private fields or private update hosts',()=>{
  expect(validReleasePolicy(policy)).toBe(true)
  expect(validDistributionPolicy({...policy,privateKey:'must not build'})).toBe(false)
  const prod={...policy,mode:'production',appId:'cloud.manbo.agent',productName:'Manbo Forge',exeName:'Manbo Agent',artifactPrefix:'Manbo-Agent',feed:'https://updates.example.org/',redirectHosts:['cnb.cool']}
  delete prod.fixtureRoot
  expect(validDistributionPolicy(prod)).toBe(true)
  expect(validDistributionPolicy({...prod,productName:'Manbo Agent'})).toBe(false)
  expect(validDistributionPolicy({...prod,exeName:'Manbo Forge'})).toBe(false)
  const fixtureBrand={mode:'brand-fixture',enabled:false,appId:'cloud.manbo.agent.brandfixture.abcdef0123',productName:'Manbo Forge Brand Fixture abcdef0123',
    exeName:'Manbo Agent Brand Fixture abcdef0123',artifactPrefix:'Manbo-Brand-Fixture-abcdef0123',fixtureRoot:'D:\\test\\manbo-brand-fixture-abcdef0123'}
  expect(validDistributionPolicy(fixtureBrand)).toBe(true)
  expect(validDistributionPolicy({...fixtureBrand,fixtureRoot:'C:\\temp\\manbo-brand-fixture-abcdef0123'})).toBe(true)
  expect(validDistributionPolicy({...fixtureBrand,fixtureRoot:'C:\\temp\\..\\manbo-brand-fixture-abcdef0123'})).toBe(false)
  expect(validDistributionPolicy({...fixtureBrand,fixtureRoot:'C:\\$private\\manbo-brand-fixture-abcdef0123'})).toBe(false)
  expect(validDistributionPolicy({...fixtureBrand,fixtureRoot:'manbo-brand-fixture-abcdef0123'})).toBe(false)
  expect(validDistributionPolicy({...fixtureBrand,productName:fixtureBrand.exeName})).toBe(true)
  expect(validDistributionPolicy({...fixtureBrand,enabled:true})).toBe(false)
  expect(validDistributionPolicy({...fixtureBrand,exeName:'Manbo Agent'})).toBe(false)
  expect(validReleasePolicy(fixtureBrand)).toBe(false)
  for(const url of ['http://updates.example.org/','https://127.0.0.1/','https://host.local/','https://user:secret@updates.example.org/'])expect(validReleasePolicy({...prod,feed:url})).toBe(false)
  expect(validReleasePolicy({...prod,publicKey:'fake PUBLIC KEY'})).toBe(false)
  expect(validReleasePolicy({...prod,redirectHosts:['127.0.0.1']})).toBe(false)
  expect(compareVersions('0.18.2','0.18.1')).toBe(1)
  expect(compareVersions('0.18.1','0.18.2')).toBe(-1)
  expect(compareVersions('0.18.2','0.18.2')).toBe(0)
})
test('signed latest binds exact version/hash/path, blockmaps and updater response; tampering, traversing and missing maps rejected',()=>{
  const {raw,info}=manifest(),m=parseVerifiedLatest(raw,policy)
  expect(m.file.name).toBe(name);expect(matchesUpdaterInfo(m,info)).toBe(true)
  expect(matchesUpdaterInfo(m,{...info,version:'0.18.3'})).toBe(false)
  expect(matchesUpdaterInfo(m,{...info,files:[{...info.files[0],url:'https://evil.example.org/x.exe'}]})).toBe(false)
  const bad=Buffer.from(raw);bad[1]^=1
  expect(()=>parseVerifiedLatest(bad,policy)).toThrow()
  expect(()=>parseVerifiedLatest(raw.subarray(0,40),policy)).toThrow()
  for(const badData of [m=>({...m,path:'../x.exe'}),m=>({...m,version:'0.18.2-beta'}),m=>({...m,manboBlockMaps:[]}),m=>({...m,files:[...m.files,...m.files]})])
    expect(()=>parseVerifiedLatest(manifest(badData).raw,policy)).toThrow()
})
test('production Authenticode valid + exact pin required; only exact fixture NotTrusted permitted',()=>{
  expect(acceptedInstallerSignature(policy,{publisher:policy.publisher,sha256:policy.signerSha256,status:'UnknownError',trustCode:'800B0109'})).toBe(true)
  expect(acceptedInstallerSignature({...policy,mode:'production'},{publisher:policy.publisher,sha256:policy.signerSha256,status:'NotTrusted'})).toBe(false)
  for(const status of ['UnknownError','HashMismatch','NotSigned'])expect(acceptedInstallerSignature(policy,{publisher:policy.publisher,sha256:policy.signerSha256,status})).toBe(false)
  expect(acceptedInstallerSignature(policy,{publisher:policy.publisher,sha256:'B'.repeat(64),status:'Valid'})).toBe(false)
})
test('proxy serves only signed paths, uses exact byte range, refuses other targets',async()=>{
  const {raw}=manifest();let requests=0
  const p={...policy}
  const send=async(url,opt)=>{
    requests++;const filename=new URL(url).pathname.slice(1)
    if(filename===name+'.blockmap')return new Response(map)
    if(filename===name&&opt.headers.Range==='bytes=1-4')return new Response(asset.subarray(1,5),{status:206,headers:{'content-range':'bytes 1-4/'+asset.length,'content-length':'4'}})
    throw Error('unexpected fetch')
  }
  const proxy=await createUpdateProxy(p,raw,parseVerifiedLatest(raw,p),{send})
  try{
    expect(Buffer.from(await(await fetch(proxy.url+'latest.yml')).arrayBuffer())).toEqual(raw)
    expect((await fetch(proxy.url+'constructor')).status).toBe(404);expect(requests).toBe(0)
    const r=await fetch(proxy.url+name,{headers:{Range:'bytes=1-4'}})
    expect(r.status).toBe(206);expect(await r.text()).toBe(asset.subarray(1,5).toString());expect(proxy.metrics.rangeBytes).toBe(4)
    expect((await fetch(proxy.url+name+'.blockmap')).status).toBe(200);expect(requests).toBe(2)
    await expect(releaseFetch(p,'latest.yml',{send:async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1:1/'}})})).rejects.toThrow()
  }finally{proxy.close()}
})
