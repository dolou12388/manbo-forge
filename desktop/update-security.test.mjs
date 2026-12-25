import {test,expect} from 'bun:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {generateKeyPairSync} from 'node:crypto'
import {dump} from 'js-yaml'
import {gzipSync} from 'node:zlib'
import {artifactFor,bufferHash,releaseTrustFor,signLatest,parseVerifiedLatest} from './release-manifest.mjs'
import {TEMPORARY_UPDATE_FEED,STABLE_UPDATE_FEED} from './release-policy.mjs'
import {acceptsReleaseSignature,verifyReleaseArtifact,verifyInstallerSignature} from './installer-signature.mjs'
import {rememberVerifiedRelease,checkReleaseFloor} from './update-floor.mjs'
import {createUpdates} from './update-runtime.mjs'
import {createUpdateScheduler} from './update-scheduler.mjs'
const keys=generateKeyPairSync('ed25519')
const preview={mode:'ed25519',enabled:true,appId:'cloud.manbo.agent',productName:'Manbo Forge',exeName:'Manbo Agent',artifactPrefix:'Manbo-Agent',publicKey:keys.publicKey.export({type:'spki',format:'pem'}),feed:TEMPORARY_UPDATE_FEED,redirectHosts:['cnb.cool']}
const stable={...preview,mode:'production',feed:STABLE_UPDATE_FEED,publisher:'Synthetic publisher',signerSha256:'A'.repeat(64)}
const content=Buffer.from('synthetic installer bytes')
const map=gzipSync(Buffer.from('{"files":[]}'))
const unsigned={status:'NotSigned',publisher:'',sha256:'',trustCode:''}
const valid={status:'Valid',publisher:stable.publisher,sha256:stable.signerSha256,trustCode:''}
function release(target,version='0.18.5',bytes=content){
  const name=artifactFor(target.artifactPrefix,version)
  const payload={version,files:[{url:name,sha512:bufferHash(bytes),size:bytes.length}],path:name,sha512:bufferHash(bytes),releaseDate:'2026-12-25T00:00:00Z',
    manboBlockMaps:[{name:name+'.blockmap',sha512:bufferHash(map),size:map.length}],manboTrust:releaseTrustFor(target)}
  const raw=signLatest(Buffer.from(dump(payload)),keys.privateKey)
  return {raw,parsed:parseVerifiedLatest(raw,target.mode==='production'?stable:preview)}
}
async function fixture(fn){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'manbo-update-security-'))
  try{await fn(dir)}finally{
    if(path.dirname(dir).toLowerCase()!==base.toLowerCase()||!path.basename(dir).startsWith('manbo-update-security-'))throw Error('Fixture cleanup boundary')
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5})
  }
}
test('temporary only accepts exactly NotSigned in addition to a verified manifest and exact file digest; not a general signature bypass',()=>fixture(async dir=>{
  const file=path.join(dir,'synthetic.exe');await fs.writeFile(file,content)
  const m=release(preview).parsed
  expect(acceptsReleaseSignature(preview,unsigned)).toBe(true)
  expect(await verifyReleaseArtifact(m,file,content.length,async()=>unsigned)).toBe(true)
  expect(await verifyInstallerSignature(preview,file,async()=>unsigned)).toBe(false)
  for(const invalid of [null,{},valid,{...unsigned,publisher:'unknown'},{...unsigned,sha256:'A'.repeat(64)},...['HashMismatch','UnknownError','NotTrusted','NotSupportedFileFormat'].map(status=>({...unsigned,status}))]){
    expect(acceptsReleaseSignature(preview,invalid)).toBe(false)
    expect(await verifyReleaseArtifact(m,file,content.length,async()=>invalid)).toBe(false)
  }
  let inspected=0
  const inspect=async()=>{inspected++;return unsigned}
  expect(await verifyReleaseArtifact(m,file,content.length-1,inspect)).toBe(false)
  await fs.writeFile(file,Buffer.alloc(content.length,0x42))
  expect(await verifyReleaseArtifact(m,file,content.length,inspect)).toBe(false)
  expect(inspected).toBe(0)
}))
test('preview-to-formal migration verifies the exact signed target certificate, not the old temporary mode',()=>fixture(async dir=>{
  const file=path.join(dir,'synthetic.exe');await fs.writeFile(file,content)
  const next=release(stable)
  const parsed=parseVerifiedLatest(next.raw,preview)
  expect(parsed.targetPolicy.mode).toBe('production')
  expect(parsed.targetPolicy.feed).toBe(STABLE_UPDATE_FEED)
  expect(await verifyReleaseArtifact(parsed,file,content.length,async()=>valid)).toBe(true)
  for(const wrong of [unsigned,{...valid,status:'NotTrusted'},{...valid,status:'HashMismatch'},{...valid,sha256:'B'.repeat(64)},{...valid,publisher:'Other publisher'}]){
    expect(await verifyReleaseArtifact(parsed,file,content.length,async()=>wrong)).toBe(false)
  }
  expect(()=>parseVerifiedLatest(release(preview,'0.18.9').raw,stable)).toThrow()
}))
test('persistent high-water rejects earlier verified release, altered same-version artifact and mode rollback; exact retry and later sealed migration allowed',()=>fixture(async dir=>{
  const remember=async(r,v='0.18.4')=>rememberVerifiedRelease(dir,r.raw,r.parsed,v)
  const one=release(preview,'0.18.5'),two=release(preview,'0.18.6')
  await remember(one);await remember(one);await remember(two)
  await expect(remember(one)).rejects.toThrow()
  await expect(remember(release(preview,'0.18.6',Buffer.from('different signed artifact')))).rejects.toThrow()
  const migration=release(stable,'0.18.7'),parsed=parseVerifiedLatest(migration.raw,preview)
  await remember({...migration,parsed});await remember({...migration,parsed})
  await expect(remember(release(preview,'0.18.8'))).rejects.toThrow()
  await remember(release(stable,'0.18.8'),'0.18.7')
  const record=JSON.parse(await fs.readFile(path.join(dir,'release-update-floor.json'),'utf8'))
  expect(record.version).toBe('0.18.8');expect(record.targetMode).toBe('production')
  const replaced={...record,keySha256:'F'.repeat(64),version:'0.18.9'}
  expect(()=>checkReleaseFloor(record,replaced)).toThrow()
  await fs.writeFile(path.join(dir,'release-update-floor.json'),'null')
  await expect(remember(release(stable,'0.18.10'))).rejects.toThrow()
}))
test('canonical signature suffix cannot be changed by a proxy to poison an equal-version release identity',()=>{
  const r=release(preview)
  for(const malformed of [Buffer.concat([r.raw,Buffer.from(' ')]),Buffer.concat([r.raw,Buffer.from('\n')]),r.raw.subarray(0,-1)]){
    expect(()=>parseVerifiedLatest(malformed,preview)).toThrow()
  }
  const alias=Buffer.from(r.raw);alias[alias.length-10]|=128
  expect(()=>parseVerifiedLatest(alias,preview)).toThrow()
})

