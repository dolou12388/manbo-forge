import {randomUUID,createHash} from 'node:crypto'
import {lookup} from './research.mjs'
import {addLookupSources} from './research-sources.mjs'
import {redactString} from './runtime-state.mjs'
import {reserveBackground,finishBackground,publishingImages} from './background-jobs.mjs'

export const lookupText=(data,secrets)=>redactString([data.checkedAt,...data.results.map(r=>[r.title,r.url||r.site,[r.stars===undefined?'':'★ '+r.stars,r.language,r.pushed?'最近推送 '+r.pushed:''].filter(Boolean).join(' · '),r.excerpt].filter(Boolean).join('\n')),data.readme,data.readmeUnavailable?(data.readmeNote||'README 未能读取'):'',data.incomplete?'部分结果未返回':'',!data.results.length?'未找到匹配的公开仓库':''].filter(Boolean).join('\n\n'),secrets)

// A direct search is a user command, with no model or automatic follow-up.
// Persist the originating pair before dispatch. Only that answer may change.
export async function startResearch({db,s,plan,secrets,scope,live,valid,barrier,save,update,notice,committed,closed,transport=fetch}){
  const turnId=randomUUID(),controller=new AbortController()
  const label=plan.web?plan.label+' 网页检索':'GitHub 仓库检索'
  const row=reserveBackground(db,s,{kind:'research',source:'user',scope,originTurnId:turnId,
    toolCallId:0,model:plan.engine||'github',label,promptDigest:createHash('sha256').update(plan.url).digest('hex')})
  const user={role:'user',turnId,createdAt:row.startedAt,text:'/'+(plan.web?plan.engine:'github')+' '+plan.q}
  const answer={role:'assistant',turnId,createdAt:row.startedAt,startedAt:row.startedAt,model:label,
    plain:true,localGuidance:true,runState:'succeeded',tools:[],researchTaskId:row.id,text:''}
  const entry={row,s,answer,ctrl:{controller},reason:''}
  const allowed=()=>!controller.signal.aborted&&valid(entry)&&s.messages.includes(user)
  s.messages.push(user,answer)
  live.set(row.id,entry)
  const release=()=>{publishingImages.delete(row);live.delete(row.id);update();closed()}
  if(!await save(true)){
    s.messages=s.messages.filter(m=>m!==user&&m!==answer)
    s.backgroundRuns=s.backgroundRuns.filter(r=>r!==row)
    release()
    throw Error('后台检索未能保存，未发送请求')
  }
  committed()
  update()
  async function run(){
    let result
    try{
      if(allowed()){
        row.submitted=true
        const data=await lookup(plan,controller.signal,transport,secrets)
        result={...addLookupSources(answer,s.id,plan,data,secrets),text:lookupText(data,secrets)}
      }
    }catch{/* Raw transport errors must not enter the journal. */}
    await barrier()
    if(!s.backgroundRuns.includes(row))return
    const cancelled=!allowed()
    publishingImages.add(row)
    const phase=cancelled?'cancelled':result?'completed':'failed'
    const detail=cancelled?(entry.reason||'检索已停止'):result?'结果已保存到原消息':'未能取得公开结果，请检查网络或更换关键词。'
    if(phase==='completed')Object.assign(answer,result)
    finishBackground(row,phase,detail,{unread:db.active!==s.id})
    if(!await save(true)){
      delete answer.sources;delete answer.sourceOverflow;answer.text=''
      row.phase='failed';row.detail='结果保存失败，未自动重试。'
      await save(true)
    }
    publishingImages.delete(row)
    if(db.sessions.includes(s)&&s.messages.includes(answer))notice(row)
  }
  void run().catch(()=>{
    finishBackground(row,'failed','检索中断，请重新检查。')
  }).finally(release)
}
