// Selecting a collaboration mode is only a local draft preference for the
// next message. The send broker retains all authorization and validation.
export const teamMode=team=>team?.auto?'auto':team?.enabled?'manual':'off'
export const eligibleTeamMembers=state=>(state.agentProfiles||[]).filter(p=>p.enabled&&(state.models||[]).includes(p.model))
export function selectTeamMode(team,mode,state){
  if(!['off','auto','manual'].includes(mode)||teamMode(team)===mode)return team
  const models=state.models||[]
  if(mode!=='off'&&!models.length)return team
  const hasEligible=eligibleTeamMembers(state).length>0
  if(mode==='auto')return {...team,auto:true,enabled:false,route:team.route||(hasEligible?'roster':'model'),peerCollaboration:false}
  if(mode==='manual')return {...team,auto:false,enabled:true,peerCollaboration:false}
  return {...team,auto:false,enabled:false,peerCollaboration:false}
}
export function teamDraftIssue(team,state){
  const mode=teamMode(team),models=state.models||[],pool=eligibleTeamMembers(state)
  if(mode==='off')return ''
  if(!models.length)return '暂无可用模型。'
  if(mode==='auto'){
    if(!['roster','model','graph'].includes(team.route))return '请选择调度方式。'
    if(!Number.isInteger(team.limit)||team.limit<1||team.limit>3)return '请选择人数上限。'
    if(['roster','graph'].includes(team.route)&&!pool.length)return '没有可派的成员，请启用一位使用可用模型的成员，或切换调度方式。'
    if(team.route==='graph'&&![64000,128000,256000].includes(team.budget))return '请选择依赖调度 Token 预算。'
    if(team.route==='roster'&&team.peerCollaboration&&Math.min(team.limit,pool.length)<2)return '成员联调至少需要两位可用成员，请调整人数上限或关闭联调。'
    if(team.route==='model'&&team.model&&!models.includes(team.model))return '助手模型不可用，请重新选择。'
    return ''
  }
  if(!Array.isArray(team.tasks)||team.tasks.length!==2||team.tasks.some(r=>typeof r?.task!=='string'||!r.task.trim()||r.task.length>800))return '请填写两位助手的分工。'
  if(team.tasks.some(r=>r.agentId&&!pool.some(p=>p.id===r.agentId)))return '所选成员已停用、已删除或模型不可用，请重新选择。'
  if(team.tasks.some(r=>!r.agentId&&r.model&&!models.includes(r.model)))return '助手模型不可用，请重新选择。'
  if(team.tasks[0].agentId&&team.tasks[0].agentId===team.tasks[1].agentId)return '两项分工不能指定同一位成员。'
  return ''
}
// Saved, usable member profiles are explicit account-level configuration,
// sufficient for initial automatic roster dispatch. Placeholder task text or
// the availability of the primary model alone are not prior confirmation.
export function teamConfigured(team,state){
  const mode=teamMode(team)
  if(mode==='off')return true
  if(teamDraftIssue(team,state))return false
  return team.configured?.[mode]===true||(mode==='auto'&&['roster','graph'].includes(team.route)&&eligibleTeamMembers(state).length>0)
}
export function confirmTeamConfiguration(team,state){
  const mode=teamMode(team)
  if(mode==='off'||teamDraftIssue(team,state)||team.configured?.[mode]===true)return team
  return {...team,configured:{...team.configured,[mode]:true}}
}
export function teamIssue(team,state){
  return teamDraftIssue(team,state)||(!teamConfigured(team,state)?'请完成子代理配置。':'')
}
