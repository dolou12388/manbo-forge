import {createHash,randomUUID} from 'node:crypto'

// This preference is encrypted with the existing profile store, but belongs
// to the verified account or exact API Key, never a global/shared legacy bucket.
export function taskNoticeOwner(db){
  if(typeof db?.key!=='string'||!db.key||typeof db.profile!=='string')return null
  const expected=db.account?'user-'+String(db.account.id):'key-'+createHash('sha256').update(db.key,'utf8').digest('hex')
  return db.profile===expected&&/^(?:key-[a-f0-9]{64}|user-[A-Za-z0-9_-]{1,128})$/.test(expected)?expected:null
}
export function taskNotificationsEnabled(db){
  const owner=taskNoticeOwner(db)
  if(!owner)return false
  const prefs=db.taskNotificationPreferences
  if(prefs===undefined)return true
  // Corrupt saved preference data does not silently re-enable notifications.
  if(!prefs||typeof prefs!=='object'||Array.isArray(prefs))return false
  return !Object.hasOwn(prefs,owner)||prefs[owner]===true
}
export function setTaskNotifications(db,enabled){
  const owner=taskNoticeOwner(db)
  if(!owner||typeof enabled!=='boolean')throw Error('请登录后设置任务提醒')
  const prefs=db.taskNotificationPreferences
  db.taskNotificationPreferences={...(prefs&&typeof prefs==='object'&&!Array.isArray(prefs)?prefs:{}),[owner]:enabled}
}

// Fixed, reviewed text only. Do not accept titles, paths, prompts, output,
// account/model information or provider errors from the task into a popup.
const messages=Object.freeze({
  started:'任务已开始',
  progress:'任务仍在进行',
  milestone:'任务已进入下一阶段',
  approval:'任务等待你的审批',
  succeeded:'任务已完成',
  verifiedEdit:'修改已写入，验证命令通过；其他检查见操作记录',
  denied:'操作已拒绝',
  skipped:'操作未执行',
  unconfirmed:'操作结果待核对',
  toolFailed:'操作失败，请查看记录',
  mixed:'部分操作未完成，请查看记录',
  rolledBack:'操作已回滚',
  failed:'任务未能完成，请查看记录',
  interrupted:'任务已中断，请核对记录',
  stopped:'任务已停止'
})
export const taskNoticeText=kind=>Object.hasOwn(messages,kind)?messages[kind]:null
const progressAfter=30_000,longAfter=120_000,approvalGap=60_000,maxVisible=3
const terminalKinds=new Set(['succeeded','verifiedEdit','failed','interrupted','stopped','denied','skipped','unconfirmed','toolFailed','mixed','rolledBack'])

