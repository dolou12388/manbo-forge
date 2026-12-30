import React,{useEffect,useState} from 'react'
import {flushClickDiagnosticBeforeStop} from './click-diagnostic-renderer.mjs'

export function ClickDiagnosticSettings({scope}){
  const bridge=window.manbo?.clickDiagnostics
  const [status,setStatus]=useState(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  useEffect(()=>{
    if(!bridge||!scope)return
    let live=true,changed=false
    const off=bridge.subscribe(s=>{if(s?.scope===scope){changed=true;if(live)setStatus(s)}})
    void bridge.status(scope).then(s=>{if(live&&!changed&&s?.scope===scope)setStatus(s)}).catch(()=>{})
    return()=>{live=false;off?.()}
  },[bridge,scope])
  if(!bridge||!status)return null
  async function control(action){
    if(busy)return
    setBusy(true);setNotice('')
    try{
      if(action==='stop')await Promise.race([flushClickDiagnosticBeforeStop(),new Promise(resolve=>setTimeout(resolve,400))])
      const result=await bridge[action](scope)
      if(result?.error)setNotice(result.error)
      else if(action==='export')setNotice(result?.saved?'已保存诊断报告':result?.cancelled?'':'未保存诊断报告')
      else setStatus(result)
    }catch{setNotice('诊断操作失败，请重试')}
    finally{setBusy(false)}
  }
  return <div className="pref-row pref-setting-row" id="click-diagnostic">
    <div className="pref-setting-info"><strong>交互诊断{status.active?' · 记录中':status.expired?' · 已到期':''}</strong><small>仅本机内存记录布局和事件计数，不记录输入或聊天。故障时按 Ctrl+Shift+F12 标记；两小时自动停止，手动导出后再关闭应用。</small>{notice&&<small role="status">{notice}</small>}</div>
    <div className="chat-directory-actions"><button id="click-diagnostic-toggle" type="button" disabled={busy} onClick={()=>control(status.active?'stop':'start')}>{status.active?'停止记录':status.available?'开始新记录':'开始记录'}</button><button id="click-diagnostic-export" type="button" disabled={busy||status.active||!status.available} onClick={()=>control('export')}>导出</button></div>
  </div>
}
