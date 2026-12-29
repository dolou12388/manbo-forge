import React,{useLayoutEffect,useRef,useState} from 'react'
import {ChevronDown,X} from 'lucide-react'
import catalog from './changelog-data.json'
import {compareNoteVersions,releaseVersion,signedNoteLines} from './changelog-format.mjs'
import {updateBadge} from './update-badge.mjs'

export function ReleaseLog({updates,currentTrigger,openedFrom,close}){
  const modal=useRef(null),closeBtn=useRef(null)
  const current=releaseVersion(updates.currentVersion)?updates.currentVersion:null
  const incoming=updateBadge(updates)?updates.version:null
  const [selection,select]=useState(openedFrom?.id==='update-notes-open'&&incoming?incoming:current)
  const all=[]
  if(incoming){
    // These lines cross IPC only from parseVerifiedLatest. Do not substitute
    // a local draft, other release, or electron-updater display metadata.
    const lines=Array.isArray(updates.releaseNotes)&&updates.releaseNotes.length<=8&&updates.releaseNotes.every(x=>typeof x==='string')?
      signedNoteLines(incoming,updates.releaseNotes.join('\n')):[]
    all.push({version:incoming,caption:'可用更新',lines})
  }
  if(current)all.push({version:current,caption:'当前版本',lines:catalog.find(r=>r.version===current)?.lines||[]})
  for(const r of catalog){
    if(r.published&&current&&compareNoteVersions(r.version,current)<0)all.push({...r,caption:r.title})
  }
  useLayoutEffect(()=>{
    const d=modal.current;d.showModal();closeBtn.current?.focus({preventScroll:true})
    return ()=>{d.close();queueMicrotask(()=>{(openedFrom?.isConnected?openedFrom:currentTrigger.current)?.focus({preventScroll:true})})}
  },[])
  const selected=selection===''?'':all.some(r=>r.version===selection)?selection:current
  function keyboard(e){
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
    if(e.key!=='Tab')return
    const buttons=Array.from(modal.current.querySelectorAll('button'))
    const first=buttons[0],last=buttons.at(-1)
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
  }
  return <dialog ref={modal} className="release-log" aria-labelledby="release-log-title"
    onCancel={e=>{e.preventDefault();e.stopPropagation();close()}} onKeyDown={keyboard}>
    <header><h2 id="release-log-title">更新日志</h2><button ref={closeBtn} id="release-log-close" className="log-close" type="button" onClick={close} aria-label="关闭更新日志"><X aria-hidden="true"/></button></header>
    <div className="release-log-list">
      {!all.length&&<p className="release-empty">暂无版本记录</p>}
      {all.map(r=>{
        const summaryOnly=!r.caption||r.caption===r.lines[0]&&r.lines.length===1
        const active=selected===r.version,panel='edition-'+r.version.replaceAll('.','-')
        const header=<><strong>v{r.version}</strong><span>{r.caption}</span></>
        return <section className="release-edition" key={r.version} data-version={r.version}>
          {summaryOnly?<div className="edition-title">{header}</div>:
            <button type="button" className="edition-title" aria-expanded={active} aria-controls={active?panel:undefined} onClick={()=>select(active?'':r.version)}>
              {header}<ChevronDown aria-hidden="true" className={active?'opened':''}/>
            </button>}
          {!summaryOnly&&active&&<div id={panel} className="edition-body">{r.lines.length?
            <ul>{r.lines.map((line,i)=><li key={i}>{line}</li>)}</ul>:<p className="release-empty">此版本暂无更新说明。</p>}</div>}
        </section>})}
    </div>
  </dialog>
}
