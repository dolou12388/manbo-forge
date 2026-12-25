// Offline release sealing. Do not invoke production key access in a build,
// Git checkout, CI workflow, or public artifacts. This only writes a local
// signed latest.yml; it does not publish or upload anything.
import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createPrivateKey,randomUUID} from 'node:crypto'
import {validReleasePolicy,isUpdateFixture} from './release-policy.mjs'
import {artifactFor,fileHash,bufferHash,signLatest,parseVerifiedLatest} from './release-manifest.mjs'
import {acceptsReleaseSignature,inspectAuthenticode} from './installer-signature.mjs'
import {load,JSON_SCHEMA} from 'js-yaml'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase()
const inside=(base,p)=>{const r=path.relative(path.resolve(base),path.resolve(p));return r===''||!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
async function plain(file,max=Infinity){
  const s=await fs.lstat(file)
  if(!s.isFile()||s.nlink!==1||s.size>max||!same(file,await fs.realpath(file)))throw Error('Release input is not a plain canonical file')
  return s
}
async function json(file,max=1024*1024){await plain(file,max);return JSON.parse(await fs.readFile(file,'utf8'))}
export async function sealPreparedRelease({stage,signKey,allowFixture=false}){
  if(process.platform!=='win32'||!path.isAbsolute(stage||'')||!/^[A-Za-z]:[\\/]/.test(stage)||!path.basename(stage).startsWith('manbo-installer-')||!same(stage,await fs.realpath(stage)))throw Error('Explicit canonical local installer stage required')
  stage=path.resolve(stage)
  const release=path.join(stage,'release'),latest=path.join(release,'latest.yml'),draftPath=path.join(release,'latest.unsigned.yml')
  if(!same(release,await fs.realpath(release)))throw Error('Release directory is redirected')
  try{await fs.lstat(latest);throw Error('Refusing to replace existing signed release manifest')}catch(e){if(e.code!=='ENOENT')throw e}
  const policy=await json(path.join(stage,'compiled-policy.json'),65536),prepared=await json(path.join(stage,'installer-manifest.json'))
  if(!validReleasePolicy(policy)||isUpdateFixture(policy)!==allowFixture||!prepared.updatesEnabled||prepared.policy!==policy.mode||prepared.appId!==policy.appId||prepared.productName!==policy.productName||prepared.exeName!==policy.exeName)throw Error('Prepared policy/identity not eligible for sealing')
  if(!path.isAbsolute(signKey||'')||!/^[A-Za-z]:[\\/]/.test(signKey))throw Error('An absolute external private-key file is required')
  const keyFile=path.resolve(signKey)
  // Fixture private material is confined to its separately compiled root,
  // never the release directory. Real release key must be outside checkout.
  if(inside(stage,keyFile)||inside(release,keyFile)||(!allowFixture&&inside(root,keyFile)))throw Error('Signing key must stay outside checkout and release stage')
  if(allowFixture&&!inside(path.join(policy.fixtureRoot,'private-test-material'),keyFile))throw Error('Fixture key must be under its disposable private-material directory')
  if(!allowFixture){
    for(let dir=path.dirname(keyFile);;dir=path.dirname(dir)){
      try{await fs.lstat(path.join(dir,'.git'));throw Error('Signing key may not be inside any Git working tree')}catch(e){if(e.code!=='ENOENT')throw e}
      if(path.dirname(dir)===dir)break
    }
  }
  await plain(keyFile,16384)
  const name=artifactFor(policy.artifactPrefix,prepared.version)
  if(!/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/.test(prepared.version))throw Error('Invalid prepared version')
  const artifact=path.join(release,name)
  const check=async(n,max)=>{
    const file=path.join(release,n),stat=await plain(file,max),record=prepared.artifacts?.[n]
    if(!record||record.bytes!==stat.size||record.sha512!==await fileHash(file))throw Error('Prepared release bytes changed')
    return stat
  }
  const installer=await check(name,1200*1024*1024)
  await check('latest.unsigned.yml',65536)
  const raw=await fs.readFile(draftPath)
  const info=load(raw.toString('utf8'),{schema:JSON_SCHEMA})
  if(info?.version!==prepared.version||info.path!==name||info.files?.length!==1||info.files[0].url!==name||info.files[0].size!==installer.size||info.files[0].sha512!==prepared.artifacts[name].sha512||info.sha512!==prepared.artifacts[name].sha512)throw Error('Prepared installer manifest mismatch')
  if(!Array.isArray(info.manboBlockMaps)||info.manboBlockMaps.length>12)throw Error('Invalid prepared blockmaps')
  for(const map of info.manboBlockMaps){
    if(typeof map?.name!=='string'||map.name!==path.basename(map.name)||!map.name.endsWith('.exe.blockmap'))throw Error('Invalid prepared blockmap name')
    await check(map.name,16*1024*1024)
    const record=prepared.artifacts[map.name]
    if(record.bytes!==map.size||record.sha512!==map.sha512)throw Error('Prepared blockmap digest mismatch')
  }
  // The parsed signed result will also verify mode, key, feed and all fields.
  // First confirm the actual Authenticode result is exactly the target mode.
  if(!acceptsReleaseSignature(policy,await inspectAuthenticode(artifact,policy.mode==='fixture')))throw Error('Prepared installer Windows signature mode mismatch')
  let signed
  try{
    const key=await fs.readFile(keyFile)
    try{signed=signLatest(raw,createPrivateKey(key))}finally{key.fill(0)}
    const verified=parseVerifiedLatest(signed,policy)
    if(verified.targetPolicy.mode!==policy.mode||verified.file.sha512!==prepared.artifacts[name].sha512||verified.file.size!==installer.size)throw Error('Signed release differs from prepared policy')
  }catch{throw Error('Release sealing failed; verify key and exact prepared trust manifest')}
  // Re-check immutable artifact and blockmap bytes after signature evaluation
  // before emitting the one authorized manifest. No partial/latest overwrite.
  await check(name,1200*1024*1024)
  for(const map of info.manboBlockMaps)await check(map.name,16*1024*1024)
  const temp=path.join(release,'.latest-'+randomUUID()+'.tmp')
  try{
    await fs.writeFile(temp,signed,{flag:'wx'})
    await fs.link(temp,latest) // Fail if anything already occupies latest.yml.
  }finally{try{await fs.unlink(temp)}catch(e){if(e.code!=='ENOENT')throw e}}
  return {version:prepared.version,mode:policy.mode,manifestSha512:bufferHash(signed),installerSha512:prepared.artifacts[name].sha512}
}
if(process.argv[1]&&same(process.argv[1],fileURLToPath(import.meta.url))){
  const arg=n=>{const i=process.argv.indexOf(n);return i<0?undefined:process.argv[i+1]}
  if(process.env.GITHUB_ACTIONS||process.env.CI&&process.env.CI!=='false')throw Error('Production release sealing is not a CI operation')
  const result=await sealPreparedRelease({stage:arg('--stage'),signKey:arg('--sign-key')})
  console.log('Sealed local release '+result.version+' ('+result.mode+'). No upload performed.')
}
