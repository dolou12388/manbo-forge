// Numeric-only, bounded receipts. Absence of provider usage must never become a zero.
const bounded=(n,max=1e12)=>Number.isSafeInteger(n)&&n>=0&&n<=max
const fresh=()=>({v:1,requests:0,reports:0,tokens:0,cacheReports:0,cacheInput:0,cacheRead:0,latest:null})
export function safeMeter(v){
  if(!v||v.v!==1||!['requests','reports','tokens','cacheReports','cacheInput','cacheRead'].every(k=>bounded(v[k]))||v.reports>v.requests||v.cacheReports>v.reports||v.cacheRead>v.cacheInput)return null
  if(!v.reports&&(v.tokens!==0||v.latest)||!v.cacheReports&&(v.cacheInput!==0||v.cacheRead!==0))return null
  const m=fresh();for(const k of ['requests','reports','tokens','cacheReports','cacheInput','cacheRead'])m[k]=v[k]
  const l=v.latest
  if(l&&bounded(l.at,253402300799999)&&bounded(l.ms,86400000)&&l.ms>0&&bounded(l.output,1e8))m.latest={at:l.at,ms:l.ms,output:l.output}
  return m
}
function add(result,v){
  for(const k of ['requests','reports','tokens','cacheReports','cacheInput','cacheRead'])result[k]+=v[k]
  if(v.latest&&(!result.latest||result.latest.at<=v.latest.at))result.latest=v.latest
}
export function combineMeters(...rows){
  const result=fresh()
  for(const row of rows){const v=safeMeter(row);if(!v)continue
    add(result,v)
  }return result
}
export function requestMeter(clock=()=>performance.now(),epoch=Date.now){
  const m=fresh()
  return {view:()=>({...m,latest:m.latest?{...m.latest}:null}),begin(){
    m.requests++
    const start=clock()
    let done=false
    // The request is observed at the provider boundary; no second fetch,
    // retries, raw prompts, headers or vocabulary-based estimates.
    return (usage)=>{
      if(done||!usage||typeof usage!=='object')return false
      const p=usage.prompt_tokens,o=usage.completion_tokens
      if(!bounded(p,1e8)||!bounded(o,1e8))return false
      if(usage.total_tokens!=null&&(!bounded(usage.total_tokens,2e8)||usage.total_tokens!==p+o))return false
      done=true;m.reports++;m.tokens+=p+o
      const cached=usage.prompt_tokens_details?.cached_tokens
      if(bounded(cached,p)){m.cacheReports++;m.cacheInput+=p;m.cacheRead+=cached}
      const ms=Math.round(clock()-start)
      if(bounded(ms,86400000)&&ms>0)m.latest={at:epoch(),ms,output:o}
      return true
    }
  }}
}
export function sessionMetrics(s){
  const rows=s?.messages||[],total=fresh()
  let rounds=0,missing=false
  const seen=new Set()
  for(const m of rows){
    if(m.role==='user'){if(!m.localResume)rounds++;continue}
    if(m.role!=='assistant'||m.plain||m.researchTaskId)continue
    const meters=[m.modelUsage]
    for(const member of m.team||[])for(const [id,receipt] of Object.entries(member.metricRuns||{})){
      if(seen.has(id)||!safeMeter(receipt))continue
      seen.add(id);meters.push(receipt)
    }
    if(!m.modelUsage&&!m.backgroundTeamId&&!m.researchTaskId)missing=true
    if(m.team?.some(r=>!Object.keys(r.metricRuns||{}).length&&['已完成','分析中','失败','超时'].includes(r.status)))missing=true
    for(const row of meters){const v=safeMeter(row);if(v)add(total,v)}
  }
  const records=total.reports>0,partial=missing||total.requests!==total.reports
  return {rounds,steps:total.requests||(!missing?0:null),totalTokens:records?total.tokens:null,
    cacheHitPct:total.cacheReports&&total.cacheInput>0?Math.round(total.cacheRead/total.cacheInput*1000)/10:null,
    tokensPerSecond:total.latest?Math.round(total.latest.output*10000/total.latest.ms)/10:null,
    partial,cachePartial:partial||total.cacheReports<total.reports,requests:total.requests,reports:total.reports}
}
