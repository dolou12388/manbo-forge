// Formal installer build; DO NOT publish. The existing build --package
// route remains independent. Use a distinct, fresh, explicit MANBO_OUTPUT.
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {load,dump,JSON_SCHEMA} from 'js-yaml'
import {validReleasePolicy,validDistributionPolicy,isInstallerFixture,isUpdateFixture,isEd25519Mode,requiresAuthenticode,defaultPolicy,BRAND_NAME,LEGACY_IDENTITY} from './release-policy.mjs'
import {artifactFor,bufferHash,fileHash,signLatest,parseVerifiedLatest,releaseTrustFor} from './release-manifest.mjs'
import {inspectAuthenticode,acceptsReleaseSignature} from './installer-signature.mjs'
import {sealPreparedRelease} from './seal-release.mjs'
import {reserveBuildOutput} from './build-output.mjs'
import {generateCatalog,attachReleaseNotes} from '../scripts/changelog-catalog.mjs'
import {copyUpgrader,copyNotices,copyClientApp,appFiles} from './distribution-inputs.mjs'
const require=createRequire(import.meta.url)
const root=path.resolve(import.meta.dir,'..')
const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1]}
const stageArg=process.env.MANBO_OUTPUT
const policyPath=arg('--policy')
const policy=policyPath?JSON.parse(fs.readFileSync(policyPath,'utf8')):defaultPolicy
const version=arg('--version')||JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version
const fixture=isInstallerFixture(policy)
const dual=policy.enabled&&requiresAuthenticode(policy)
const forge=policy.productName.startsWith(BRAND_NAME)
if(!/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/.test(version))throw Error('Only numeric stable versions are supported')
if(!validDistributionPolicy(policy)||!fixture&&(!['production','ed25519'].includes(policy.mode)||policy.appId!=='cloud.manbo.agent'||policy.productName!==BRAND_NAME||policy.exeName!==LEGACY_IDENTITY||policy.artifactPrefix!=='Manbo-Agent'))throw Error('Installer policy identity invalid')
if(policy.enabled&&!validReleasePolicy(policy))throw Error('Enabled update policy lacks a valid trust anchor')
if(policy.enabled&&fixture&&isUpdateFixture(policy)&&!arg('--sign-key'))throw Error('Isolated enabled fixture requires its disposable Ed25519 key')
if(arg('--sign-key')&&!isUpdateFixture(policy))throw Error('Public-only production build: seal the prepared release separately, outside CI')
if(dual&&!process.env.CSC_LINK)throw Error('Dual-signature build requires a signing certificate; no unsigned fallback')
const stage=reserveBuildOutput(stageArg,'manbo-installer-',root)
const work=path.join(stage,'app-source'),release=path.join(stage,'release'),cache=path.join(stage,'tool-cache')
for(const p of [work,release,cache])fs.mkdirSync(p,{recursive:true})
const env={...process.env,TEMP:cache,TMP:cache,ELECTRON_BUILDER_CACHE:process.env.ELECTRON_BUILDER_CACHE||path.join(cache,'builder'),ELECTRON_CACHE:process.env.ELECTRON_CACHE||path.join(cache,'electron'),
  BUN_INSTALL_CACHE_DIR:process.env.BUN_INSTALL_CACHE_DIR||path.join(cache,'bun'),npm_config_cache:process.env.npm_config_cache||path.join(cache,'npm'),CSC_IDENTITY_AUTO_DISCOVERY:'false',ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES:'false'}
