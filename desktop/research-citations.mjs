// A resolver URL supplies an identifier, never proof of registration or title.
// Do not extract identity from untrusted snippets, search titles or host suffixes.
const doi=/^10\.\d{4,9}\/[-a-z0-9._;()/:]+$/i
export function linkedDoi(source){
  if(source.kind!=='web'||typeof source.url!=='string')return ''
  try{
    const u=new URL(source.url)
    if(u.protocol!=='https:'||!['doi.org','dx.doi.org'].includes(u.host)||u.username||u.password||u.search||u.hash)return ''
    const value=decodeURIComponent(u.pathname.slice(1))
    return doi.test(value)?value.toLowerCase():''
  }catch{return ''}
}
export function webDepthLabel(source){
  return source.paper?(source.excerpt?(source.paper.abstractLimited?'论文摘要节选':'论文摘要'):'论文题录'):(source.excerpt?'搜索摘要':'仅标题')
}
export function evidenceFields(source){
  if(source.kind!=='web')return {}
  const linkDoi=linkedDoi(source)
  if(source.paper)return {evidence:source.excerpt?.trim()?'paper-abstract':'bibliographic-metadata',fullText:false}
  return {evidence:source.excerpt?.trim()?'search-snippet':'title-only',fullText:false,...(linkDoi?{linkDoi}:{})}
}

const plain=text=>text.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase()
const percentages=text=>text.match(/(?<![\d.,])[-+−]?\d+(?:[.,]\d+)?\s*%/g)?.map(s=>s.replace(/\s/g,''))||[]
// Bounded lexical checks on the adjacent claim only. No match here is a
// positive judgment of identity, completeness or semantic support.
export function citationCaution(source,claim){
  if(source.kind!=='web'||!claim)return ''
  const text=plain(claim.slice(-400)),excerpt=plain(source.excerpt||'')
  const ids=[...text.matchAll(/\b10\.\d{4,9}\/[-a-z0-9._;()/:]+/gi)].map(m=>m[0].replace(/[.;:]+$/,'').replace(/\)$/,v=>m[0].includes('(')?v:''))
  if(ids.length===1){
    const target=source.paper?.doi||linkedDoi(source)
    if(!target)return '来源链接无法核对 DOI'
    if(ids[0]!==target)return 'DOI 与来源链接不符'
  }
  if(source.titleChanged)return '同一链接的题名记录不一致'
  const titles=[...text.matchAll(/《([^《》\n]+)》/g)]
  if(titles.length===1&&!plain(source.title||'').includes(titles[0][1].trim()))return '题名与搜索结果待核对'
  if(/(?:已(?:经)?(?:阅读|通读|核对|查阅|核实)(?:了)?(?:论文|文章)?全文|全文(?:证明|证实|明确指出)|reviewed the full text|full.text (?:confirms|verified))/.test(text))return '本条来源未提供全文'
  if(!excerpt)return source.paper?'仅有论文题录，未取得摘要或全文':'仅有检索标题，未取得摘要或全文'
  const uncertain=/cannot (?:establish|infer|prove) (?:a )?caus|does not (?:establish|imply) caus|(?:不能|无法|不足以|未能)(?:证明|确定|推断|说明|建立).{0,10}因果/.test(excerpt)
  if(uncertain&&/(?:证明|证实).{0,24}(?:导致|引起|存在因果关系)|(?:proves?|establishes?) (?:a )?causal/.test(text)&&!/(?:不能|无法|未能|不足以)(?:证明|证实)|does not (?:prove|establish)/.test(text))return '摘录明确限制了因果推断'
  for(const match of text.matchAll(/“([^”\n]{6,})”|"([^"\n]{6,})"/g)){
    if(!excerpt.includes(match[1]||match[2]))return '检索摘录中未找到该引文'
  }
  const seen=new Set(percentages(excerpt))
  if(percentages(text).some(n=>!seen.has(n)))return '检索摘录中未找到该比例'
  return ''
}

// This plugin consumes only the current turn's validated registry. Markdown
// links (including references), raw HTML and code remain ordinary Markdown.
export function sourceCitations(sources){
  const ids=new Map(sources.map(s=>[s.citeAs||s.id,s.id]))
  const scoped=sources.some(s=>s.citeAs)
  let context=''
  const skip=new Set(['a','pre','code','img'])
  function split(node){
    if(node.type==='text'){
      const text=node.value
      if(!scoped&&!text.includes('[S'))return [node]
      const nodes=[]
      let cursor=0
      for(const match of text.matchAll(/\[(S\d{1,3}(?:-[a-f0-9]{10})?)\]/g)){
        const id=ids.get(match[1])
        if(!id&&!scoped&&!match[1].includes('-'))continue
        const claim=id?(context+text.slice(Math.max(0,match.index-400),match.index)).slice(-400).trimEnd().replace(/[。！？.!?]+$/,'').split(/[。！？\n]|[.!?]\s+/).at(-1):''
        if(cursor<match.index)nodes.push({type:'text',value:text.slice(cursor,match.index)})
        const properties=id?{'data-source-citation':id,'data-source-claim':claim}:{'data-source-unbound':true}
        nodes.push({type:'element',tagName:'span',properties,children:[{type:'text',value:'['+(id||match[1].split('-')[0])+']'}]})
        cursor=match.index+match[0].length
      }
      if(scoped)context=(context+text.slice(-400)).slice(-400)
      if(!nodes.length)return [node]
      if(cursor<text.length)nodes.push({type:'text',value:text.slice(cursor)})
      return nodes
    }
    if(node.type==='element'&&['p','li','td','th','br','hr','pre','blockquote','h1','h2','h3','h4','h5','h6'].includes(node.tagName))context=''
    if((node.type==='root'||node.type==='element'&&!skip.has(node.tagName))&&Array.isArray(node.children))node.children=node.children.flatMap(split)
    return [node]
  }
  return tree=>{context='';split(tree)}
}
