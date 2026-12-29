import {test,expect} from 'bun:test'
import {generateKeyPairSync,createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import http from 'node:http'
import {dump} from 'js-yaml'
import {validDistributionPolicy,validReleasePolicy,isEd25519Mode,isUpdateFixture,isInstallerFixture,requiresAuthenticode,TEMPORARY_UPDATE_FEED,STABLE_UPDATE_FEED} from './release-policy.mjs'
import {artifactFor,bufferHash,compareVersions,signLatest,parseVerifiedLatest,matchesUpdaterInfo,releaseTrustFor} from './release-manifest.mjs'
import {releaseFetch,createUpdateProxy} from './update-proxy.mjs'
import {acceptedInstallerSignature} from './installer-signature.mjs'
const keys=generateKeyPairSync('ed25519')
const policy={mode:'fixture',enabled:true,appId:'cloud.manbo.agent.fixture.abcd',productName:'Manbo Agent Fixture abcd',exeName:'Manbo Agent Fixture abcd',artifactPrefix:'Manbo-Agent-Fixture-abcd',fixtureRoot:'D:\\test\\manbo-installer-fixture-abcd',publisher:'Manbo Isolated Update Fixture abcd',signerSha256:'A'.repeat(64),feed:'http://127.0.0.1:41999/',publicKey:keys.publicKey.export({type:'spki',format:'pem'}),redirectHosts:[]}
const version='0.18.2',name=artifactFor(policy.artifactPrefix,version),asset=Buffer.from('installer bytes for testing'),map=gzipSync(Buffer.from(JSON.stringify({files:[{}]})))
const manifestFor=(p,mutate=m=>m,v=version,privateKey=keys.privateKey)=>{
  const filename=artifactFor(p.artifactPrefix,v)
  const info=mutate({version:v,files:[{url:filename,sha512:bufferHash(asset),size:asset.length}],path:filename,sha512:bufferHash(asset),releaseDate:'2026-12-24T00:00:00Z',manboBlockMaps:[{name:filename+'.blockmap',sha512:bufferHash(map),size:map.length}],manboTrust:releaseTrustFor(p)})
  return {info,raw:signLatest(Buffer.from(dump(info)),privateKey)}
}
const manifest=(mutate=m=>m)=>manifestFor(policy,mutate)
const {signerSha256,publisher,...tempIdentity}=policy
const tempFixture={...tempIdentity,mode:'ed25519-fixture'}
const tempProduction={mode:'ed25519',enabled:true,appId:'cloud.manbo.agent',productName:'Manbo Forge',exeName:'Manbo Agent',artifactPrefix:'Manbo-Agent',
  publicKey:policy.publicKey,feed:TEMPORARY_UPDATE_FEED,redirectHosts:['cnb.cool','static.example.org']}
const stableProduction={...tempProduction,mode:'production',feed:STABLE_UPDATE_FEED,signerSha256:'C'.repeat(64),publisher:'Manbo Forge Publisher'}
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
  for(const badData of [m=>({...m,path:'../x.exe'}),m=>({...m,version:'0.18.2-beta'}),m=>({...m,manboBlockMaps:[]}),m=>({...m,files:[...m.files,...m.files]}),m=>({...m,releaseName:{unexpected:true}}),m=>({...m,releaseNotes:[{version,unexpected:'note'}]})])
    expect(()=>parseVerifiedLatest(manifest(badData).raw,policy)).toThrow()
})
test('temporary trust is a separate exact preview compile-time policy, with strictly isolated fixtures',()=>{
  expect(TEMPORARY_UPDATE_FEED).toBe('https://dl.manbo.cloud/updates/preview/')
  expect(STABLE_UPDATE_FEED).toBe('https://dl.manbo.cloud/updates/stable/')
  expect(validDistributionPolicy(tempProduction)).toBe(true)
  expect(validDistributionPolicy(tempFixture)).toBe(true)
  expect(validDistributionPolicy(stableProduction)).toBe(true)
  expect(isEd25519Mode(tempProduction)).toBe(true)
  expect(isUpdateFixture(tempProduction)).toBe(false)
  expect(isEd25519Mode(tempFixture)).toBe(true)
  expect(isUpdateFixture(tempFixture)).toBe(true)
  expect(isInstallerFixture(tempFixture)).toBe(true)
  expect(requiresAuthenticode(tempProduction)).toBe(false)
  expect(requiresAuthenticode(tempFixture)).toBe(false)
  expect(requiresAuthenticode(stableProduction)).toBe(true)
  expect(requiresAuthenticode(policy)).toBe(true)
  expect(requiresAuthenticode({...policy,signerSha256:'fake'})).toBe(false)
  for(const bad of [
    {...tempProduction,feed:STABLE_UPDATE_FEED},{...tempProduction,feed:'https://dl.manbo.cloud/updates/'},
    {...tempProduction,feed:'https://dl.manbo.cloud/updates/preview/?override=1'},
    {...tempProduction,feed:'https://other.example.org/updates/preview/'},
    {...tempProduction,signerSha256:'D'.repeat(64)},{...tempProduction,publisher:'fake'},
    {...tempProduction,redirectHosts:['cnb.cool','cnb.cool']},{...tempProduction,redirectHosts:['*.cnb.cool']},
    {...tempProduction,redirectHosts:['10.0.0.1']},{...tempProduction,redirectHosts:['host.local']},
    {...tempProduction,privateKey:'test-only placeholder'},
    {...tempFixture,feed:TEMPORARY_UPDATE_FEED},{...tempFixture,feed:'http://localhost:41999/'},
    {...tempFixture,redirectHosts:['cnb.cool']},{...tempFixture,mode:'ed25519'},
    {...tempFixture,appId:'cloud.manbo.agent.fixture.dcba'},
    {...tempFixture,artifactPrefix:'Manbo-Agent'},
    {...tempFixture,fixtureRoot:'D:\\test\\manbo-installer-fixture-dcba'},
    {...tempFixture,fixtureRoot:'D:\\test\\..\\manbo-installer-fixture-abcd'},
    {...tempFixture,fixtureRoot:'D:\\test\\$private\\manbo-installer-fixture-abcd'},
    {...tempFixture,fixtureRoot:'manbo-installer-fixture-abcd'},
    {...policy,exeName:'Manbo Agent Fixture dcba'},
  ])expect(validDistributionPolicy(bad)).toBe(false)
})
test('signed target descriptor has canonical DER key hash and rejects legacy or malformed release bindings',()=>{
  const trust=releaseTrustFor(tempProduction)
  expect(trust).toEqual({appId:tempProduction.appId,mode:'ed25519',
    keySha256:createHash('sha256').update(keys.publicKey.export({type:'spki',format:'der'})).digest('hex').toUpperCase(),
    feed:TEMPORARY_UPDATE_FEED,redirectHosts:tempProduction.redirectHosts})
  expect(Object.isFrozen(trust)).toBe(true);expect(Object.isFrozen(trust.redirectHosts)).toBe(true)
  const {raw,info}=manifestFor(tempProduction),checked=parseVerifiedLatest(raw,tempProduction)
  expect(checked.targetPolicy).toEqual(tempProduction)
  expect(Object.isFrozen(checked.targetPolicy)).toBe(true)
  expect(Object.isFrozen(checked.targetPolicy.redirectHosts)).toBe(true)
  expect(matchesUpdaterInfo(checked,info)).toBe(true)
  expect(matchesUpdaterInfo(checked,{...info,path:'other.exe'})).toBe(false)
  expect(matchesUpdaterInfo(checked,{...info,sha512:'A'.repeat(86)+'=='})).toBe(false)
  expect(matchesUpdaterInfo(checked,{...info,files:[null]})).toBe(false)
  for(const bad of [
    {...trust,appId:'cloud.manbo.agent.fixture.abcd'},
    {...trust,mode:'fixture'},{...trust,feed:STABLE_UPDATE_FEED},
    {...trust,keySha256:'0'.repeat(64)},
    {...trust,redirectHosts:[...trust.redirectHosts].reverse()},{...trust,redirectHosts:['cnb.cool']},
    {...trust,redirectHosts:['cnb.cool','attacker.example.org']},
    {...trust,signerSha256:'A'.repeat(64)},{...trust,publisher:'fake'},null,[],{},'ed25519',
  ]){
    const altered=manifestFor(tempProduction,m=>({...m,manboTrust:bad}))
    expect(()=>parseVerifiedLatest(altered.raw,tempProduction)).toThrow()
    expect(matchesUpdaterInfo(checked,{...info,manboTrust:bad})).toBe(false)
  }
  const missingTrust=m=>{const {manboTrust,...legacy}=m;return legacy}
  for(const p of [tempProduction,stableProduction,tempFixture,policy])
    expect(()=>parseVerifiedLatest(manifestFor(p,missingTrust).raw,p)).toThrow()
  const other=generateKeyPairSync('ed25519')
  const wrongKey={...tempProduction,publicKey:other.publicKey.export({type:'spki',format:'pem'})}
  expect(()=>parseVerifiedLatest(manifestFor(wrongKey,m=>m,version,other.privateKey).raw,tempProduction)).toThrow()
  expect(()=>parseVerifiedLatest(manifestFor(tempProduction,m=>m,version,other.privateKey).raw,tempProduction)).toThrow()
  expect(()=>parseVerifiedLatest(Buffer.from(dump(info)),tempProduction)).toThrow()
  const tampered=Buffer.from(raw);tampered[3]^=1
  expect(()=>parseVerifiedLatest(tampered,tempProduction)).toThrow()
})
test('preview can migrate only to signed stable dual trust; certificate pin and redirect binding cannot be downgraded',()=>{
  const signed=manifestFor(stableProduction)
  const next=parseVerifiedLatest(signed.raw,tempProduction)
  expect(next.targetPolicy).toEqual(stableProduction)
  expect(next.targetPolicy.feed).toBe(STABLE_UPDATE_FEED)
  expect(requiresAuthenticode(next.targetPolicy)).toBe(true)
  expect(matchesUpdaterInfo(next,signed.info)).toBe(true)
  expect(parseVerifiedLatest(signed.raw,stableProduction).targetPolicy).toEqual(stableProduction)
  for(const mutation of [
    {...stableProduction,feed:TEMPORARY_UPDATE_FEED},
    {...stableProduction,feed:'https://another.example.org/'},
    {...stableProduction,redirectHosts:['cnb.cool']},
    {...stableProduction,redirectHosts:['cnb.cool','evil.example.org']},
  ])expect(()=>parseVerifiedLatest(manifestFor(mutation).raw,tempProduction)).toThrow()
  const trust=releaseTrustFor(stableProduction)
  for(const bad of [
    {...trust,signerSha256:'invalid'},{...trust,publisher:''},{...trust,publicKey:tempProduction.publicKey},
    {...trust,appId:policy.appId},{...trust,keySha256:'A'.repeat(64)},
    {...trust,signerSha256:undefined},{...trust,publisher:undefined},
  ])expect(()=>parseVerifiedLatest(manifestFor(stableProduction,m=>({...m,manboTrust:bad})).raw,tempProduction)).toThrow()
  // Higher version signed by the same Ed25519 key still cannot downgrade an
  // installed dual-trust client or change an already-compiled certificate pin.
  expect(()=>parseVerifiedLatest(manifestFor(tempProduction,m=>m,'999.999.999').raw,stableProduction)).toThrow()
  expect(()=>parseVerifiedLatest(manifestFor({...stableProduction,signerSha256:'D'.repeat(64)},m=>m,'999.999.999').raw,stableProduction)).toThrow()
  expect(()=>parseVerifiedLatest(manifestFor({...stableProduction,publisher:'Different Publisher'},m=>m,'999.999.999').raw,stableProduction)).toThrow()
  const fixtureNext=parseVerifiedLatest(manifestFor(policy).raw,tempFixture)
  expect(fixtureNext.targetPolicy).toEqual(policy)
  expect(requiresAuthenticode(fixtureNext.targetPolicy)).toBe(true)
  expect(()=>parseVerifiedLatest(manifestFor(tempFixture,m=>m,'999.999.999').raw,policy)).toThrow()
  expect(()=>parseVerifiedLatest(manifestFor(stableProduction).raw,tempFixture)).toThrow()
  expect(()=>parseVerifiedLatest(manifestFor(policy).raw,tempProduction)).toThrow()
})
test('preview transport permits only the compiled exact HTTPS host allowlist; fixtures stay on one loopback origin',async()=>{
  let calls=[]
  const send=async(url,opt)=>{
    calls.push({url,opt})
    return calls.length===1?new Response(null,{status:302,headers:{location:'https://cnb.cool/fixture-redirect'}}):new Response('ok')
  }
  expect(await(await releaseFetch(tempProduction,'latest.yml',{send})).text()).toBe('ok')
  expect(calls.map(x=>x.url)).toEqual([TEMPORARY_UPDATE_FEED+'latest.yml','https://cnb.cool/fixture-redirect'])
  expect(calls.every(x=>x.opt.credentials==='omit'&&x.opt.redirect==='manual')).toBe(true)
  for(const target of ['https://cnb.cool.other.example.org/a','http://cnb.cool/a','https://cnb.cool:444/a','https://user@cnb.cool/a','https://cnb.cool/a#fragment','http://127.0.0.1:41999/a']){
    let count=0
    await expect(releaseFetch(tempProduction,'latest.yml',{send:async()=>{count++;return new Response(null,{status:302,headers:{location:target}})}})).rejects.toThrow()
    expect(count).toBe(1)
  }
  let count=0
  await expect(releaseFetch(tempFixture,'latest.yml',{send:async()=>{count++;return new Response(null,{status:302,headers:{location:'http://127.0.0.1:1/latest.yml'}})}})).rejects.toThrow()
  expect(count).toBe(1)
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

test('update notes come from verified bytes, for the exact target, with legacy and plain-text fallback',()=>{
  const doc=releaseNotes=>manifest(m=>({...m,releaseNotes})).raw
  const notes=[{version:'0.18.1',note:'older'},{version,note:'- 修复窗口焦点\n- 支持离线查看'}]
  expect(parseVerifiedLatest(doc(notes),policy).releaseNotes).toEqual(['修复窗口焦点','支持离线查看'])
  const raw=doc('single line')
  expect(parseVerifiedLatest(raw,policy).releaseNotes).toEqual(['single line'])
  expect(()=>parseVerifiedLatest(Buffer.from(raw.toString().replace('single line','fake change')),policy)).toThrow()
  for(const input of [notes.slice(0,1),[notes[1],notes[1]],' ', '<i>raw</i>','https://example.org/x','危\u202e险','a'.repeat(201),'a\n'.repeat(9)])expect(parseVerifiedLatest(doc(input),policy).releaseNotes).toEqual([])
  expect(parseVerifiedLatest(manifest().raw,policy).releaseNotes).toEqual([])
})
