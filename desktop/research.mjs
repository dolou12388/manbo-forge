import {parseDocument,DomUtils} from 'htmlparser2'
import {engines,engineId} from './search-engines.mjs'
import {academicPlan,scholarlyLookup} from './academic-search.mjs'
export function prepareModelSearch(name,args,secrets,provider,prompt){
  const plan=prepareSearch(name,args.query,secrets,provider)
  const result=academicPlan(plan,prompt,args.intent==='paper')
  if(result.scholarly){prepareSearch('web_search',result.title,secrets,provider);prepareSearch('web_search',result.refined,secrets,provider)}
  return result
}
export const searchNames=['web_search','github_lookup']
import {REPO_NAME as repo,researchTarget,publicText,privateResearchText} from './research-sources.mjs'
export function prepareSearch(name,query,secrets=[],provider){
  if(!searchNames.includes(name)||typeof query!=='string'||!query.trim()||query.length>140||
    /[\x00-\x1f\u202a-\u202e\u2066-\u2069\\]|(?:sk-|ghp_|github_pat_|bearer |password=|[?&]token=)/i.test(query)||
    privateResearchText(query,secrets)||/(?:\b(?:file:\/\/|localhost\b|127\.0\.0\.1\b|10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|192\.168\.\d{1,3}\.\d{1,3}\b|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b)|(?:^|\s)\/(?:home|Users|root)\/|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})/i.test(query))throw Error('查询含敏感信息或格式错误，请仅输入公开关键词')
  const q=query.trim(),encoded=encodeURIComponent(q)
  if(name==='web_search'){
    const engine=engineId(provider)
    return {q,web:true,engine,label:engines[engine].label,url:engines[engine].base+encoded}
  }
  if(repo.test(q))return {q,exact:true,url:'https://api.github.com/repos/'+q}
  if(!/^[\p{L}\p{N} ._+-]+$/u.test(q))throw Error('请输入项目名或 owner/repo')
  return {q,url:'https://api.github.com/search/repositories?per_page=6&q='+encoded}
}
const clean=x=>String(x??'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,450)
function webResults(html,plan){
  const dom=parseDocument(html)
  if(plan.engine!=='ddg'){
    const bing=plan.engine==='bing'
    const has=(e,c)=>e.attribs?.class?.split(/\s+/).includes(c)
    const rows=DomUtils.findAll(e=>bing?e.name==='li'&&has(e,'b_algo'):has(e,'c-container')||has(e,'result-op'),dom.children)
    const results=[]
    for(const row of rows.slice(0,30)){
      try{
        const heading=DomUtils.findOne(e=>e.name===(bing?'h2':'h3'),row.children)
        if(!heading)continue
        const a=DomUtils.findOne(e=>e.name==='a',heading.children)
        if(!a)continue
        const raw=(!bing&&row.attribs.mu)||a.attribs.href
        if(!raw)continue
        let u=new URL(raw,plan.url)
        if(bing&&/(^|\.)bing\.com$/.test(u.hostname)&&u.pathname==='/ck/a'){
          const encoded=u.searchParams.get('u')
          if(!encoded?.startsWith('a1'))continue
          u=new URL(Buffer.from(encoded.slice(2),'base64url').toString('utf8'))
        }
        if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.href.length>900||results.some(r=>r.url===u.href))continue
        const title=clean(DomUtils.textContent(a))
        if(!title)continue
        const p=DomUtils.findOne(e=>e.name==='p'||(!bing&&/c-abstract|content-right_/.test(e.attribs.class||'')),row.children)
        results.push({title,url:u.href,excerpt:p?clean(DomUtils.textContent(p)):''})
        if(results.length===6)break
      }catch{}
    }
    if(!results.length)throw Error(plan.label+' 未返回可解析结果，可能需要验证或更换引擎。可尝试 /bing 或 /ddg。')
    return results
  }
  const links=DomUtils.findAll(el=>el.name==='a'&&el.attribs.class?.split(/\s/).includes('result__a'),dom.children)
  const results=[]
  for(const link of links){
    try{
      let u=new URL(link.attribs.href,'https://duckduckgo.com')
      if(u.hostname.endsWith('duckduckgo.com'))u=new URL(u.searchParams.get('uddg'))
      if(u.protocol!=='https:'||u.username||u.password||u.href.length>900)continue
      let wrapper=link.parent
      while(wrapper&&!wrapper.attribs?.class?.split(/\s/).includes('result'))wrapper=wrapper.parent
      const snippet=wrapper&&DomUtils.findOne(el=>el.attribs.class?.includes('result__snippet'),wrapper.children)
      results.push({title:clean(DomUtils.textContent(link)),url:u.href,excerpt:snippet?clean(DomUtils.textContent(snippet)):''})
      if(results.length===6)break
    }catch{}
  }
  if(!results.length)throw Error('网页搜索没有可验证的结果，可能是空结果、限流或页面变化。不要编造数据。')
  return results
}
async function get(url,signal,transport,accept){
  signal.throwIfAborted()
  const r=await transport(url,{signal,redirect:'error',credentials:'omit',headers:{accept,'User-Agent':'Manbo-Agent'}})
  if(!r.ok||!r.body){await r.body?.cancel();throw Error('查询失败 HTTP '+r.status+'，数据未核实')}
  let bytes=0
  const parts=[]
  for await(const chunk of r.body){
    bytes+=chunk.length
    if(bytes>1048576)throw Error('响应超过限制')
    parts.push(chunk)
  }
  return Buffer.concat(parts).toString('utf8')
}
export async function lookup(plan,abort,transport=fetch,secrets=[]){
  const signal=AbortSignal.any([abort,AbortSignal.timeout(15000)])
  let body
  try{
    if(plan.scholarly)return await scholarlyLookup(plan,signal,(url,s,accept)=>get(url,s,transport,accept),secrets)
    body=await get(plan.url,signal,transport,plan.web?'text/html':'application/vnd.github+json')}
  catch(e){
    abort.throwIfAborted()
    if(signal.aborted||e?.name==='TimeoutError')throw Error(plan.scholarly?'学术检索超时 (timeout)，未继续请求':'检索超时 (timeout)，结果未核实；未换源重试')
    throw e
  }
  const data={checkedAt:new Date().toISOString()}
  if(plan.web){
    const results=webResults(body,plan).flatMap(r=>{
      const target=researchTarget(r.url,secrets)
      if(!target.site)return []
      return [{title:publicText(r.title,180,secrets),...(target.url?{url:target.url}:{site:target.site}),excerpt:publicText(r.excerpt,450,secrets)}]
    })
    if(!results.length)throw Error('没有可公开核对的检索结果；未换源重试')
    return {...data,engine:plan.label,results}
  }
  const obj=JSON.parse(body)
  if(plan.exact&&obj.full_name?.toLowerCase()!==plan.q.toLowerCase())throw Error('仓库标识不匹配')
  if(!plan.exact&&!Array.isArray(obj.items))throw Error('仓库检索响应格式不正确；结果未核实')
  // GitHub search reports completeness and total_count independently of
  // this bounded page. Unknown completeness and page truncation cannot
  // establish a single unambiguous target.
  const total=!plan.exact&&Number.isSafeInteger(obj.total_count)&&obj.total_count>=0?obj.total_count:undefined
  data.incomplete=!plan.exact&&(obj.incomplete_results!==false||obj.items.length>6||total!==undefined&&total!==obj.items.length)
  if(total!==undefined)data.totalCandidates=total
  data.results=(plan.exact?[obj]:obj.items).slice(0,6).map(r=>{
    if(typeof r?.full_name!=='string'||!repo.test(r.full_name)||privateResearchText(r.full_name,secrets)||r.private!==false)throw Error('仓库信息无效')
    const row={title:r.full_name,url:'https://github.com/'+r.full_name,excerpt:publicText(clean(r.description),450,secrets)}
    if(Number.isSafeInteger(r.stargazers_count)&&r.stargazers_count>=0)row.stars=r.stargazers_count
    for(const [k,v] of [['created',r.created_at],['pushed',r.pushed_at]])if(typeof v==='string'&&/^\d{4}-\d\d-\d\d(?:T[\d:.+Z-]+)?$/.test(v)&&v.length<=40&&Number.isFinite(Date.parse(v)))row[k]=v
    for(const [k,v] of [['language',r.language],['license',r.license?.spdx_id]])if(typeof v==='string'&&v&&v!=='NOASSERTION')row[k]=publicText(v,80,secrets)
    if(typeof r.archived==='boolean')row.archived=r.archived
    return row
  })
  if(plan.exact){
    try{
      const text=await get(plan.url+'/readme',signal,transport,'application/vnd.github.raw+json')
      const readme=publicText(text,8000,secrets)
      if(readme)data.readme=readme
      else{data.readmeUnavailable=true;data.readmeNote='README 为空'}
    }catch(e){
      abort.throwIfAborted();data.readmeUnavailable=true
      const code=/HTTP (\d{3})/.exec(e.message)?.[1]
      data.readmeNote=code?'README HTTP '+code:signal.aborted?'README 请求超时':'README 读取失败'
    }
  }
  return data
}
