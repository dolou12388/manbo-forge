import fs from 'node:fs/promises'
import path from 'node:path'
import {validReleasePolicy,isEd25519Mode,isUpdateFixture,requiresAuthenticode} from './release-policy.mjs'
import {rememberVerifiedRelease} from './update-floor.mjs'
import {parseVerifiedLatest,compareVersions,matchesUpdaterInfo,artifactFor} from './release-manifest.mjs'
import {releaseFetch,readBounded,createUpdateProxy} from './update-proxy.mjs'
import {verifyInstallerSignature,verifyReleaseArtifact,lockInstallerFile} from './installer-signature.mjs'

export function createUpdates({app,policy,notify=()=>{},canInstall=()=>true,beforeInstall=async()=>true,fixtureCache,send=fetch}){
  const enabled=app.isPackaged&&validReleasePolicy(policy)
  const trustMode=enabled?(isEd25519Mode(policy)?'ed25519':'authenticode'):'disabled'
  const targetTrustMode=()=>manifest?(isEd25519Mode(manifest.targetPolicy)?'ed25519':'authenticode'):undefined
  let status=enabled?'idle':'disabled',version,progress,manifest,updater,proxy,downloaded
  let message=enabled?(trustMode==='ed25519'?'临时更新模式：验证 Ed25519 发布签名及安装包完整性，尚无可信 Windows Authenticode 签名。':'可检查经双重签名验证的正式更新。'):'尚未配置可信正式发布源及签名，自动更新已禁用。'
  let events=[],cacheRoot,launchLock,finalMetrics,fixtureFailure,closed=false,checkController
  const failure=e=>{if(isUpdateFixture(policy))fixtureFailure=String(e?.message||e).replace(/https?:\/\/\S+/g,'[url]').slice(0,240)}
  const set=(s,m)=>{if(closed)return;status=s;message=m;notify()}
  const fail=m=>set('error',m)
  const currentVersion=String(app.getVersion())
  const view=()=>({status,version,currentVersion,progress,message,trustMode,targetTrustMode:targetTrustMode(),
    ...(!closed&&manifest&&manifest.version===version&&['available','downloading','ready'].includes(status)?{releaseNotes:manifest.releaseNotes}:{}),
    checkingAllowed:enabled&&!closed&&['idle','current','available','ready','error'].includes(status),
    downloadAllowed:enabled&&!closed&&status==='available',
    installAllowed:enabled&&!closed&&status==='ready'&&canInstall()})
  const closeProxy=()=>{if(proxy)finalMetrics={...proxy.metrics};try{proxy?.close()}catch{}proxy=null}
  // Lifecycle close must also abort the initial manifest fetch, before a
  // loopback proxy exists. A late response cannot create another proxy or
  // publish state after the application has requested shutdown.
  const close=()=>{closed=true;checkController?.abort();closeProxy()}
  const physical=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase()
  const fileIdentity=(a,b)=>a?.isFile()&&b?.isFile()&&a.nlink===1n&&b.nlink===1n&&a.dev===b.dev&&a.ino===b.ino&&a.birthtimeNs===b.birthtimeNs&&a.size===b.size
  const verified=async(file)=>{
    try{
      if(typeof file!=='string'||!cacheRoot)return false
      const root=path.resolve(cacheRoot),rel=path.relative(root,path.resolve(file))
      if(!rel||path.isAbsolute(rel)||rel.startsWith('..'))return false
      if(path.resolve(await fs.realpath(root)).toLowerCase()!==root.toLowerCase())return false
      let next=root
      for(const part of rel.split(path.sep)){next=path.join(next,part);if((await fs.lstat(next)).isSymbolicLink())return false}
      if(path.resolve(await fs.realpath(file)).toLowerCase()!==path.resolve(file).toLowerCase())return false
      const expected=path.join(await assertCache(),'pending',manifest.file.name)
      if(!physical(file,expected))return false
      const st=await fs.lstat(file)
      return st.isFile()&&st.nlink===1&&await verifyReleaseArtifact(manifest,file,st.size)
    }catch{return false}
  }
  const log=(kind,text)=>{const s=String(text);if(/differential|blockmap|fallback|range/i.test(s))events.push({kind,category:/fallback/i.test(s)?'fallback':/differential/i.test(s)?'differential':'blockmap'})}
  const contained=async(base,target)=>{
    const root=path.resolve(base),out=path.resolve(target),rel=path.relative(root,out)
    if(!rel||path.isAbsolute(rel)||rel.startsWith('..'))return false
    if(path.resolve(await fs.realpath(root)).toLowerCase()!==root.toLowerCase())return false
    let next=root
    for(const part of rel.split(path.sep)){
      next=path.join(next,part)
      try{if((await fs.lstat(next)).isSymbolicLink())return false}catch(e){if(e.code!=='ENOENT')throw e}
    }
    try{if(path.resolve(await fs.realpath(out)).toLowerCase()!==out.toLowerCase())return false}catch(e){if(e.code!=='ENOENT')throw e}
    return true
  }
  async function assertCache(){
    const helper=await updater.getOrCreateDownloadHelper()
    const expected=path.join(cacheRoot,(isUpdateFixture(policy)?'manbo-agent-fixture-'+policy.appId.split('.').at(-1):'manbo-agent')+'-updater')
    if(path.resolve(helper.cacheDir).toLowerCase()!==path.resolve(expected).toLowerCase()||
      !await contained(cacheRoot,expected)||!await contained(cacheRoot,path.join(expected,'pending')))throw Error('更新缓存路径无效')
    return expected
  }
  async function secureCache(){
    const expected=await assertCache()
    // The library otherwise prefers a locally persisted, unverified gzip
    // blockmap. Use only the old version named in this signed release.
    const map=path.join(expected,'current.blockmap')
    if(!await contained(cacheRoot,map))throw Error('差分缓存路径无效')
    try{const st=await fs.lstat(map);if(!st.isFile())throw Error('差分缓存异常');await fs.unlink(map)}catch(e){if(e.code!=='ENOENT')throw e}
    const old=path.join(expected,'installer.exe'),oldMap=artifactFor(policy.artifactPrefix,currentVersion)+'.blockmap'
    // A preview cache never proves the old unsigned installer. Only the
    // current full policy can authenticate a differential base. This also
    // forces preview-to-full migration to download the complete new package.
    updater.disableDifferentialDownload=!requiresAuthenticode(policy)||!Object.hasOwn(manifest.blockMaps,oldMap)||!await contained(cacheRoot,old)||!await verifyInstallerSignature(policy,old)
  }
  async function setup(){
    // Dynamic import occurs only with a compiled enabled policy. Legacy raw
    // builds/unsigned candidates do not load the external update library.
    const mod=await import('electron-updater')
    const NsisUpdater=mod.NsisUpdater||mod.default?.NsisUpdater
    if(!NsisUpdater)throw Error('更新运行库不可用')
    const cache=isUpdateFixture(policy)?fixtureCache:(process.env.LOCALAPPDATA||path.join(app.getPath('home'),'AppData','Local'))
    cacheRoot=cache
    await fs.mkdir(cache,{recursive:true})
    const adapter={whenReady:()=>app.whenReady(),get version(){return app.getVersion()},get name(){return app.getName()},
      get isPackaged(){return app.isPackaged},get appUpdateConfigPath(){return path.join(process.resourcesPath,'app-update.yml')},
      get userDataPath(){return app.getPath('userData')},get baseCachePath(){return cache},
      quit:()=>app.quit(),relaunch:()=>app.relaunch(),onQuit:handler=>app.once('quit',(_e,code)=>handler(code))}
    // v6.8.12 custom app-adapter constructor disables its HTTP executor.
    // Construct with Electron's real executor first, then supply the isolated
    // adapter/cache path before creating the generic provider.
    updater=new NsisUpdater()
    updater.app=adapter
    updater.setFeedURL({provider:'generic',url:proxy.url,useMultipleRangeRequest:false})
    updater.logger={info:m=>log('info',m),warn:m=>log('warn',m),error:m=>log('error',m),debug:m=>log('debug',m)}
    updater.autoDownload=false
    updater.autoInstallOnAppQuit=false
    updater.allowPrerelease=false
    updater.allowDowngrade=false
    updater.disableWebInstaller=true
    updater.installDirectory=path.dirname(process.execPath)
    // The library may skip this callback when the current config has no
    // publisherName. The final independent verification is always required.
    updater.verifyUpdateCodeSignature=async(_names,file)=>{
      try{
        const st=await fs.lstat(file)
        return st.isFile()&&st.nlink===1&&await verifyReleaseArtifact(manifest,file,st.size)?null:'安装包发布校验或签名不匹配'
      }catch{return '安装包发布校验或签名不匹配'}
    }
    updater.on('error',()=>{
      if(status==='installing'){
        launchLock?.release();launchLock=null
        fail('安装程序未能启动。请保留旧版本并重新检查更新。')
      }
    })
    updater.on('download-progress',p=>{if(!closed&&status==='downloading'&&Number.isFinite(p?.percent)){progress=Math.max(0,Math.min(100,p.percent));notify()}})
  }
  async function check(){
    if(!view().checkingAllowed)throw Error('当前无法检查更新')
    const controller=new AbortController();checkController=controller
    const stillOpen=()=>{controller.signal.throwIfAborted();if(closed)throw Error('应用正在退出')}
    closeProxy();version=undefined;progress=undefined;manifest=null;downloaded=null;updater=null;events=[];finalMetrics=undefined;fixtureFailure=undefined
    set('checking','正在检查签名发布清单…')
    try{
      const raw=await readBounded(await releaseFetch(policy,'latest.yml',{send,signal:controller.signal}),65536)
      stillOpen()
      const checked=parseVerifiedLatest(raw,policy)
      await rememberVerifiedRelease(app.getPath('userData'),raw,checked,currentVersion)
      stillOpen()
      if(compareVersions(checked.version,currentVersion)<=0){set('current','当前版本已是最新版本。');return}
      manifest=checked;version=checked.version
      const created=await createUpdateProxy(policy,raw,checked,{send})
      if(closed||controller.signal.aborted){created.close();return}
      proxy=created
      await setup()
      stillOpen()
      await assertCache()
      stillOpen()
      const info=await updater.checkForUpdates()
      stillOpen()
      if(!matchesUpdaterInfo(manifest,info?.updateInfo)||info?.isUpdateAvailable===false)throw Error('待下载版本与签名清单不同')
      set('available',targetTrustMode()==='ed25519'?'发现经 Ed25519 签名的临时更新；安装包无可信 Windows Authenticode 签名。':'发现经签名的正式更新，可下载并核对双重签名。')
    }catch(e){if(closed)return;failure(e);closeProxy();manifest=null;version=undefined;fail('更新检查未通过：无法读取或验证签名发布清单。现有版本不受影响。')}
    finally{if(checkController===controller)checkController=undefined}
  }
  async function download(){
    if(!view().downloadAllowed||!updater||!manifest)throw Error('没有可下载的已验证更新')
    progress=0;set('downloading',targetTrustMode()==='ed25519'?'正在完整下载临时更新并校验发布签名及文件完整性。':'正在下载更新并验证发布签名及 Windows 安装包签名。')
    try{
      await secureCache()
      const paths=await updater.downloadUpdate()
      if(!Array.isArray(paths)||paths.length!==1||!await verified(paths[0]))throw Error('安装包签名或校验不匹配')
      downloaded=paths[0];progress=100
      set('ready',targetTrustMode()==='ed25519'?'Ed25519 发布签名及完整性已验证；Windows 安装包未签名，请确认后安装。':'安装包已完成双重签名和完整性验证，确认后可重启安装。')
    }catch(e){failure(e);downloaded=null;progress=undefined;fail('更新下载或签名校验失败。已阻止安装，当前版本保留。')}
  }
  async function install(){
    if(!view().installAllowed||!downloaded||!updater||!manifest)throw Error('请先结束当前任务并下载可信更新')
    const file=downloaded
    set('installing','正在再次锁定并验证待安装文件…')
    try{
      if(!updater.installerPath||!physical(file,updater.installerPath))throw Error('安装包启动路径不匹配')
      const before=await fs.lstat(file,{bigint:true})
      if(!before.isFile()||before.nlink!==1n)throw Error('安装包文件身份无效')
      launchLock=await lockInstallerFile(file)
      const locked=await fs.lstat(file,{bigint:true})
      if(!fileIdentity(before,locked)||!launchLock.alive()||!await verified(file)||!launchLock.alive())throw Error('校验失败')
      if(!canInstall()||!await beforeInstall()||!canInstall()||!launchLock.alive())throw Error('当前有未保存或未完成任务')
      if(!fileIdentity(locked,await fs.lstat(file,{bigint:true}))||!physical(file,updater.installerPath)||!launchLock.alive())throw Error('安装包启动身份变更')
      set('installing','已确认安装更新，正在启动安装程序。')
      closeProxy()
      updater.quitAndInstall(true,true)
      return status==='installing'
    }catch(e){
      failure(e);launchLock?.release();launchLock=null
      downloaded=null;fail('未能安全启动安装。已阻止安装，当前版本保留。')
      return false
    }
  }
  return {view,check,download,install,close,evidence:()=>({status,version,metrics:proxy?{...proxy.metrics}:finalMetrics||null,events:events.slice(),downloaded,...(isUpdateFixture(policy)?{failure:fixtureFailure}:{})})}
}