test('compiled bootstrap same-version signed manifest is current without download; migrated dual refuses later temporary manifest before any artifact request',()=>fixture(async dir=>{
  const current='0.18.5'
  let raw=release(preview,current).raw,requests=[]
  const app={isPackaged:true,getVersion:()=>current,getPath:k=>{expect(k).toBe('userData');return dir}}
  const send=async url=>{requests.push(url);return new Response(raw)}
  const boot=createUpdates({app,policy:preview,send,canInstall:()=>false})
  await boot.check()
  expect(boot.view().status).toBe('current')
  expect(boot.view().trustMode).toBe('ed25519')
  expect(boot.view().downloadAllowed).toBe(false);expect(boot.view().installAllowed).toBe(false)
  expect(requests).toEqual([TEMPORARY_UPDATE_FEED+'latest.yml'])
  const migration=release(stable,'0.18.6')
  await rememberVerifiedRelease(dir,migration.raw,parseVerifiedLatest(migration.raw,preview),current)
  raw=migration.raw;requests=[]
  const formal=createUpdates({app:{...app,getVersion:()=>migration.parsed.version},policy:stable,send,canInstall:()=>false})
  await formal.check()
  expect(formal.view().status).toBe('current')
  expect(formal.view().trustMode).toBe('authenticode')
  expect(formal.view().downloadAllowed).toBe(false);expect(formal.view().installAllowed).toBe(false)
  raw=release(preview,'0.18.7').raw
  await formal.check()
  expect(formal.view().status).toBe('error')
  expect(formal.view().downloadAllowed).toBe(false);expect(formal.view().installAllowed).toBe(false)
  expect(requests).toEqual([STABLE_UPDATE_FEED+'latest.yml',STABLE_UPDATE_FEED+'latest.yml'])
}))

