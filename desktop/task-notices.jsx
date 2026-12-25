import React,{useEffect,useRef} from 'react'
import {CheckCircle2,Clock3,CircleAlert,OctagonPause,ShieldAlert,ArrowRight,X} from 'lucide-react'

const icons={started:Clock3,progress:Clock3,milestone:Clock3,approval:ShieldAlert,succeeded:CheckCircle2,failed:CircleAlert,interrupted:CircleAlert,stopped:OctagonPause}
export function TaskProgressNotices({state,run,visit}){
  const handled=useRef(null)
  const target=state.taskNoticeNavigation
  useEffect(()=>{
    if(!state.taskNotifications||!target?.nonce||target.id!==state.active||handled.current===target.nonce)return
    handled.current=target.nonce
    // Main resolved a locally issued, owner-bound notification ID. Reuse the
    // regular task navigation; this never clicks/executes an approval.
    void visit({id:target.id,runId:target.runId,approvalId:target.approvalId})
  },[state.taskNotifications,state.active,target?.nonce])
  const rows=state.taskNotifications===true&&Array.isArray(state.taskNotices)?state.taskNotices.slice(-3):[]
  if(!rows.length)return null
  return <section className="task-progress-notices" aria-label="任务进度提醒">
    {rows.map(item=>{
      const Icon=icons[item.kind]||Clock3
      return <div key={item.id} data-task-notice={item.kind} className={'task-progress-notice '+item.kind}>
        <Icon aria-hidden="true"/>
        <div role="status" aria-live="polite" className="task-progress-note">{item.text}</div>
        <button type="button" className="task-progress-open" aria-label={item.kind==='approval'?'查看待审批任务':'查看任务'} title={item.kind==='approval'?'查看待审批任务':'查看任务'} onClick={()=>run('taskNotificationOpen',item.id)}><ArrowRight aria-hidden="true"/></button>
        <button type="button" aria-label="关闭任务提醒" title="关闭提醒" onClick={()=>run('taskNotificationDismiss',item.id)}><X aria-hidden="true"/></button>
      </div>
    })}
  </section>
}
