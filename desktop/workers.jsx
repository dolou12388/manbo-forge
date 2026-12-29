import React,{useState,useRef,useEffect} from 'react'
import {createPortal} from 'react-dom'
import {GitBranch,X} from 'lucide-react'

const modes={git:'独立工作树',shared:'共享目录',qa:'只读核验'}
const status={running:'执行中',completed:'已结束',failed:'失败',unknown:'待核对',stopped:'已停止'}
export function Workers({state,s,run}){
  const [open,set]=useState(false)
  const rows=state.workers||[],members=(state.agentHomes||[]).filter(m=>m.projectId===s.projectId)
  if(!rows.length&&!members.length)return null
  return <>
    <button id="workers" className="workspace-link" title="项目实施" aria-label="项目实施" onClick={()=>set(true)}><GitBranch/><span>实施</span></button>
    {open&&createPortal(<Panel {...{state,s,run,rows,members}} close={()=>set(false)}/>,document.body)}
  </>
}
function Panel({state,s,run,rows,members,close}){
  const ref=useRef(null),request=useRef(crypto.randomUUID())
  const [mode,setMode]=useState('git'),[home,pick]=useState(members[0]?.homeId),[text,write]=useState('')
  const [busy,wait]=useState(false),[error,fail]=useState(''),[review,choose]=useState('')
  const current=rows.find(r=>r.id===s.id)
  useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close()},[])
  async function launch(e){
    e.preventDefault()
    if(busy)return
    wait(true);fail('')
    if(await run('workerDispatch',{session:s.id,scope:state.rendererScope,request:request.current,home,mode,review,text},fail))close()
    wait(false)
  }
  async function go(id){if(await run('select',id,fail))close()}
  return <dialog className="member-editor discussion" ref={ref} onCancel={close} aria-labelledby="work-title">
    <header><h2 id="work-title">项目实施</h2><button className="icon-btn" aria-label="关闭" onClick={close}><X/></button></header>
    {current?<button onClick={()=>go(current.origin)}>返回派发会话</button>:members.length>0&&<form onSubmit={launch}>
      <fieldset disabled={busy}>
        <div className="discussion-bar">
          <select aria-label="执行成员" value={home} onChange={e=>pick(e.target.value)}>{members.map(m=><option key={m.id} value={m.homeId}>{m.name} · {m.model}</option>)}</select>
          <select aria-label="执行方式" value={mode} onChange={e=>setMode(e.target.value)}>{Object.entries(modes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
        </div>
        {mode==='qa'&&<select required aria-label="核验对象" value={review} onChange={e=>choose(e.target.value)}><option value="">选择已结束的任务</option>{rows.filter(r=>r.mode!=='qa'&&r.processStatus==='completed').map(r=><option key={r.id} value={r.id}>{r.title} · {(r.branch||r.id).slice(-8)}</option>)}</select>}
        <textarea required rows={4} aria-label="实施任务" maxLength={4000} value={text} onChange={e=>write(e.target.value)} placeholder="描述任务、接口约定和验收要求"/>
        <div className="discussion-bar"><small>{mode==='git'?'从当前提交创建 D 盘工作树，结束后保留':mode==='qa'?'读取所选目录的当前文件':'共享未提交内容，同目录写入串行'}</small><button className="primary" disabled={!text.trim()}>派发</button></div>
      </fieldset>
    </form>}
    {error&&<p role="alert">{error}</p>}
    {rows.map(r=><section className="discussion-run" key={r.id}>
      <div className="discussion-bar"><strong>{r.title}</strong><button onClick={()=>go(r.id)}>{r.pending?'待审批':status[r.processStatus]} ›</button></div>
      <small>{modes[r.mode]}{r.branch&&<> · {r.branch} · {r.base.slice(0,9)} · 基线 {Math.ceil(r.bytes/1024)} KB</>}</small>
      <p>{r.files.join('、')}</p>
      <small>{r.reportStatus==='reported'?'已报告':'未报告'} · {r.verificationStatus==='evidence'?'有命令回执，待核验':r.verificationStatus==='failed'?'命令失败':r.verificationStatus==='missing'?'缺少证据':'未验证'}{r.branch?' · 未合并':''}</small>
    </section>)}
  </dialog>
}
