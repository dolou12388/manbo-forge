// Synthetic manifest only: use the actual main updater and its loopback
// NsisUpdater but no published key, URL, installer or personal profile.
const {session}=require('electron')
const {generateKeyPairSync}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dump}=require('js-yaml'),{pathToFileURL}=require('node:url')
exports.openFixture=async function(out,onState){
  if(path.resolve(process.env.MANBO_UPDATE_UI_FIXTURE||'')!==out||!/^manbo-update-ui-[a-f0-9]{32}$/.test(path.basename(out)))throw Error('Isolated update UI fixture required')
  const impl=f=>import(pathToFileURL(path.join(__dirname,f)).href)
  const {createUpdates}=await impl('update-runtime.mjs')
  const {signLatest,releaseTrustFor,artifactFor,bufferHash}=await impl('release-manifest.mjs')
  const {attachReleaseNotes}=await impl('../scripts/changelog-catalog.mjs')
  const keys=generateKeyPairSync('ed25519') // disposable, memory-only
  const id='deca',base=path.join(out,'manbo-installer-fixture-'+id)
  const policy={mode:'ed25519-fixture',enabled:true,appId:'cloud.manbo.agent.fixture.'+id,productName:'Manbo Agent Fixture '+id,exeName:'Manbo Agent Fixture '+id,artifactPrefix:'Manbo-Agent-Fixture-'+id,fixtureRoot:base,publicKey:keys.publicKey.export({type:'spki',format:'pem'}),feed:'http://127.0.0.1:41999/',redirectHosts:[]}
  const resources=path.join(base,'resources'),profile=path.join(base,'profile')
  for(const p of [resources,profile])fs.mkdirSync(p,{recursive:true})
  fs.writeFileSync(path.join(resources,'app-update.yml'),'updaterCacheDirName: manbo-agent-fixture-'+id+'-updater\n')
  const original=Object.getOwnPropertyDescriptor(process,'resourcesPath')
  Object.defineProperty(process,'resourcesPath',{...original,value:resources})
  let raw,calls=[],unexpected=[],runtime
  const updaterSession=session.fromPartition('electron-updater',{cache:false})
  updaterSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(r,cb)=>{
    const u=new URL(r.url),allowed=u.hostname==='127.0.0.1'&&u.protocol==='http:'&&u.pathname.endsWith('/latest.yml')
    if(!allowed)unexpected.push(r.url);cb({cancel:!allowed})
  })
  runtime=createUpdates({app:{isPackaged:true,getVersion:()=>'0.29.0',getName:()=>policy.productName,getPath:k=>{assert.equal(k,'userData');return profile},whenReady:()=>Promise.resolve()},policy,
    fixtureCache:path.join(base,'cache'),notify:()=>onState(runtime.view()),send:async(url,opt)=>{
      assert.equal(url,policy.feed+'latest.yml');assert.equal(opt.method,'GET');assert.equal(opt.credentials,'omit')
      calls.push('latest.yml');return new Response(raw)
    }})
  const asset=Buffer.from('fixture - not an installer'),map=Buffer.from('fixture map')
  function serve(version,lines,tamper=false){
    const name=artifactFor(policy.artifactPrefix,version),sha512=bufferHash(asset)
    const info=attachReleaseNotes({version,path:name,sha512,files:[{url:name,sha512,size:asset.length}],releaseDate:'2026-12-28T00:00:00Z',manboBlockMaps:[{name:name+'.blockmap',sha512:bufferHash(map),size:map.length}],manboTrust:releaseTrustFor(policy)},lines?[{version,lines}]:[])
    raw=signLatest(Buffer.from(dump(info)),keys.privateKey)
    if(tamper)raw=Buffer.from(raw.toString().replace('signed text','forged text'))
  }
  return {runtime,serve,calls,unexpected,close(){runtime.close();updaterSession.webRequest.onBeforeRequest(null);Object.defineProperty(process,'resourcesPath',original)}}
}
