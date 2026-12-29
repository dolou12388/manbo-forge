// An approved bibliographic lookup never follows a URL from a result. All
// outbound GET destinations, projection fields and the fallback query are known
// BEFORE approval. HTTP failure, parser failure and cancellation do not retry.
import {parseDocument,DomUtils} from 'htmlparser2'
import {setTimeout as delay} from 'node:timers/promises'
import {normTitle,paperDoi,paperId} from './paper-record.mjs'
import {publicText} from './research-sources.mjs'

const generalOnly=/(?:仅用|只用|仅限|不要使用|不要用|不查|only\s+(?:use|search)|do not use|without)\s*(?:必应|百度|网页搜索|Bing|Baidu|DuckDuckGo|arXiv|Crossref)/i
const academic=/论文|文献|期刊|预印本|学术|\b(?:paper|papers|academic|literature|preprint|arxiv|crossref)\b/i
const scholarlyContext=/论文|文献|期刊|预印本|学术|\b(?:academic|preprint|arxiv|crossref|scholarly|bibliographic)\b|\b(?:research|conference|journal)\s+papers?\b|\bpapers?\s+(?:titled|entitled|by|on|about|["“])/i
const seek=/搜索|检索|查找|查一?下|查阅|查询|找|检|搜|\b(?:search|find|locate|look\s*up|retrieve)\b/i
const secondaryStop=new Set('a an the is are of and to for in on with via by from as at be all you we it'.split(' '))
function keywords(s){return normTitle(s).split(' ').filter(x=>x&&!secondaryStop.has(x))}
export function academicPlan(plan,prompt,requested=false){
  if(!plan.web||typeof prompt!=='string'||!academic.test(prompt)||generalOnly.test(prompt)||(!requested&&(!seek.test(prompt)||!scholarlyContext.test(prompt))))return plan
  // Narrow a search to the exact user-supplied title if the model appended "arxiv"/etc.
  // Never take additional private text from the prompt into the approved outgoing query.
  const needle=normTitle(plan.q)
  const quoted=Array.from(prompt.slice(0,16000).matchAll(/[《“"]([^》”"\r\n]{2,140})[》”"]/g),m=>m[1])
    .find(title=>(' '+needle+' ').includes(' '+normTitle(title)+' ')&&normTitle(title).length>=2)
  const trimmed=(quoted?normTitle(quoted):plan.q).replace(/^(?:arxiv|crossref|论文|文献)\s*[:：]?\s+/i,'').replace(/\s+(?:arxiv|crossref|paper|abstract|论文|摘要)(?:\s+(?:arxiv|paper|abstract|PDF|论文|摘要))*$/i,'')
  let title=normTitle(trimmed)
  const userWords=normTitle(prompt.slice(0,24000))
  if(!quoted&&!userWords.includes(title)){
    // Providers sometimes append an inferred author/year to an unquoted title.
    // Only strip short adornments when the remaining title actually occurs in the request.
    const w=title.split(' ')
    outer:for(let n=w.length-1;n>=3&&w.length-n<=4;n--){
      for(let i=0;i+n<=w.length;i++){
        const phrase=w.slice(i,i+n).join(' ')
        if(keywords(phrase).length>=2&&userWords.includes(phrase)){title=phrase;break outer}
      }
    }
  }
  if(title.length<2||!requested&&!quoted&&!normTitle(prompt).includes(title))return plan
  const refined=keywords(title).slice(0,18).join(' ')||title
  const primary='https://export.arxiv.org/api/query?search_query='+encodeURIComponent('ti:"'+title+'"')+'&start=0&max_results=6'
  const fallback='https://api.crossref.org/works?query.title='+encodeURIComponent(refined)+'&rows=6&select=DOI,title,author,abstract,type,published'
  return {...plan,scholarly:true,title,refined,url:primary,fallback,label:'学术检索 · arXiv / Crossref'}
}
const text=n=>DomUtils.textContent(n||[]).replace(/\s+/g,' ').trim()
const children=(n,name)=>(n?.children||[]).filter(x=>x.type==='tag'&&x.name===name)
const child=(n,name)=>children(n,name)[0]
const xmlText=(n,k)=>text(child(n,k))
const absLimit=3200
function material(title,url,authors,abs,paper,q,secrets){
  if(!title||!url)return null
  const target=normTitle(q),actual=normTitle(title),tokens=keywords(target),others=new Set(keywords(actual))
  // Exact and plausible candidates remain distinct. A few overlapping stopwords
  // or a near-titled article must never be certified as the requested paper.
  const overlap=tokens.filter(x=>others.has(x)).length
  if(target!==actual&&(!tokens.length||overlap/tokens.length<.75))return null
  const clean=(v,n)=>publicText(v,n,secrets)
  const listed=authors.slice(0,24).map(a=>clean(a,100)).filter(x=>x&&!x.includes('[已隐去敏感内容]'))
  const safeAbstract=clean(abs,absLimit),excerpt=safeAbstract==='[已隐去敏感内容]'?'':safeAbstract,label=clean(title,180)
  if(!label||label.includes('[已隐去敏感内容]'))return null
  return {title:label,url,excerpt,paper:{...paper,authors:listed,...(authors.length>24?{authorsLimited:true}:{}),
    match:target===actual&&listed.length?'title-match':'candidate',...(abs.length>absLimit?{abstractLimited:true}:{})}}
}
function arxiv(body,q,secrets){
  const xml=parseDocument(body,{xmlMode:true}),feed=child(xml,'feed')
  if(!feed||feed.attribs?.xmlns!=='http://www.w3.org/2005/Atom')throw Error('arXiv 未返回有效题录')
  const entries=children(feed,'entry')
  if(entries.some(e=>xmlText(e,'id').includes('api/errors')||xmlText(e,'title')==='Error'))throw Error('arXiv 拒绝了检索请求')
  if(!entries.length&&xmlText(feed,'opensearch:totalResults')!=='0')throw Error('arXiv 结果不完整，未换源重试')
  return entries.slice(0,6).map(e=>{
    const m=/^https?:\/\/arxiv\.org\/abs\/(.+)$/i.exec(xmlText(e,'id'))
    if(!m||!paperId.test(m[1]))return null
    const id=m[1],doi=xmlText(e,'arxiv:doi'),year=Number(xmlText(e,'published').slice(0,4))
    return material(xmlText(e,'title'),'https://arxiv.org/abs/'+id,children(e,'author').map(a=>xmlText(a,'name')),xmlText(e,'summary'),
      {registry:'arxiv',arxivId:id,...(paperDoi.test(doi)?{doi}:{}),year},q,secrets)
  }).filter(Boolean)
}
const stripMarkup=s=>typeof s==='string'?text(parseDocument(s.slice(0,24000))):''
function crossref(body,q,secrets){
  const doc=JSON.parse(body)
  if(doc.status!=='ok'||doc['message-type']!=='work-list'||!Array.isArray(doc.message?.items))throw Error('Crossref 未返回有效题录')
  const types=new Set(['journal-article','proceedings-article','posted-content','book-chapter','report','dissertation','monograph','book','reference-entry'])
  return doc.message.items.slice(0,6).map(r=>{
    if(!r||!types.has(r.type)||typeof r.DOI!=='string'||!paperDoi.test(r.DOI)||!Array.isArray(r.title))return null
    const authors=(Array.isArray(r.author)?r.author:[]).filter(Boolean).map(a=>[a.given,a.family].filter(x=>typeof x==='string'&&x).join(' ')||(typeof a.name==='string'?a.name:''))
    return material(stripMarkup(r.title[0]),'https://doi.org/'+r.DOI.toLowerCase(),authors,stripMarkup(r.abstract),
      {registry:'crossref',doi:r.DOI,year:r.published?.['date-parts']?.[0]?.[0]},q,secrets)
  }).filter(Boolean)
}
// The public arXiv API requests one connection and at least three seconds
// between calls. Tasks waiting for that slot share the original deadline.
let lastStart=0,lane=Promise.resolve()
function arxivRequest(fn,signal){
  const task=lane.then(async()=>{
    signal.throwIfAborted()
    const wait=3000-(performance.now()-lastStart)
    if(lastStart&&wait>0)await delay(wait,undefined,{signal})
    signal.throwIfAborted();lastStart=performance.now();return fn()
  })
  lane=task.catch(()=>{})
  return task
}
export async function scholarlyLookup(plan,signal,get,secrets,pace=true){
  const fetchFirst=()=>get(plan.url,signal,'application/atom+xml')
  const first=arxiv(pace?await arxivRequest(fetchFirst,signal):await fetchFirst(),plan.title,secrets)
  const enough=first.some(r=>r.paper.match==='title-match'&&r.excerpt)
  let second=[],fallbackUnavailable=false
  if(!enough){
    signal.throwIfAborted()
    try{second=crossref(await get(plan.fallback,signal,'application/json'),plan.title,secrets)}
    catch(e){
      signal.throwIfAborted()
      if(!first.length)throw e
      fallbackUnavailable=true // Preserve the first receipt, never retry this run.
    }
  }
  const rows=[...first,...second].sort((a,b)=>Number(b.paper.match==='title-match')-Number(a.paper.match==='title-match')||Number(!!b.excerpt)-Number(!!a.excerpt))
  const matches=rows.filter(r=>r.paper.match==='title-match'),distinct=new Map()
  for(const r of matches.length?matches:rows)if(!distinct.has(r.url))distinct.set(r.url,r)
  return {...(fallbackUnavailable?{fallbackUnavailable:true}:{}),checkedAt:new Date().toISOString(),engine:enough?'arXiv':'arXiv / Crossref',academicQueries:enough?1:2,
    results:[...distinct.values()].slice(0,6)}
}
