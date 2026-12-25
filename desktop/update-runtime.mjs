import fs from 'node:fs/promises'
import path from 'node:path'
import {validReleasePolicy} from './release-policy.mjs'
import {parseVerifiedLatest,compareVersions,matchesUpdaterInfo,installerMatches,artifactFor} from './release-manifest.mjs'
import {releaseFetch,readBounded,createUpdateProxy} from './update-proxy.mjs'
import {verifyInstallerSignature,lockInstallerFile} from './installer-signature.mjs'

export function createUpdates({app,policy,notify=()=>{},canInstall=()=>true,beforeInstall=async()=>true,fixtureCache,send=fetch}){
  const enabled=app.isPackaged&&validReleasePolicy(policy)
  let status=enabled?'idle':'disabled',version,progress,manifest,updater,proxy,downloaded
  let message=enabled?'可检查经过签名验证的正式更新。':'尚未配置可信正式发布源及签名，自动更新已禁用。'
  let events=[],cacheRoot,launchLock,finalMetrics,fixtureFailure
  const failure=e=>{if(policy.mode==='fixture')fixtureFailure=String(e?.message||e).replace(/https?:\/\/\S+/g,'[url]').slice(0,240)}
  const set=(s,m)=>{status=s;message=m;notify()}
  const fail=m=>set('error',m)
  const currentVersion=String(app.getVersion())
  const view=()=>({status,version,currentVersion,progress,message,
    checkingAllowed:enabled&&['idle','current','available','ready','error'].includes(status),
    downloadAllowed:enabled&&status==='available',
    installAllowed:enabled&&status==='ready'&&canInstall()})
  const close=()=>{if(proxy)finalMetrics={...proxy.metrics};try{proxy?.close()}catch{}proxy=null}
  const verified=async(file)=>{
    try{
      if(typeof file!=='string'||!cacheRoot)return false
      const root=path.resolve(cacheRoot),rel=path.relative(root,path.resolve(file))
      if(!rel||path.isAbsolute(rel)||rel.startsWith('..'))return false
      if(path.resolve(await fs.realpath(root)).toLowerCase()!==root.toLowerCase())return false
      let next=root
      for(const part of rel.split(path.sep)){next=path.join(next,part);if((await fs.lstat(next)).isSymbolicLink())return false}
      if(path.resolve(await fs.realpath(file)).toLowerCase()!==path.resolve(file).toLowerCase())return false
      const st=await fs.lstat(file);return st.isFile()&&await installerMatches(manifest,file,st.size)&&await verifyInstallerSignature(policy,file)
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
    const expected=path.join(cacheRoot,(policy.mode==='fixture'?'manbo-agent-fixture-'+policy.appId.split('.').at(-1):'manbo-agent')+'-updater')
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
    updater.disableDifferentialDownload=!Object.hasOwn(manifest.blockMaps,oldMap)||!await contained(cacheRoot,old)||!await verifyInstallerSignature(policy,old)
  }
  async function setup(){
    // Dynamic import occurs only with a compiled enabled policy. Legacy raw
    // builds/unsigned candidates do not load the external update library.
    const mod=await import('electron-updater')
    const NsisUpdater=mod.NsisUpdater||mod.default?.NsisUpdater
    if(!NsisUpdater)throw Error('更新运行库不可用')
    const cache=policy.mode==='fixture'?fixtureCache:(process.env.LOCALAPPDATA||path.join(app.getPath('home'),'AppData','Local'))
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
    updater.verifyUpdateCodeSignature=async(_names,file)=>await verifyInstallerSignature(policy,file)?null:'安装包签名不可信'
    updater.on('error',()=>{
      if(status==='installing'){
        launchLock?.release();launchLock=null
        fail('安装程序未能启动。请保留旧版本并重新检查更新。')
      }
    })
    updater.on('download-progress',p=>{if(status==='downloading'&&Number.isFinite(p?.percent)){progress=Math.max(0,Math.min(100,p.percent));notify()}})
  }
  async function check(){
    if(!view().checkingAllowed)throw Error('当前无法检查更新')
    close();version=undefined;progress=undefined;manifest=null;downloaded=null;updater=null;events=[];finalMetrics=undefined;fixtureFailure=undefined
    set('checking','正在检查签名发布清单…')
    try{
      const raw=await readBounded(await releaseFetch(policy,'latest.yml',{send}),65536)
      const checked=parseVerifiedLatest(raw,policy)
      if(compareVersions(checked.version,currentVersion)<=0){set('current','当前版本已是最新版本。');return}
      manifest=checked;version=checked.version
      proxy=await createUpdateProxy(policy,raw,checked,{send})
      await setup()
      await assertCache()
      const info=await updater.checkForUpdates()
      if(!matchesUpdaterInfo(manifest,info?.updateInfo)||info?.isUpdateAvailable===false)throw Error('待下载版本与签名清单不同')
      set('available','发现已签名的更新，可下载并核对安装包。')
    }catch(e){failure(e);close();manifest=null;version=undefined;fail('更新检查未通过：无法读取或验证签名发布清单。现有版本不受影响。')}
  }
  async function download(){
    if(!view().downloadAllowed||!updater||!manifest)throw Error('没有可下载的已验证更新')
    progress=0;set('downloading','正在下载更新并验证文件及安装包签名…')
    try{
      await secureCache()
      const paths=await updater.downloadUpdate()
      if(!Array.isArray(paths)||paths.length!==1||!await verified(paths[0]))throw Error('安装包签名或校验不匹配')
      downloaded=paths[0];progress=100
      set('ready','安装包已完成签名与完整性验证。确认后重启安装。')
    }catch(e){failure(e);downloaded=null;progress=undefined;fail('更新下载或签名校验失败。已阻止安装，当前版本保留。')}
  }
  async function install(){
    if(!view().installAllowed||!downloaded||!updater||!manifest)throw Error('请先结束当前任务并下载可信更新')
    const file=downloaded
    set('installing','正在再次锁定并验证待安装文件…')
    try{
      launchLock=await lockInstallerFile(file)
      if(!launchLock.alive()||!await verified(file)||!launchLock.alive())throw Error('校验失败')
      if(!canInstall()||!await beforeInstall()||!canInstall()||!launchLock.alive())throw Error('当前有未保存或未完成任务')
      set('installing','已确认安装更新，正在启动安装程序。')
      close()
      updater.quitAndInstall(true,true)
      return status==='installing'
    }catch(e){
      failure(e);launchLock?.release();launchLock=null
      downloaded=null;fail('未能安全启动安装。已阻止安装，当前版本保留。')
      return false
    }
  }
  return {view,check,download,install,close,evidence:()=>({status,version,metrics:proxy?{...proxy.metrics}:finalMetrics||null,events:events.slice(),downloaded,...(policy.mode==='fixture'?{failure:fixtureFailure}:{})})}
}