// The broker is ephemeral. A run is tracked only after real admission and
// explicitly settled by main; merely loading old history never emits notices.
// At most 1 start, 1 progress, 2 spaced approvals and 1 terminal per run.
export function createTaskNotices({context,valid,presentNative,open,changed=()=>{},now=()=>Date.now(),timer=setTimeout,cancelTimer=clearTimeout,uid=randomUUID}){
  const tracked=new Map(),notices=new Map()
  let owner=null,closed=false
  const safeContext=()=>{try{return context()}catch{return {owner:null,enabled:false,closed:true}}}
  const validTarget=t=>{try{return valid(t)===true}catch{return false}}
  function remove(entry){
    if(notices.get(entry.id)!==entry)return false
    notices.delete(entry.id);cancelTimer(entry.expiry)
    try{entry.closeNative?.()}catch{}
    return true
  }
  function removeMany(filter=()=>true){let changedAny=false;for(const e of [...notices.values()])if(filter(e))changedAny=remove(e)||changedAny;return changedAny}
  function forget(t){cancelTimer(t.timer);tracked.delete(t.job)}
  function sync(){
    const c=safeContext()
    if(closed||c.closed||!c.owner||owner!==c.owner){
      removeMany();for(const t of [...tracked.values()])forget(t)
      owner=c.owner||null
    }
    if(!c.enabled)removeMany()
    else removeMany(e=>!validTarget(e.target))
    return c
  }
  function find(id){if(typeof id!=='string')return null;sync();return notices.get(id)||null}
  function take(id){
    const e=find(id)
    if(!e||!validTarget(e.target))return null
    remove(e);return e.target
  }
  function dismiss(id){
    const e=find(id)
    return e?remove(e):false
  }
  function targetFor(t,kind,terminal=false,approvalId=null){
    return {owner:t.owner,job:t.job,session:t.job.session,sessionId:t.job.id,runId:t.job.runId,projectId:t.projectId,root:t.root,kind,terminal,approvalId}
  }
  function publish(t,kind,terminal=false,approvalId=null){
    const c=safeContext(),text=taskNoticeText(kind)
    const target=targetFor(t,kind,terminal,approvalId)
    if(closed||c.closed||!c.enabled||c.owner!==t.owner||!text||!validTarget(target))return
    // Replacement, not accumulation: one card/toast per conversation.
    removeMany(e=>e.target.sessionId===target.sessionId)
    while(notices.size>=maxVisible)remove(notices.values().next().value)
    const e={id:uid(),kind,text,target,at:now(),channel:'app'}
    notices.set(e.id,e)
    // In-window notices and OS notifications are mutually exclusive. If the
    // platform rejects a notification synchronously, the app popup suffices.
    if(!c.foreground){
      let transport,failed=false
      try{transport=presentNative?.({id:e.id,title:'Manbo Forge',body:text,silent:true},{
        open:()=>{if(notices.get(e.id)===e)void open(e.id)},
        close:()=>{if(remove(e))changed()},
        failed:()=>{
          failed=true
          if(notices.get(e.id)!==e)return
          const close=e.closeNative;delete e.closeNative;e.channel='app'
          try{close?.()}catch{}
          changed()
        }
      })}catch{}
      if(notices.get(e.id)===e&&!failed&&typeof transport==='function'){e.channel='native';e.closeNative=transport}
      else if(failed||notices.get(e.id)!==e)try{transport?.()}catch{}
    }
    // Keep a background approval actionable longer, with no stale action
    // once approved/rejected/run changed. OS close also releases the receipt.
    if(notices.get(e.id)===e)e.expiry=timer(()=>{if(remove(e))changed()},e.channel==='native'?45_000:kind==='approval'?25_000:8_000)
    t.lastNotice=now()
  }
  function check(t,notifyChange=false){
    const c=sync()
    if(!tracked.has(t.job))return
    // A stopping/finalizing run is still owned until its explicit durable
    // settlement. Retire the actionable popup, not the settlement tracker.
    if(!validTarget(targetFor(t,'tracking'))){forget(t);return}
    if(t.job.stopping||t.job.finalizing)return
    const a=t.job.approval?.info?.id
    let emitted=false
    if(a&&a!==t.approvalId){
      t.approvalId=a
      if(c.enabled&&t.approvals<2&&(!t.approvals||now()-t.lastApproval>=approvalGap)){
        t.approvals++;t.lastApproval=now();publish(t,'approval',false,a);emitted=true
      }
    }else if(!a)t.approvalId=null
    if(!a&&!t.job.stopping&&!t.job.finalizing&&!t.progress&&c.enabled){
      const elapsed=now()-t.startedAt
      // Only actual completed operations, completed members or actual native
      // compaction count as a milestone. Never invent percentages or ETAs.
      const milestone=!!t.job.compactionStarted||(t.job.answer?.tools||[]).some(x=>['completed','failed'].includes(x.phase))||(t.job.answer?.team||[]).some(x=>['已完成','失败','已停止'].includes(x.status))
      if((milestone&&elapsed>=progressAfter||elapsed>=longAfter)&&now()-t.lastNotice>=progressAfter){
        t.progress=true;publish(t,milestone?'milestone':'progress');emitted=true
      }
    }
    if(notifyChange&&emitted)changed()
  }
  function track(job){
    const c=sync()
    if(closed||c.closed||!c.owner||!job||job.scheduleRun||tracked.has(job))return
    const t={job,owner:c.owner,projectId:job.session?.projectId,root:job.session?.root,startedAt:now(),lastNotice:0,approvalId:null,approvals:0,lastApproval:0,progress:false}
    if(!validTarget(targetFor(t,'started')))return
    // A user re-enabling notifications mid-run receives future real events,
    // not an old start or accumulated progress from a disabled period.
    tracked.set(job,t)
    if(c.enabled)publish(t,'started')
    t.timer=timer(()=>{check(t,true);if(tracked.has(job))t.timer=timer(()=>check(t,true),longAfter-progressAfter)},progressAfter)
  }
  function observe(){sync();for(const t of [...tracked.values()])check(t)}
  function finish(job,outcome){
    const t=tracked.get(job)
    if(!t)return
    forget(t);sync()
    // Disabling/identity switching clears previous popups and blocks finish.
    // Detached operations already have a live card and their own terminal notice.
    if(outcome==='background')removeMany(e=>e.target.job===job)
    else if(terminalKinds.has(outcome))publish(t,outcome,true)
  }
  return {
    track,observe,finish,take,dismiss,
    clear(){removeMany()},
    view(activeApprovalId){sync();return [...notices.values()].filter(e=>e.channel==='app').map(({id,kind,text,at,target})=>({id,kind,text,at,...(activeApprovalId&&target.approvalId===activeApprovalId?{currentApproval:true}:{})}))},
    close(){closed=true;sync()}
  }
}
