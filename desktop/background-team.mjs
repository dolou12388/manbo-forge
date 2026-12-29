import {randomUUID} from 'node:crypto'
import {reserveBackground,finishBackground,publishingImages} from './background-jobs.mjs'

export const memberBudget=64000
export async function startBackgroundTeam({db,s,scope,text,team,live,valid,barrier,save,update,notice,committed,closed,run}){
  const turnId=randomUUID(),controller=new AbortController()
  const row=reserveBackground(db,s,{kind:'team',source:'user',scope,model:s.model,originTurnId:turnId,toolCallId:0,label:'只读分工 · 2 位助手'})
  const user={role:'user',turnId,text,createdAt:row.startedAt}
  const answer={role:'assistant',turnId,createdAt:row.startedAt,startedAt:row.startedAt,model:'后台分工',
    localGuidance:true,runState:'succeeded',backgroundTeamId:row.id,team,tools:[],text:''}
  const assistants=team.map(()=>new AbortController())
  const entry={s,row,answer,ctrl:{controller},assistants,reason:''}
  const allowed=()=>valid(entry)&&s.messages.includes(user)&&!controller.signal.aborted
  s.messages.push(user,answer)
  live.set(row.id,entry)
  const release=()=>{publishingImages.delete(row);live.delete(row.id);update();closed()}
  // Persist submission intent before spawning either child. Recovery must
  // never launch a replacement, even when the first worker did not reply.
  row.submitted=true
  if(!await save(true)){
    s.messages=s.messages.filter(m=>m!==user&&m!==answer)
    s.backgroundRuns=s.backgroundRuns.filter(r=>r!==row)
    release()
    throw Error('后台分工保存失败，未启动助手')
  }
  committed()
  async function execute(){
    const work=structuredClone(team)
    const track=(member,index)=>{
      if(!allowed())return
      team[index].reads=member.reads
      if(member.metricRuns)team[index].metricRuns={...member.metricRuns}
      team[index].status=member.status==='已完成'?'待保存':member.status
      update()
    }
    await Promise.all(work.map(async(member,index)=>{
      const signal=AbortSignal.any([controller.signal,assistants[index].signal])
      if(!allowed()||signal.aborted){member.status='已停止';return}
      member.allocation=memberBudget
      try{await run(member,signal,()=>track(member,index),allowed)}
      catch{member.status='失败'}
    }))
    await barrier()
    if(!s.backgroundRuns?.includes(row)||!s.messages.includes(answer))return
    const cancelled=!allowed()
    const count=work.filter(m=>m.status==='已完成').length
    const stopped=work.every(m=>m.status==='已停止')
    publishingImages.add(row)
    if(cancelled){
      for(const m of team)m.status='已停止'
    }else answer.team=work
    const phase=cancelled||stopped?'cancelled':count===work.length?'completed':'failed'
    const over=work.filter(m=>m.status==='预算已达').length
    const detail=cancelled||stopped?'后台分工已停止。':'已完成 '+count+' / '+work.length+' 项。'+(over?over+' 位助手达到本地预算上限，未生成报告。':'展开协同查看分工详情。')
    finishBackground(row,phase,detail,{unread:s.id!==db.active})
    if(!await save(true)){
      answer.team=team
      for(const m of team)m.status='未保存'
      row.phase='failed';row.detail='报告保存失败，请核对用量，不会自动重试。'
      await save(true)
    }
    if(db.sessions.includes(s)&&s.messages.includes(answer))notice(row)
  }
  void execute().catch(async()=>{
    controller.abort()
    finishBackground(row,'failed','后台分工中断，不会自动重试。')
    await save(true)
  }).finally(release)
}
