import React from 'react'
import {ArrowRight,ChevronRight,MessagesSquare} from 'lucide-react'

const phases={initial:'独立分析',reply:'互相回复',review:'复核'}
const statuses={planning:'等待调度',initial:'独立分析',reply:'互相回复',review:'复核',completed:'联调结束',partial:'部分未完成',stopped:'联调已停止','no-messages':'无需联调','not-used':'未发起联调'}
export const phaseLabel=phase=>phases[phase]||''
export const peerLabel=status=>statuses[status]||'联调'
const finished=status=>['completed','partial','stopped','no-messages','not-used'].includes(status)
function ConversationNames({message}){
  return <span className="tw-peer-direction"><b>{message.fromName}</b><ArrowRight aria-hidden="true"/><b>{message.toName}</b></span>
}
const messageStatus=(message,done)=>{
  switch(message.status){
    case 'answered':return '已回复'
    case 'delivered':return '已送达'
    case 'undelivered':return '未送达'
    case 'queued':return done?'未送达':'等待送达'
    default:return '状态未记录'
  }
}
export function PeerTranscript({data,live}){
  const messages=Array.isArray(data.peerMessages)?data.peerMessages:[]
  const done=finished(data.peerStatus)||!live
  const questions=messages.filter(m=>m.kind==='question')
  const replies=messages.filter(m=>m.kind==='reply')
  const received=q=>replies.some(r=>r.replyTo===q.id&&r.status==='delivered')
  const unanswered=questions.filter(q=>!received(q)).length
  const questionStatus=q=>{
    if(q.status!=='answered')return messageStatus(q,done)
    if(received(q))return '已收到回复'
    return done?'回复未送达':'等待回复送达'
  }
  const unknownReplies=replies.filter(r=>!questions.some(q=>q.id===r.replyTo))
  return <div className="tw-peer">
    <div className="tw-peer-head"><h3><MessagesSquare aria-hidden="true"/>成员联调</h3><span className="tw-peer-status" role="status" data-peer-state={data.peerStatus}>{peerLabel(data.peerStatus)}{questions.length>0&&' · '+questions.length+' 个问题'}{unanswered>0&&(done?' · '+unanswered+' 个未获回复':' · '+unanswered+' 个待回复')}</span></div>
    {!questions.length&&!unknownReplies.length?<p className="tw-empty">{done?'本轮没有联调消息。':'联调问题会在实际发出后出现在这里。'}</p>:
      <ol className="tw-peer-list">{questions.map((q,i)=><li key={q.id} className="tw-peer-thread" data-peer-id={q.id}>
        <div className="tw-peer-item"><div className="tw-peer-line"><span className="tw-peer-kind">问题 {i+1}</span><ConversationNames message={q}/><small className="tw-peer-delivery">{questionStatus(q)}</small></div>
          <p>{q.text}</p></div>
        {replies.filter(m=>m.replyTo===q.id).map(r=><div key={r.id} className="tw-peer-item tw-peer-reply" data-peer-id={r.id} data-peer-reply-to={q.id}>
          <div className="tw-peer-line"><span className="tw-peer-kind">回复</span><ConversationNames message={r}/><small className="tw-peer-delivery">{messageStatus(r,done)}</small></div><p>{r.text}</p>
        </div>)}
      </li>)}
      {unknownReplies.map(r=><li key={r.id} className="tw-peer-thread" data-peer-id={r.id} data-peer-reply-to={r.replyTo}><div className="tw-peer-item">
        <div className="tw-peer-line"><span className="tw-peer-kind">回复</span><ConversationNames message={r}/><small className="tw-peer-delivery">{messageStatus(r,done)}</small></div><p>{r.text}</p></div>
      </li>)}</ol>}
    {!!messages.length&&<p className="tw-peer-note">{done?'联调结束不代表已达成一致，仍需查看成员报告与主 Agent 汇总。':'成员反馈及未解决的问题会随实际回复更新。'}</p>}
  </div>
}
export function PeerRounds({row}){
  if(!Array.isArray(row.rounds)||!row.rounds.length)return null
  return <details className="tw-peer-rounds"><summary><ChevronRight aria-hidden="true"/>各阶段记录 <b>{row.rounds.length}</b></summary>
    <ol>{row.rounds.map((r,i)=><li key={i}><div className="tw-peer-round"><strong>{phaseLabel(r.phase)||'阶段 '+(i+1)}</strong><small>{r.status}</small></div>
      {r.result&&<p>{r.result}</p>}
    </li>)}</ol>
  </details>
}
