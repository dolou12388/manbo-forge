import React,{useState,useEffect,useRef} from 'react'
import {RecordDetails,Unread,RecordJump} from './collaboration-details.jsx'
import {createPortal} from 'react-dom'
import {MessagesSquare,X} from 'lucide-react'

const labels={running:'讨论中',paused:'已暂停',completed:'已完成',stopped:'已停止',unknown:'待核对',queued:'已排队',claimed:'已预留',submitted:'等待启动确认',started:'已启动',answered:'已答复',cancelled:'已取消'}
const steps={prepare:'提问',question:'答复',reply:'汇总',handoff:'接手'}
const open=r=>['running','paused'].includes(r.state)
export function Discussion({state,s,run,prepare}){
  const [show,set]=useState(false)
  const rows=state.discussions||[],count=rows.filter(open).length
  const others=(state.agentHomes||[]).filter(a=>a.projectId===s.projectId&&a.id!==s.agentId)
  if(!rows.length&&(!s.agentId||!others.length))return null
  return <>
    <button id="discussion" className="workspace-link" title="项目讨论" aria-label="项目讨论" onClick={()=>set(true)}><MessagesSquare/><span>讨论{count?' · '+count:''}</span><Unread count={rows.filter(r=>r.unread).length}/></button>
    {show&&createPortal(<Panel {...{rows,state,s,run,others,prepare}} close={()=>set(false)}/>,document.body)}
  </>
}
function Panel({rows,state,s,run,others,prepare,close}){
  const ref=useRef(null),request=useRef(crypto.randomUUID())
  const [limitRows,more]=useState(20)
  const [kind,mode]=useState('ask'),[targets,pick]=useState([]),[text,write]=useState('')
  const [busy,wait]=useState(false),[error,fail]=useState('')
  useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close()},[])
  const limit=kind==='handoff'?1:2
  const calls=kind==='handoff'?2:targets.length+2
  async function send(action,id){
    if(busy)return
    wait(true);fail('')
    const ok=await run('discussion',{scope:state.rendererScope,session:s.id,action,id,...(action==='create'?{request:request.current,targets,kind,text}:{})},fail)
    if(ok&&action==='create'){write('');pick([]);request.current=crypto.randomUUID()}
    wait(false)
  }
  function change(){request.current=crypto.randomUUID();fail('')}
  return <dialog ref={ref} onCancel={close} className="member-editor discussion" aria-labelledby="discussion-title">
    <header><h2 id="discussion-title">项目讨论</h2><button className="icon-btn" aria-label="关闭" onClick={close}><X/></button></header>
    {s.agentId&&others.length>0&&<form onSubmit={e=>{e.preventDefault();if(text.trim()&&targets.length)send('create')}}>
      <fieldset disabled={busy}>
        <div className="discussion-bar"><strong>{state.member.name}</strong><select aria-label="协同方式" value={kind} onChange={e=>{change();mode(e.target.value);pick([])}}>
          <option value="ask">请同伴答复</option><option value="handoff">交接协调</option>
        </select></div>
        {others.map(a=>{
          const selected=targets.find(id=>state.sessions.some(t=>t.id===id&&t.agentId===a.id))
          return <div className="discussion-person" key={a.id}>
            <label className="member-check"><input type="checkbox" checked={!!selected} disabled={!selected&&targets.length>=limit} onChange={e=>{change();pick(e.target.checked?[...targets,a.homeId]:targets.filter(t=>t!==selected))}}/><span>{a.name}</span></label>
            {selected&&<select aria-label={a.name+'的收件会话'} value={selected} onChange={e=>{change();pick(targets.map(t=>t===selected?e.target.value:t))}}>
              {state.sessions.filter(t=>t.agentId===a.id&&!t.archived).map(t=><option key={t.id} value={t.id}>{t.id===a.homeId?'主会话':t.title}</option>)}</select>}
          </div>
        })}
        <textarea rows={3} maxLength={2400} aria-label="讨论任务" value={text} placeholder="写下要共享的问题或交接任务" onChange={e=>{change();write(e.target.value)}}/>
        <small>仅共享本次讨论，不读取私聊或文件。{kind==='handoff'?'由接手方协调本次任务。':''}</small>
        <div className="discussion-bar"><small>{targets.length?'最多 '+calls+' 次模型请求 · '+calls*32+'K 本地预算':'选择 '+(limit===2?'1–2':'1')+' 位成员'}</small>
          <button className="primary" disabled={!targets.length||!text.trim()}>开始讨论</button></div>
      </fieldset>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <RecordJump rows={rows} more={more}/>
    {rows.slice(0,limitRows).map(r=><div key={r.id} className="discussion-run">
        <div className="discussion-bar"><strong>{labels[r.state]}</strong><small>{r.coordinator} 协调 · {new Date(r.created).toLocaleString('zh-CN')}</small></div>
        <p>{r.title}</p>
        <small>{r.answered}/{r.total} 步已答复</small>
        {r.origin!==s.id&&<button onClick={async()=>{if(await run('select',r.origin))close()}}>发起会话 ›</button>}
        <RecordDetails kind="discussion" row={r} {...{state,s,run}}>{detail=><>
        {detail.text!==r.title&&<p>{detail.text}</p>}
        {detail.mail.map(d=><div className="discussion-message" key={d.id}>
          <div className="discussion-bar"><button type="button" disabled={!state.sessions.some(t=>t.id===d.to&&!t.archived)} onClick={async()=>{if(await run('select',d.to))close()}}>{detail.people.find(p=>p.session===d.to)?.name} · {steps[d.kind]}</button>
          <small>{d.state==='started'&&d.progress||labels[d.state]}</small></div>
          {d.result&&<p>{d.result}</p>}
        </div>)}
        {r.state==='unknown'&&<small>未取得可靠回执，可能已产生用量。不会自动重发。</small>}
        {r.state==='completed'&&prepare&&<footer>
          <button data-prepare={r.id} onClick={()=>{close();prepare({...r,...detail})}}>转为实施草稿</button>
          {(state.workers||[]).filter(w=>w.discussionId===r.id&&w.mode!=='qa').map(w=>
            <button key={w.id} onClick={async()=>{if(await run('select',w.id))close()}}>{w.title} ›</button>)}
        </footer>}
        </>}</RecordDetails>
        {open(r)&&<footer><small>已预留 {r.reserved/1000}K</small>
          <button disabled={busy} onClick={()=>send(r.state==='paused'?'resume':'pause',r.id)}>{r.state==='paused'?'继续':'暂停后续'}</button>
          <button disabled={busy} onClick={()=>send('stop',r.id)}>停止</button></footer>}
      </div>)}
    {rows.length>limitRows&&<button onClick={()=>more(n=>n+20)}>加载更早讨论</button>}
  </dialog>
}