if(fixture)env.ELECTRON_BUILDER_OFFLINE='true'
if(!dual){for(const name of ['CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','CSC_NAME','CSC_FINGERPRINT'])delete env[name]}
const pFile=path.join(stage,'compiled-policy.json')
fs.writeFileSync(pFile,JSON.stringify(policy,null,2))
const bun=process.execPath
execFileSync(bun,['desktop/build.mjs','--installer-stage','--policy',pFile,'--version',version],{cwd:root,env,stdio:'inherit'})
copyClientApp(root,work)
const appPackage=JSON.parse(fs.readFileSync(path.join(work,'package.json'),'utf8'))
fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify({...appPackage,devDependencies:{electron:'45.8.2'}},null,2))
copyUpgrader(root,path.join(work,'node_modules'))
copyNotices(root,work)
const {UUID}=require('builder-util-runtime')
// Match the pinned electron-builder 26.18.1 NSIS UUIDv5 default exactly.
const guid=UUID.v5(policy.appId,UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'))
const iconPath=path.join(root,'desktop','assets','forge-icon.ico')
const config={
  appId:policy.appId,productName:policy.productName,executableName:policy.exeName,asar:false,npmRebuild:false,
  electronVersion:'45.8.2',electronDist:path.join(root,'node_modules','electron','dist'),
  directories:{app:work,output:release},
  files:appFiles.concat(['node_modules/**','assets/**','LICENSE','THIRD-PARTY-NOTICES.md','THIRD_PARTY_SOURCE.md','third_party/**']),
  win:{target:[{target:'nsis',arch:['x64']}],artifactName:artifactFor(policy.artifactPrefix,version),forceCodeSigning:dual,...(forge?{icon:iconPath}:{}),
    ...(dual?{signtoolOptions:{publisherName:policy.publisher,signingHashAlgorithms:['sha256']}}:{})},
  nsis:{guid,oneClick:false,perMachine:false,allowElevation:false,allowToChangeInstallationDirectory:true,deleteAppDataOnUninstall:false,
    ...(forge?{installerIcon:iconPath,uninstallerIcon:iconPath,installerHeaderIcon:iconPath}:{}),
    createDesktopShortcut:true,createStartMenuShortcut:true,shortcutName:policy.productName,runAfterFinish:true,
    artifactName:artifactFor(policy.artifactPrefix,version)},
  publish:[{provider:'generic',url:policy.enabled?policy.feed:'https://updates.invalid/manbo-agent/',useMultipleRangeRequest:false}]
}
const configPath=path.join(stage,'builder-config.json');fs.writeFileSync(configPath,JSON.stringify(config,null,2))
const cli=path.join(root,'node_modules','electron-builder','out','cli','cli.js')
const preload=[]
if(fixture){
  // The stock NSIS template caches the current installer in LOCALAPPDATA.
  // Copy only fixture templates and redirect the exact cache destination.
  const template=path.join(stage,'nsis-fixture-template')
  fs.cpSync(path.join(root,'node_modules','app-builder-lib','templates','nsis'),template,{recursive:true})
  const file=path.join(template,'include','installer.nsh'),source=fs.readFileSync(file,'utf8')
  const target=path.join(policy.fixtureRoot,'cache')
  if(!/^[A-Za-z]:[\\/]/.test(target)||/[$"'\r\n]/.test(target.replace(/\\/g,'')))throw Error('Fixture cache path invalid')
  const original='$LOCALAPPDATA\\'+'$'+'{APP_INSTALLER_STORE_FILE}'
  if(source.split(original).length!==2)throw Error('Fixture NSIS cache boundary changed')
  fs.writeFileSync(file,source.replace(original,target+'\\'+'$'+'{APP_INSTALLER_STORE_FILE}'))
  const hook=path.join(stage,'fixture-nsis-hook.cjs')
  fs.writeFileSync(hook,'require('+JSON.stringify(path.join(root,'node_modules','app-builder-lib','out','targets','nsis','nsisUtil.js'))+').nsisTemplatesDir='+JSON.stringify(template)+';')
  preload.push('-r',hook)
}
execFileSync('node.exe',[...preload,cli,'--projectDir',stage,'--config',configPath,'--win','nsis','--x64','--publish','never'],{cwd:stage,env,stdio:'inherit'})
const packed=path.join(release,'win-unpacked')
const updateConfig=load(fs.readFileSync(path.join(packed,'resources','app-update.yml'),'utf8'),{schema:JSON_SCHEMA})
if(updateConfig.updaterCacheDirName!==appPackage.name.toLowerCase()+'-updater'||!fs.existsSync(path.join(packed,policy.exeName+'.exe')))throw Error('Stable executable name or updater cache changed')
const latest=path.join(release,'latest.yml'),name=artifactFor(policy.artifactPrefix,version),installer=path.join(release,name),blockMap=installer+'.blockmap'
if(!fs.statSync(installer).isFile()||!fs.statSync(blockMap).isFile()||!fs.statSync(latest).isFile())throw Error('Installer artifacts incomplete')
const info=load(fs.readFileSync(latest,'utf8'),{schema:JSON_SCHEMA})
const f=info.files?.[0]
if(info.version!==version||f?.url!==name||f.size!==fs.statSync(installer).size||f.sha512!==await fileHash(installer))throw Error('Installer manifest digest mismatch')
if(policy.enabled){
  if(!acceptsReleaseSignature(policy,await inspectAuthenticode(installer,policy.mode==='fixture')))throw Error('Installer Authenticode status does not match compiled release mode')
  const maps=[{name:name+'.blockmap',sha512:bufferHash(fs.readFileSync(blockMap)),size:fs.statSync(blockMap).size}]
  const prior=arg('--prior')
  if(prior){
    const old=parseVerifiedLatest(fs.readFileSync(path.join(prior,'latest.yml')),policy)
    for(const item of Object.values(old.blockMaps)){
      const file=path.join(prior,item.name),bytes=fs.readFileSync(file)
      if(bytes.length!==item.size||bufferHash(bytes)!==item.sha512)throw Error('Prior blockmap was changed')
      if(!maps.some(m=>m.name===item.name)){
        if(maps.length>=12)break
        fs.copyFileSync(file,path.join(release,item.name));maps.push(item)
      }
    }
  }
  info.manboBlockMaps=maps
  info.manboTrust=releaseTrustFor(policy)
  attachReleaseNotes(info,generateCatalog())
  // Enabled production stages cannot accidentally expose latest.yml before
  // independent offline sealing. Only the draft is retained.
  fs.writeFileSync(path.join(release,'latest.unsigned.yml'),dump(info,{lineWidth:-1,noRefs:true}),{flag:'wx'})
  fs.unlinkSync(latest)
}
const manifest={}
for(const file of fs.readdirSync(release)){
  const p=path.join(release,file),st=fs.statSync(p)
  if(st.isFile())manifest[file]={bytes:st.size,sha512:await fileHash(p)}
}
fs.writeFileSync(path.join(stage,'installer-manifest.json'),JSON.stringify({version,policy:policy.mode,productName:policy.productName,appId:policy.appId,nsisGuid:guid,exeName:policy.exeName,updaterCacheDirName:updateConfig.updaterCacheDirName,updatesEnabled:policy.enabled,artifacts:manifest},null,2))
if(policy.enabled&&isUpdateFixture(policy))await sealPreparedRelease({stage,signKey:arg('--sign-key'),allowFixture:true})
console.log('Isolated installer stage: '+stage)
