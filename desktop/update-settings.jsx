import React,{useEffect,useRef,useState} from 'react'
import {FORGE_NAME} from './forge-brand.jsx'
import {RefreshCw,Download,CheckCircle2,Clock3,AlertCircle,LoaderCircle} from 'lucide-react'

const titles={disabled:'自动更新暂不可用',idle:'尚未检查更新',checking:'正在检查更新',current:'已是最新版本',available:'有可用更新',downloading:'正在下载更新',ready:'更新已准备就绪',error:'更新未完成'}
const defaultMessages={
  disabled:'正式签名更新发布尚未配置。',
  idle:'检查是否发布了新版本。',
  checking:'正在检查正式发布版本，请稍候。',
  current:'当前安装的是最新正式版本。',
  available:'可下载新版安装程序。',
  downloading:'下载完成后还需通过安全校验。',
  ready:'更新已准备好，确认后才会退出应用并开始安装。',
  error:'检查或准备更新失败，请稍后重试。'
}
const readableVersion=v=>typeof v==='string'&&/^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,64})?$/.test(v)?'v'+v.replace(/^v/,''):'未记录'

export function UpdateSettings({state,run}){
  const u=state.updates||{},status=Object.hasOwn(titles,u.status)?u.status:'disabled'
  const temporary=status!=='disabled'&&u.trustMode==='ed25519'
  const migrating=temporary&&u.targetTrustMode==='authenticode'
  const version=readableVersion(u.version),current=readableVersion(u.currentVersion)
  const blocked=!!(state.busy||state.awaiting||state.approval||state.tasks?.length)
  const [pending,setPending]=useState(false),[confirm,setConfirm]=useState(false),inFlight=useRef(false)
  const canInstall=status==='ready'&&u.installAllowed===true&&!blocked
  useEffect(()=>{setConfirm(false)},[status,version,canInstall,u.trustMode,u.targetTrustMode])
  const check=()=>perform('updateCheck',u.checkingAllowed===true&&status!=='disabled')
  const download=()=>perform('updateDownload',u.downloadAllowed===true&&status==='available')
  async function perform(action,allowed){
    if(!allowed||inFlight.current)return
    inFlight.current=true;setPending(true);setConfirm(false)
    try{await run(action)}finally{inFlight.current=false;setPending(false)}
  }
  const StatusIcon=['checking','downloading'].includes(status)?LoaderCircle:status==='ready'||status==='current'?CheckCircle2:status==='disabled'||status==='error'?AlertCircle:Clock3
  const message=typeof u.message==='string'&&u.message.trim()?u.message:defaultMessages[status]
  const progress=typeof u.progress==='number'&&Number.isFinite(u.progress)?Math.max(0,Math.min(100,Math.round(u.progress))):null
  return <section className="update-settings" aria-label="版本与更新">
    <h1>版本与更新</h1>
    <div className="pref-row"><div>{FORGE_NAME}</div><span className="update-version" id="current-version">{current}</span></div>
    {temporary&&<div className="update-status" id="update-trust-notice" role="note">
      <div className="update-status-title"><AlertCircle aria-hidden="true"/><strong>临时更新信任模式 · Ed25519</strong></div>
      <p>使用固定公钥验证发布清单签名与安装包完整性；临时更新尚不具备可信 Windows Authenticode 签名保障。请勿关闭系统防护。</p>
      {migrating&&<p id="update-trust-migration">此版本将切换到双重签名验证模式，目标安装包必须通过 Ed25519 发布签名、完整性与可信 Authenticode 验证，失败不会回退到临时模式。</p>}
    </div>}
    <div className="update-status" role="status" aria-live="polite">
      <div className="update-status-title">
        <StatusIcon aria-hidden="true" className={['checking','downloading'].includes(status)?'spin':''}/><strong>{titles[status]}</strong>
        {['available','downloading','ready'].includes(status)&&version!=='未记录'&&<span className="update-version">{version}</span>}
      </div>
      <p>{message}</p>
      {status==='downloading'&&<div className="update-progress"><progress max="100" {...(progress!==null?{value:progress}:{})} aria-label="更新下载进度"/>{progress!==null&&<span>{progress}%</span>}</div>}
    </div>
    {status!=='disabled'&&<div className="update-actions">
      <button type="button" id="update-check" disabled={pending||!u.checkingAllowed} onClick={check}><RefreshCw aria-hidden="true"/>检查更新</button>
      {status==='available'&&<button type="button" id="update-download" className="primary" disabled={pending||!u.downloadAllowed} onClick={download}><Download aria-hidden="true"/>下载并准备更新</button>}
      {status==='ready'&&<button type="button" id="update-install" className="primary" disabled={pending||!canInstall||confirm} onClick={()=>setConfirm(true)}>重启并安装</button>}
    </div>}
    {status==='ready'&&!canInstall&&<p className="update-note">当前不能重启安装。请结束运行中的任务、完成审批或其他正在进行的操作后重试。</p>}
    {canInstall&&confirm&&<div className="update-confirm" role="group" aria-label="确认重启安装">
      <strong>现在退出应用并安装{version==='未记录'?'更新':' '+version}？</strong>
      <p>应用将关闭并启动新版安装程序。请先确认工作已保存。</p>
      {temporary&&<p id="update-trust-confirm">{migrating?'已验证发布清单签名、安装包完整性及可信 Windows Authenticode。安装后启用双重签名验证，不再接受临时模式更新。':'已验证 Ed25519 发布清单签名与安装包完整性，但未验证可信 Windows Authenticode 签名。请确认你接受这项临时限制；不要绕过系统安全警告。'}</p>}
      <div className="update-actions">
        <button type="button" id="update-cancel" onClick={()=>setConfirm(false)}>取消</button>
        <button type="button" id="update-install-confirm" className="primary" disabled={pending||!canInstall} onClick={()=>perform('updateInstall',canInstall)}>{temporary&&!migrating?'接受临时限制并安装':'确认重启并安装'}</button>
      </div>
    </div>}
    <p className="update-note">{status==='disabled'?'当前没有启用可信更新策略。':temporary?'临时模式使用完整安装包下载，安装前须明确确认。':'只安装通过发布签名、完整性与可信 Authenticode 验证的正式更新。'}不会在未确认时重启应用。</p>
  </section>
}
