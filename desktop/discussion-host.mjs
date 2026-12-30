import {claim,createRun,discussionPrompt,openRun,settle,slotBudget,started,status,stopRun,submit,validRun} from './collaboration.mjs'
import {validTransfer} from './runtime-state.mjs'

// A separate SDK thread is used for each group delivery. The parent session
// owns the writer slot but its private SDK transcript never enters this thread.
export function discussionHost({getDB,jobs,active,scope,save,update,blocked,queued,usable,secrets,spawn,retire,send,policy,stop,onIdle}){
  let timer,expiry,pumping=false,again=false
  const writing=new Map()
  const current=()=>getDB().discussions||[]
  const valid=r=>current().includes(r)&&validRun(getDB(),r)&&r.people.every(p=>usable(getDB().sessions.find(s=>s.id===p.session)))
  function wake(){
    if(pumping){again=true;return}
    if(timer||!current().some(openRun))return
    timer=setTimeout(()=>{timer=null;void pump()},150)
    timer.unref?.()
  }
  function cancel(r){
    stopRun(r)
    for(const j of jobs.values())if(j.discussion===r&&!j.finalizing)stop(j,'协同已停止')
  }
  async function persist(r){
    writing.set(r,(writing.get(r)||0)+1)
    try{
      if(await save(true))return
      throw Error('协同记录未能保存，请核对任务状态')
    }catch(error){
      cancel(r);r.state='unknown'
      throw error
    }finally{
      const left=writing.get(r)-1
      if(left)writing.set(r,left)
      else writing.delete(r)
    }
  }
  async function control(value){
    const db=getDB(),s=active()
    if(!db.key||!s?.projectId||value?.scope!==scope()||value.session!==s.id)throw Error('当前会话已变化')
    const op=value.action
    let r
    if(op==='create'){
      const before=db.discussions?.length||0
      r=createRun(db,s,value,secrets())
      if(before===db.discussions.length)return
      if(!valid(r)){db.discussions.pop();throw Error('成员项目或授权已变化')}
    }else{
      r=current().find(row=>row.owner===db.profile&&row.id===value.id&&row.project===s.projectId&&row.root===s.root)
      if(!r||!openRun(r))throw Error('协同已结束或不属于当前项目')
      if(op==='stop')cancel(r)
      else if(op==='pause'&&r.state==='running')r.state='paused'
      else if(op==='resume'&&r.state==='paused'&&valid(r))r.state='running'
      else throw Error('无法继续，请核对成员、权限和有效期')
    }
    await persist(r)
    update()
  }
  function revoke(sid){
    for(const r of current())if(r.owner===getDB().profile&&openRun(r)&&(!sid||r.people.some(p=>p.session===sid))){
      cancel(r)
    }
    // Caller persists cancellation together with its permission or account change.
  }
  function available(s){
    return !blocked()&&!queued(s.id)&&!jobs.has(s.id)&&jobs.size<jobs.limit&&
      [...jobs.values()].filter(j=>j.session?.agentId).length<2
  }
  async function pump(){
    if(pumping)return
    pumping=true;again=false;clearTimeout(expiry)
    try{
      const db=getDB()
      if(!db.key||blocked())return
      for(const r of current()){
        if(!openRun(r)||r.owner!==db.profile||writing.has(r))continue
        if(!valid(r)){cancel(r);await persist(r);update();continue}
        if(r.state!=='running')continue
        for(const d of r.mail){
          if(d.state!=='queued'||r.state!=='running'||blocked()||writing.has(r))continue
          const s=db.sessions.find(x=>x.id===d.to)
          if(s&&available(s))await launch(r,d,s)
        }
      }
    }catch{update()}finally{
      pumping=false
      const times=current().filter(r=>openRun(r)&&r.owner===getDB().profile&&r.expires>Date.now()).map(r=>r.expires)
      if(times.length){expiry=setTimeout(wake,Math.min(...times)-Date.now()+5);expiry.unref?.()}
      if(again)wake()
    }
  }
  async function launch(r,d,s){
    const id=claim(r,d)
    const proceed=()=>valid(r)&&r.state==='running'&&available(s)&&d.attempt===id
    try{
      await persist(r)
      if(!proceed())return await defer(r,d)
      submit(r,d,id)
      await persist(r)
      if(!proceed())return await defer(r,d)
      const contextPolicy=policy(s)
      let job
      const runtime=spawn(s,{
        lost:()=>{if(job)void finish(job,{})},
        receive:msg=>{
          if(!job||!jobs.owns(job)||job.finalizing||job.stopping||msg.runId!==id)return
          if(msg.type==='tool'){stop(job,'讨论不允许调用工具');return}
          if(msg.type==='ready'){
            try{
              started(r,d,id,msg.nativeID)
              job.ack=save(true).catch(()=>false)
              job.ack.then(ok=>{if(!ok)stop(job,'协同启动记录未能保存')})
              update()
            }catch{stop(job,'协同启动回执异常')}
          }
          if(msg.type==='delta'&&msg.text&&!d.progress&&status(r,d,'正在答复'))update()
          if(msg.type==='complete')void finish(job,msg)
        }
      })
      job=jobs.add({id:s.id,runId:id,session:s,discussion:r,delivery:d,runtime,kind:'成员讨论',
        controller:new AbortController(),startedAt:Date.now(),calls:new Map(),queue:Promise.resolve()})
      job.timeout=setTimeout(()=>stop(job,'讨论超时'),Math.min(300000,Math.max(1,r.expires-Date.now())))
      try{
        send(runtime,{type:'run',assistant:true,discussion:true,runId:id,localId:d.thread,model:s.model,
          key:getDB().key,workspace:false,directory:runtime.location,text:discussionPrompt(r,d),contextPolicy,teamBudget:slotBudget})
      }catch{void finish(job,{})}
      update()
    }catch{
      cancel(r)
      await save(true)
      update()
    }
  }
  async function defer(r,d){
    // This process still knows no bytes were submitted. Recovery after a crash
    // in the same window deliberately cannot make that assumption.
    if(!openRun(r))return
    d.state='queued';delete d.attempt;r.reserved-=slotBudget
    await persist(r)
  }
  async function finish(j,msg){
    if(!jobs.owns(j)||j.finalizing)return
    j.finalizing=true;clearTimeout(j.timeout);clearTimeout(j.stopTimer)
    const r=j.discussion,d=j.delivery
    const closed=j.runtime.closed?Promise.resolve():new Promise(resolve=>j.runtime.child.once('close',resolve))
    retire(j.runtime)
    try{
      if(!await j.ack||j.stopping||!valid(r)||msg.outcome!=='succeeded'||msg.modelRequests!==1||
        msg.teamBudget?.requests!==1||!Number.isSafeInteger(msg.teamBudget.reserved)||msg.teamBudget.reserved<=0||msg.teamBudget.reserved>slotBudget||!validTransfer(msg.snapshot,d.thread))throw Error()
      settle(r,d,j.runId,{native:msg.snapshot.info.id,text:msg.text,usage:msg.teamBudget},secrets())
    }catch{cancel(r)}
    try{await persist(r)}catch{/* unknown blocks replay */}
    // A stop request, a timeout, or an SDK completion is not proof of exit.
    await closed
    jobs.finish(j);j.controller.abort();update();onIdle()
  }
  return {wake,control,revoke,finish}
}
