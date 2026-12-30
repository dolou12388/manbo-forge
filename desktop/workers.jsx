import React,{useState,useRef,useEffect} from 'react'
import {RecordDetails,Unread,RecordJump,WorkerDiff} from './collaboration-details.jsx'
import {Discussion} from './discussion.jsx'
import {createPortal} from 'react-dom'
import {GitBranch,X} from 'lucide-react'

const integrations={unmerged:'未合并',pending:'等待确认',merged:'已合并至本地',unknown:'合并结果待核对',conflict:'合并冲突',undone:'已撤销合并'}
const reports={reported:'已报告',pending:'待报告',missing:'未报告',unknown:'报告待核对',failed:'无法完成',stopped:'已停止'}
const modes={independent:'独立实施',snapshot:'指定文件快照',shared:'直接修改',qa:'只读核验'}
const status={running:'执行中',completed:'已结束',failed:'失败',unknown:'待核对',stopped:'已停止'}
export function Workers({state,s,run,visit}){
  const [open,set]=useState(false)
  const rows=state.workers||[],members=(state.agentHomes||[]).filter(m=>m.projectId===s.projectId)
  const [draft,prepare]=useState(null)
  return <>
    {(rows.length>0||members.length>0)&&<button id="workers" className="workspace-link" title="项目实施" aria-label="项目实施" onClick={()=>set(true)}><GitBranch/><span>实施</span><Unread count={rows.filter(r=>r.unread).length}/></button>}
    <Discussion {...{state,s,run}} prepare={members.length&&!rows.some(r=>r.id===s.id)?r=>{prepare(r);set(true)}:null}/>
    {open&&createPortal(<Panel {...{state,s,run,rows,members,draft,visit}} close={()=>{set(false);prepare(null)}}/>,document.body)}
  </>
}
function Panel({state,s,run,rows,members,draft,visit,close}){
  const ref=useRef(null),request=useRef(crypto.randomUUID())
  const [limitRows,more]=useState(20)
  const [mode,setMode]=useState('independent'),[home,pick]=useState(members[0]?.homeId),[text,write]=useState(draft?.text||'')
  const [busy,wait]=useState(false),[error,fail]=useState(''),[review,choose]=useState('')
  function verify(row){
    setMode('qa');choose(row.id);fail('')
    pick((members.find(m=>m.homeId!==row.home)||members[0]).homeId)
    request.current=crypto.randomUUID()
    ref.current.querySelector('textarea')?.focus()
  }
  const reviews=new Map()
  for(const row of rows)if(row.review){
    if(!reviews.has(row.review))reviews.set(row.review,[])
    reviews.get(row.review).push(row)
  }
  const current=rows.find(r=>r.id===s.id)
  useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close()},[])
  async function launch(e){
    e.preventDefault()
    if(busy)return
    wait(true);fail('')
    if(await run('workerDispatch',{session:s.id,scope:state.rendererScope,request:request.current,home,mode,review,text,discussionId:mode!=='qa'?draft?.id:undefined},fail))close()
    wait(false)
  }
  async function go(id){if(await run('select',id,fail))close()}
  return <dialog className="member-editor discussion" ref={ref} onCancel={close} aria-labelledby="work-title">
    <header><h2 id="work-title">项目实施</h2><button className="icon-btn" aria-label="关闭" onClick={close}><X/></button></header>
    {current?<button onClick={()=>go(current.origin)}>返回派发会话</button>:members.length>0&&<form onSubmit={launch}>
      <fieldset disabled={busy}>
        <div className="discussion-bar">
          <select aria-label="执行成员" value={home} onChange={e=>pick(e.target.value)}>{members.map(m=><option key={m.id} value={m.homeId}>{m.name} · {m.model}</option>)}</select>
          <select aria-label="执行方式" value={mode} onChange={e=>setMode(e.target.value)}>{Object.entries(modes).filter(([key])=>key!=='snapshot').map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
        </div>
        {mode==='qa'&&<select required aria-label="核验对象" value={review} onChange={e=>choose(e.target.value)}><option value="">选择已结束的任务</option>{rows.filter(r=>r.mode!=='qa'&&!r.released&&r.processStatus==='completed').map(r=><option key={r.id} value={r.id}>{r.title} · {r.id.slice(-8)}</option>)}</select>}
        {draft&&mode!=='qa'&&<details><summary>查看讨论结论（不会自动发送）</summary><p>{draft.mail.at(-1)?.result}</p></details>}
        <textarea required rows={4} aria-label="实施任务" maxLength={4000} value={text} onChange={e=>write(e.target.value)} placeholder={mode==='qa'?'填写要核验的文件、接口和验收标准':'描述任务、接口约定和验收要求'}/>
        <div className="discussion-bar"><small>{mode==='independent'?'从当前提交创建独立工作树，不含未提交修改':mode==='qa'?'读取所选目录的当前文件':'共享未提交内容，同目录写入串行'}</small><button className="primary" disabled={!text.trim()}>派发</button></div>
      </fieldset>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <RecordJump rows={rows} more={more}/>
    {rows.slice(0,limitRows).map(r=><section className="discussion-run" key={r.id}>
      <div className="discussion-bar"><strong>{r.title}</strong><button data-visit={r.id} onClick={()=>{
        const task=state.tasks.find(t=>t.id===r.id)
        if(task){close();void visit(task)}else void go(r.id)
      }}>{r.pending?'查看审批':status[r.processStatus]} ›</button></div>
      <small>{r.mode==='git'?'Git 工作树':modes[r.mode]} · {r.changes} 项文件变更</small>
      {s.id!==r.origin&&<button onClick={()=>go(r.origin)}>派发会话 ›</button>}
      <RecordDetails kind="worker" row={r} {...{state,s,run}}>{detail=><>
        {detail.base&&<p>{detail.branch||'快照'} · {detail.base.slice(0,9)} · 基线 {Math.ceil(detail.bytes/1024)} KiB</p>}
        <p>{[...new Set(detail.files)].join('、')||'暂无已应用的文件变更'}{r.changes>detail.files.length?'（仅显示前 40 项）':''}</p>
        {r.mode==='git'&&!r.released&&r.processStatus!=='running'&&<WorkerDiff key={r.version} row={r} {...{state,s}}/>}
        <button onClick={()=>go(r.id)}>打开执行记录 ›</button>
      </>}</RecordDetails>
      {r.review&&<button onClick={()=>go(r.review)}>查看核验对象 ›</button>}
      {r.mode!=='qa'&&r.processStatus==='completed'&&<footer>
        {!r.released&&!current&&members.length>0&&!draft&&<button data-check={r.id} disabled={busy||!!text.trim()} onClick={()=>verify(r)}>只读核验</button>}
        {reviews.get(r.id)?.map(q=><button key={q.id} onClick={()=>go(q.id)}>{q.name} 核验 · {status[q.processStatus]} ›</button>)}
      </footer>}
      <small>{reports[r.reportStatus]||'未报告'} · {r.verificationStatus==='evidence'?'有命令回执，待核验':r.verificationStatus==='failed'?'命令失败':r.verificationStatus==='missing'?'缺少证据':'未验证'}{['git','snapshot'].includes(r.mode)?' · '+integrations[r.integrationStatus]:''}</small>
      {r.mode==='git'&&(r.released?<small>工作树已移除，分支保留</small>:s.id===r.origin&&<footer>
        <button data-space={r.id} disabled={busy||!!state.tasks.length} onClick={async()=>{
          wait(true);fail('');await run('workerSpace',{scope:state.rendererScope,session:s.id,id:r.id},fail);wait(false)
        }}>检查占用与清理</button>
      </footer>)}
      {!r.released&&['git','snapshot'].includes(r.mode)&&r.changes>0&&r.processStatus==='completed'&&['unmerged','conflict'].includes(r.integrationStatus)&&s.id===r.origin&&<footer>
        <button data-integrate={r.id} className="primary" disabled={busy||!!state.tasks.length} onClick={()=>{
          close()
          run('workerIntegrate',{id:r.id,scope:state.rendererScope,session:s.id})
        }}>预览并逐项确认合并</button>
      </footer>}
      {r.undoId&&s.id===r.origin&&<footer><button data-undo-merge={r.id} disabled={busy||!!state.tasks.length} onClick={()=>{
        close()
        run('undo',r.undoId)
      }}>预览并撤销合并</button></footer>}
    </section>)}
    {rows.length>limitRows&&<button onClick={()=>more(n=>n+20)}>加载更多任务</button>}
  </dialog>
}
