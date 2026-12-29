import {createHmac,randomBytes} from 'node:crypto'
import {isReasoningEffort,REASONING_EFFORTS} from '../../src/reasoning-effort.mjs'

// Preferences and provider evidence are separate. A preference is never proof
// that the current authorized route still accepts the selected level.
const signingSalt=randomBytes(32)
const plain=o=>!!o&&typeof o==='object'&&(Object.getPrototypeOf(o)===null||Object.getPrototypeOf(o)===Object.prototype)
const validRoute=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k)
function preference(s,k){
  if(!validRoute(k)||!plain(s?.reasoningChoices)||!Object.hasOwn(s.reasoningChoices,k))return null
  const entry=s.reasoningChoices[k]
  return plain(entry)&&isReasoningEffort(entry.level)&&['standard','catalogue'].includes(entry.source)?entry:null
}
function checkedLevels(a){
  if(!Array.isArray(a)||a.length>REASONING_EFFORTS.length||new Set(a).size!==a.length||!a.every(isReasoningEffort))return []
  return REASONING_EFFORTS.filter(v=>a.includes(v))
}
export function sessionReasoningView(s,{key,protocol,levels,source}){
  const valid=!!s&&validRoute(key)&&(protocol==='chat'||protocol==='responses')
  const allowed=valid?checkedLevels(levels):[],prior=preference(s,valid?key:null),selection=prior?.level??'default'
  const reconfirm=prior?.source==='catalogue'&&source==='standard'&&allowed.includes(selection)
  return {protocol,selection,levels:allowed,source:valid?source:'unavailable',reconfirm,
    unavailable:selection!=='default'&&(!allowed.includes(selection)||reconfirm),
    // The UI receives an opaque optimistic-concurrency ticket, never the
    // credential-derived storage key. Old popovers cannot target another session.
    binding:valid?createHmac('sha256',signingSalt).update(JSON.stringify([s.id,s.model,protocol,key,source,allowed])).digest('hex'):null}
}
export function updateSessionReasoning(s,route,command){
  const view=sessionReasoningView(s,route)
  if(!s||!view.binding||!plain(command)||Object.keys(command).length!==5||
     !['sessionId','model','protocol','binding','value'].every(k=>Object.hasOwn(command,k))||
     command.sessionId!==s.id||command.model!==s.model||command.protocol!==view.protocol||command.binding!==view.binding)
    throw Error('会话、模型或协议已变化，请重新选择思考强度')
  if(command.value!=='default'&&!view.levels.includes(command.value))throw Error('当前模型和协议未确认支持该思考强度')
  const prior=s.reasoningChoices
  if(prior!==undefined&&!plain(prior))throw Error('思考强度设置无效')
  const next={...prior}
  if(command.value==='default')delete next[route.key]
  else{
    if(!Object.hasOwn(next,route.key)&&Object.keys(next).length>=128)throw Error('本会话已保存过多模型设置')
    next[route.key]={level:command.value,source:route.source}
  }
  if(Object.keys(next).length)s.reasoningChoices=next
  else delete s.reasoningChoices
  return ()=>{if(prior===undefined)delete s.reasoningChoices;else s.reasoningChoices=prior}
}
export function admitSessionReasoning(s,route){
  const prior=preference(s,route.key)
  if(!prior)return undefined
  if(prior.source==='catalogue'&&route.source==='standard')throw Error('已选档位的目录声明已变化，请重新选择档位或改回模型默认')
  if(!checkedLevels(route.levels).includes(prior.level))throw Error('所选思考强度当前未获网关确认，请刷新模型或改回模型默认')
  return prior.level
}
