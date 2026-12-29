import {evidenceFields} from './research-citations.mjs'
import {checkedSourceFields,explicitlyNamesRepository} from './research-sources.mjs'

// Conservative task-intent check for the existing optional delegation gate.
// Actual research activity and ambiguity are also checked by the broker. This
// is NOT a tool admission heuristic: ordinary chat has the same tool policy.
export function publicProjectInvestigation(text){
  if(typeof text!=='string')return false
  const request=text.slice(0,24000)
  const target=/(?:github(?:\.com)?|\bopen[- ]source\b|开源|公开仓库|(?:^|[\s：:])[\da-z][\da-z-]{0,38}\/[\da-z_.-]{1,100}(?=$|[^\da-z_.-]))/i.test(request)
  const research=/调研|调查|研究|考察|评估|分析|介绍|了解|对比|看一下|看下|\bresearch\b|\binvestigat(?:e|ion)\b|\banaly[sz]e\b|\breview\b|\bevaluat(?:e|ion)\b|\bcompare\b|\bwhat is\b/i.test(request)
  const namedProject=/(?:开源|github|repository|repo\b|公开仓库|(?:开源)?项目)/i.test(request)&&!/本机|本地|工作区|项目目录|local\s+(?:code|files|workspace)|workspace\b/i.test(request)
  const dedicated=/^(?:请|帮我|麻烦)?\s*(?:调研|调查|research\b|investigate\b)/i.test(request.trim())
  return research&&target||dedicated&&namedProject
}
// Preflight for actual model-initiated lookup. It does not call the network
// and does not consume an approval. A guessed first exact target can be
// corrected with a name lookup; an already ambiguous result cannot be deepened
// by switching to another search route. Explicit user owner/repo (including
// several named repos for comparison) remains authoritative.
export function projectLookupBlock(j,plan){
  if(j.researchBlocked)return '本轮检索已拒绝、未命中或失败；请解释实际原因，不重复或换源检索'
  const explicit=plan.exact&&explicitlyNamesRepository(j.researchPrompt,plan.q)
  if(j.researchNeedsChoice&&!explicit)return '模糊结果有多个候选、不完整或未全部登记；须先让用户选择 owner/repo，本轮不自动认定仓库、不重复查询或换源'
  if(!j.researchRequested&&!j.researchResolvedByCandidate)return ''
  if(plan.exact&&!explicit&&j.researchResolvedByCandidate?.toLowerCase()!==plan.q.toLowerCase())
    return '用户未明确指定此 owner/repo，且本轮未查询到唯一完整有效候选；先按公开项目名称查询候选，不要猜测仓库'
  if(plan.web&&j.researchRequested&&!checkedSourceFields(j.answer,j.id,j.secrets).sources?.some(r=>r.kind==='repository'))
    return '公开项目调研尚未取得明确仓库资料；先使用 github_lookup 按项目名或用户明确的 owner/repo 检索，不先用网页搜索来猜测项目'
  return ''
}
export function researchDelegationBlock(j){
  const sources=checkedSourceFields(j.answer,j.id,j.secrets).sources||[]
  // If the main model has actually entered GitHub research, the ambiguous/
  // failure state remains binding even if natural-language detection did not.
  const research=j.researchRequested||j.researchNeedsChoice||sources.some(s=>['candidate','repository','readme'].includes(s.kind))
  if(j.researchBlocked&&(research||j.researchAttempted))return '本轮公开检索被拒绝、没有命中或失败，未启动助手；请说明可用资料及限制，不重复检索或分派。'
  if(j.researchNeedsChoice&&!sources.some(s=>s.kind==='repository'&&explicitlyNamesRepository(j.researchPrompt,s.repo.fullName)))return '候选仓库尚未由用户确认，未启动助手；列出候选并等待用户选择，不分派。'
  if(research&&!sources.some(s=>s.kind==='repository'))return '未取得已明确目标的仓库数据，未启动助手；如用户本轮明确要求调研，先按原检索审批收集证据。拿到材料后才可使用本轮唯一分工批次。'
  return ''
}

const freeze=o=>{
  if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(freeze);Object.freeze(o)}
  return o
}
const maxPack=12000
// One immutable, sanitized projection per batch. No native checkpoint, private
// context, screenshot, full README, historical data or live worker reference.
// A helper's own report cannot add records. Omitted long URLs remain accessible
// from the main message source list; an omitted material has no delivered ID.
export function makeResearchPack(answer,sessionId,secrets=[],requested=false){
  const fields=checkedSourceFields(answer,sessionId,secrets)
  const materials=[]
  let limited=!!fields.sourceOverflow
  let chars=0
  for(const {sessionId:_session,turnId:_turn,...source} of fields.sources||[]){
    if(source.url?.length>512)delete source.url
    Object.assign(source,evidenceFields(source))
    const size=JSON.stringify(source).length
    if(chars+size>maxPack){limited=true;continue}
    chars+=size;materials.push(source)
  }
  return freeze({turnId:answer.turnId,requested:!!requested,status:materials.length?'available':'unavailable',
    ids:materials.map(s=>s.id),materials,...(limited?{limited:true}:{})})
}

export function memberResearchMeta(pack){
  if(!pack.requested&&!pack.ids.length)return undefined
  return {status:pack.status,ids:[...pack.ids]}
}
