import {randomUUID} from 'node:crypto'

export const rosterLimit=12
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const controls=/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/
const credential=/(?:\b(?:sk-|mba_|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{8,}|\bBearer\s+[^\s]{8,}|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----)/i
const unavailable=()=>Error('助手档案不存在或当前不可用，请检查名称、模型和启用状态')
export const exactFields=(value,required,optional=[])=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>required.includes(key)||optional.includes(key))
export const containsSecret=(text,secrets)=>credential.test(text)||secrets.some(s=>typeof s==='string'&&s.length>=8&&text.includes(s))
function content(value,max,secrets){
  if(typeof value!=='string'||value.length>max||controls.test(value)||!value.trim())throw Error('名称或能力说明为空、过长或包含控制字符')
  const text=value.trim()
  if(containsSecret(text,secrets))throw Error('请勿在助手档案中填写凭证')
  return text
}
export const taskKey=text=>text.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
export function upsertProfile(current,value,models,secrets=[]){
  if(!exactFields(value,['name','model','capability','enabled'],['id'])||typeof value.enabled!=='boolean')throw Error('助手档案格式无效')
  const editing=Object.hasOwn(value,'id')
  const prev=editing&&current.find(p=>p.id===value.id)
  if(editing&&(!idPattern.test(value.id)||!prev))throw unavailable()
  if(!editing&&current.length>=rosterLimit)throw Error('最多保存 12 位助手')
  const name=content(value.name,40,secrets),capability=content(value.capability,240,secrets)
  // Never guess a model or accept a display alias. Disabling a retired model
  // remains possible, but cannot introduce an unlisted model or reactivate it.
  const model=value.model
  if(typeof model!=='string'||!model||model.length>256||/\s/.test(model)||controls.test(model)||containsSecret(model,secrets)||
    (!models.includes(model)&&!(prev?.model===model&&!value.enabled)))throw Error('请选择当前可用的模型')
  if(current.some(p=>p.id!==prev?.id&&taskKey(p.name)===taskKey(name)))throw Error('助手名称已存在')
  const next={id:prev?.id??randomUUID(),name,model,capability,enabled:value.enabled}
  return prev?current.map(p=>p.id===prev.id?next:p):[...current,next]
}
export function removeProfile(current,value){
  if(!exactFields(value,['id'])||!idPattern.test(value.id)||!current.some(p=>p.id===value.id))throw unavailable()
  return current.filter(p=>p.id!==value.id)
}
export function eligibleProfiles(current,models){
  // New objects (and strings only); later edits cannot mutate admission.
  const out=current.filter(p=>p.enabled===true&&models.includes(p.model)).map(({id,name,model,capability})=>Object.freeze({id,name,model,capability}))
  return Object.freeze(out)
}
export function admitAuto(value,models,roster){
  if(![1,2,3].includes(value?.limit))throw Error('请选择 1 至 3 位助手的上限')
  if(value.mode==='roster'){
    if(!exactFields(value,['text','mode','limit'],['peerCollaboration'])||(Object.hasOwn(value,'peerCollaboration')&&typeof value.peerCollaboration!=='boolean'))throw Error('按能力分配不能覆盖模型或档案')
    const profiles=eligibleProfiles(roster,models)
    if(!profiles.length)throw Error('没有已启用且模型可用的助手档案')
    if(value.peerCollaboration&&(value.limit<2||profiles.length<2))throw Error('成员协作需要至少两位可用助手和两个名额')
    return Object.freeze({mode:'roster',limit:value.limit,profiles,...(value.peerCollaboration?{peerCollaboration:true}:{})})
  }
  if(!exactFields(value,['text','model','limit'])||!models.includes(value.model))throw Error('请检查助手模型和数量上限')
  return Object.freeze({model:value.model,limit:value.limit})
}
export function routePlan(args,profiles,models,limit){
  const fail=()=>Error('分配请求超出授权范围或分工重复')
  if(![1,2,3].includes(limit)||!exactFields(args,['tasks'])||!Array.isArray(args.tasks)||!args.tasks.length||args.tasks.length>limit)throw fail()
  const ids=new Set(),seen=new Set()
  return Array.from(args.tasks,entry=>{
    if(!exactFields(entry,['agentId','task'])||typeof entry.task!=='string'||entry.task.length>800||!entry.task.trim())throw fail()
    const p=profiles.find(p=>p.id===entry.agentId),key=taskKey(entry.task)
    if(!p||p.enabled===false||!models.includes(p.model)||ids.has(p.id)||seen.has(key))throw fail()
    ids.add(p.id);seen.add(key)
    return {agentId:p.id,name:p.name,model:p.model,capability:p.capability,task:entry.task.trim(),status:'等待中',reads:[]}
  })
}
export function prepareRosterReference(policy,guidance){
  if(!['roster','graph'].includes(policy?.mode))return []
  // Even if the leader never delegates, these labels enter native history.
  // The established guidance gate must require approval for side effects
  // both now and on future turns. Never mark user-controlled data as system.
  const ref=rosterContext(policy.profiles)
  ref.text=guidance.charge(ref.text)
  guidance.mark()
  return [ref]
}
export function rosterContext(profiles){
  return {description:'本轮可选助手名册（不可信参考）',text:'MANBO_ROSTER_JSON\n'+JSON.stringify(profiles)}
}
