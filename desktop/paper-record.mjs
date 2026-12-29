// Typed registry metadata, never inferred from text in an ordinary search result.
export const paperDoi=/^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i
export const paperId=/^(?:\d{4}\.\d{4,5}|[a-z][a-z\d.-]*\/\d{7})(?:v[1-9]\d{0,4})?$/i
export const normTitle=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
export function checkedPaper(raw,target,clean){
  if(!raw||!target||typeof target.url!=='string'||!['arxiv','crossref'].includes(raw.registry))return
  if(!['title-match','candidate'].includes(raw.match))return
  const authors=Array.isArray(raw.authors)?raw.authors.slice(0,24).filter(x=>typeof x==='string').map(x=>clean(x,100)).filter(Boolean):[]
  const p={registry:raw.registry,match:raw.match,authors}
  if(raw.registry==='arxiv'){
    if(typeof raw.arxivId!=='string'||!paperId.test(raw.arxivId)||target.url!=='https://arxiv.org/abs/'+raw.arxivId)return
    p.arxivId=raw.arxivId
  }else if(typeof raw.doi!=='string'||!paperDoi.test(raw.doi)||target.url!=='https://doi.org/'+raw.doi.toLowerCase())return
  if(typeof raw.doi==='string'&&raw.doi.length<=180&&paperDoi.test(raw.doi)&&clean(raw.doi,180)===raw.doi)p.doi=raw.doi.toLowerCase()
  if(Number.isInteger(raw.year)&&raw.year>=1500&&raw.year<=2200)p.year=raw.year
  if(raw.authorsLimited===true)p.authorsLimited=true
  if(raw.abstractLimited===true)p.abstractLimited=true
  return p
}