test('real short scheduler repeats canonical signed-manifest checks without downloading; disabled boots do not start it',()=>fixture(async dir=>{
  const current='0.18.5',raw=release(preview,current).raw,requests=[]
  const app={isPackaged:true,getVersion:()=>current,getPath:()=>dir}
  const send=async(url,opt)=>{requests.push(url);expect(opt.credentials).toBe('omit');return new Response(raw)}
  const runtime=createUpdates({app,policy:preview,send})
  const scheduler=createUpdateScheduler({updates:runtime,enabled:true,intervalMs:90,pollMs:10,debounceMs:5,minGapMs:5})
  expect(scheduler.start()).toBe(true)
  try{
    const deadline=Date.now()+3000
    while((requests.length<2||runtime.view().status!=='current')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,15))
    expect(requests.length).toBeGreaterThanOrEqual(2);expect(runtime.view().status).toBe('current')
    expect(runtime.view().downloadAllowed).toBe(false);expect(runtime.view().installAllowed).toBe(false)
  }finally{scheduler.stop();runtime.close()}
  const prior=requests.length;await new Promise(r=>setTimeout(r,140))
  expect(requests.length).toBe(prior);expect(requests.every(url=>url===TEMPORARY_UPDATE_FEED+'latest.yml')).toBe(true)
  const unsigned=createUpdates({app:{...app,isPackaged:false},policy:preview,send})
  const off=createUpdateScheduler({updates:unsigned,enabled:unsigned.view().checkingAllowed,intervalMs:25,pollMs:5})
  expect(off.start()).toBe(false);off.resume();await new Promise(r=>setTimeout(r,50));expect(requests.length).toBe(prior)
  off.stop();unsigned.close()
}))

test('lifecycle shutdown aborts manifest check and refuses a late fake response even if transport ignores abort',()=>fixture(async dir=>{
  const current='0.18.5',next=release(preview,'0.18.6').raw
  let resolveResponse,signal,requests=0,notifications=0
  const app={isPackaged:true,getVersion:()=>current,getPath:()=>dir}
  const runtime=createUpdates({app,policy:preview,notify:()=>notifications++,send:async(_url,opt)=>{
    requests++;signal=opt.signal;return new Promise(r=>{resolveResponse=r})
  }})
  const pending=runtime.check();expect(runtime.view().status).toBe('checking');expect(requests).toBe(1)
  runtime.close();expect(signal.aborted).toBe(true);expect(runtime.view().checkingAllowed).toBe(false)
  resolveResponse(new Response(next));await pending
  expect(notifications).toBe(1);expect(runtime.view().version).toBeUndefined();expect(runtime.view().downloadAllowed).toBe(false)
  expect(runtime.view().installAllowed).toBe(false);expect(runtime.evidence().metrics).toBeNull()
  await expect(fs.access(path.join(dir,'release-update-floor.json'))).rejects.toThrow()
  await expect(runtime.check()).rejects.toThrow();expect(requests).toBe(1)
}))
