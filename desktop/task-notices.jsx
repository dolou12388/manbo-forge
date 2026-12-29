import React,{useEffect,useRef} from 'react'
import {CheckCircle2,Clock3,CircleAlert,OctagonPause,ShieldAlert,ArrowRight,X} from 'lucide-react'

const icons={started:Clock3,progress:Clock3,milestone:Clock3,approval:ShieldAlert,succeeded:CheckCircle2,verifiedEdit:CheckCircle2,failed:CircleAlert,interrupted:CircleAlert,stopped:OctagonPause}
export function TaskProgressNotices({state,run,visit,visibleApproval}){
  const handled=useRef(null)
  const target=state.taskNoticeNavigation
  useEffect(()=>{
    if(!state.taskNotifications||!target?.nonce||target.id!==state.active||handled.current===target.nonce)return
    handled.current=target.nonce
    // Main resolved a locally issued, owner-bound notification ID. Reuse the
    // regular task navigation; this never clicks/executes an approval.
    void visit({id:target.id,runId:target.runId,approvalId:target.approvalId})
  },[state.taskNotifications,state.active,target?.nonce])
  const rows=state.taskNotifications===true&&Array.isArray(state.taskNotices)?state.taskNotices.filter(n=>!visibleApproval||!n.currentApproval).slice(-3):[]
  const studio=state.taskNotifications===true&&Array.isArray(state.studioNotices)?state.studioNotices.filter(n=>['completed','failed','unknown','cancelled'].includes(n.phase)).slice(-3):[]
  // Background jobs have their own terminal receipts. Keep one popup stack, no focus
  // or session selection, and avoid duplicate progress indicators.
  if(!rows.length&&!studio.length)return null
  return <section className="task-progress-notices" aria-label="任务进度提醒">
    {studio.map(item=>{
      const Icon=item.phase==='completed'?CheckCircle2:item.phase==='cancelled'?OctagonPause:CircleAlert
      const variant=item.phase==='completed'?'succeeded':item.phase==='cancelled'?'stopped':'failed'
      return <div key={'studio:'+item.id} data-studio-notice={item.id} data-studio-phase={item.phase} className={'task-progress-notice '+variant}>
        <Icon aria-hidden="true"/><div className="task-progress-note" role="status" aria-live="polite">{item.text}</div>
        <button type="button" aria-label="关闭任务提醒" title="关闭提醒" onClick={()=>run('dismissStudioNotice',{id:item.id})}><X aria-hidden="true"/></button>
      </div>
    })}
    {rows.map(item=>{
      const Icon=icons[item.kind]||CircleAlert
      return <div key={item.id} data-task-notice={item.kind} className={'task-progress-notice '+item.kind}>
        <Icon aria-hidden="true"/>
        <div role="status" aria-live="polite" className="task-progress-note">{item.text}</div>
        <button type="button" className="task-progress-open" aria-label={item.kind==='approval'?'查看待审批任务':'查看任务'} title={item.kind==='approval'?'查看待审批任务':'查看任务'} onClick={()=>run('taskNotificationOpen',item.id)}><ArrowRight aria-hidden="true"/></button>
        <button type="button" aria-label="关闭任务提醒" title="关闭提醒" onClick={()=>run('taskNotificationDismiss',item.id)}><X aria-hidden="true"/></button>
      </div>
    })}
  </section>
}
