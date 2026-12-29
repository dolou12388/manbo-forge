import {test,expect} from 'bun:test'
import {prepareModelSearch,prepareSearch,lookup} from './research.mjs'
import {scholarlyLookup} from './academic-search.mjs'
import {checkedSourceFields,registerLookup} from './research-sources.mjs'
import {makeResearchPack} from './research-team.mjs'
import {citationCaution,webDepthLabel} from './research-citations.mjs'
const abort=new AbortController().signal
const prepare=(q='Attention Is All You Need',text='请使用网页搜索检索论文 Attention Is All You Need 的公开资料',args={})=>prepareModelSearch('web_search',{query:q,...args},[],'bing',text)
const atom=(...entries)=>'<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>'+entries.length+'</opensearch:totalResults>'+entries.join('')+'</feed>'
const entry=(title='Attention Is All You Need',author='Fixture Author',abs='Only abstract text.',id='1706.03762v7')=>'<entry><id>http://arxiv.org/abs/'+id+'</id><title>'+title+'</title><published>2017-06-12T17:57:34Z</published><author><name>'+author+'</name></author><summary>'+abs+'</summary></entry>'
const work=(title='Attention Is All You Need',doi='10.1234/sample')=>({type:'proceedings-article',title:[title],DOI:doi,author:[{given:'Fixture',family:'Author'}],abstract:'<jats:p>Deposited abstract, not full text.</jats:p>',published:{'date-parts':[[2017,6]]}})
const list=(...items)=>JSON.stringify({status:'ok','message-type':'work-list',message:{items}})
const ask=async(p,replies,signal=abort)=>{const requests=[];const d=await scholarlyLookup(p,signal,async(url,s,accept)=>{requests.push({url,accept});const b=replies.shift();if(b instanceof Error)throw b;return b},[],false);return {d,requests}}
const save=(p,d,turn='turn')=>{const a={role:'assistant',turnId:turn};const r=registerLookup(a,'session',p,d);Object.assign(a,r.fields);return {a,r}}
test('named paper gets a bounded academic plan; ordinary chat, direct engine commands, explicit engine restriction and private queries stay distinct',()=>{
  expect(prepare().scholarly).toBe(true)
  expect(prepare('Attention Is All You Need arxiv','查找论文《Attention Is All You Need》').title).toBe('attention is all you need')
  expect(prepare('paper towels','Find paper towels near me').scholarly).toBeUndefined()
  expect(prepare('Attention Is All You Need Vaswani 2017','查找 Attention Is All You Need 论文').title).toBe('attention is all you need')
  expect(prepare('x','search for a movie',{intent:'paper'}).scholarly).toBeUndefined()
  expect(prepare('x','只用必应检索论文',{intent:'paper'}).scholarly).toBeUndefined()
  expect(prepareSearch('web_search','Attention Is All You Need',[],'ddg').engine).toBe('ddg')
  expect(()=>prepare('api_key=synthetic')).toThrow()
  const plan=prepare();expect(plan.refined).toBe('attention need')
  expect(new URL(plan.url).hostname).toBe('export.arxiv.org')
  expect(new URL(plan.fallback).hostname).toBe('api.crossref.org')
})
test('user entry transport only reads the preapproved registry, binds authors, abstract and observation to the turn and never downloads a result URL',async()=>{
  const p=prepare(),calls=[]
  const d=await lookup(p,abort,async(u,opt)=>{
    expect(opt.redirect).toBe('error');expect(opt.credentials).toBe('omit')
    expect(Object.keys(opt.headers).sort()).toEqual(['User-Agent','accept'])
    calls.push(u)
    return new Response(atom(entry('Not All Attention Is All You Need'),entry().replace('</entry>','<link href="https://unrelated.example.net/article.pdf"/></entry>')))
  })
  expect(calls).toEqual([p.url]);const {a,r}=save(p,d)
  expect(r.records).toHaveLength(1)
  expect(r.records[0]).toMatchObject({title:'Attention Is All You Need',url:'https://arxiv.org/abs/1706.03762v7',paper:{registry:'arxiv',match:'title-match',authors:['Fixture Author'],arxivId:'1706.03762v7',year:2017},evidence:'paper-abstract',fullText:false})
  expect(r.records[0].paper.doi).toBeUndefined();expect(webDepthLabel(a.sources[0])).toBe('论文摘要')
  expect(checkedSourceFields(JSON.parse(JSON.stringify(a)),'session').sources).toEqual(a.sources)
  expect(makeResearchPack(a,'session',[],true).materials[0].evidence).toBe('paper-abstract')
  expect(save(p,d,'other-turn').a.sources[0].citeAs).not.toBe(a.sources[0].citeAs)
  expect(citationCaution(a.sources[0],'已阅读全文')).toContain('未提供全文')
})
test('low relevance reformulates once; same-title records with different authors/DOIs remain distinct and no full-text claim',async()=>{
  const p=prepare(),{d,requests}=await ask(p,[atom(entry('Unrelated dictionary')),list(work(),{...work(undefined,'10.1234/second'),author:[{family:'Other author'}],abstract:''},work('Wrong paper'))])
  expect(requests.map(x=>x.url)).toEqual([p.url,p.fallback])
  const {r}=save(p,d);expect(r.records).toHaveLength(2);expect(r.records[0].excerpt).toBe('Deposited abstract, not full text.')
  expect(r.records[1]).toMatchObject({evidence:'bibliographic-metadata',fullText:false,paper:{authors:['Other author'],doi:'10.1234/second'}})
  expect(citationCaution(r.records[0],'DOI 10.1234/sample')).toBe('')
  expect(citationCaution(r.records[0],'DOI 10.1234/second')).toContain('不符')
})
test('metadata missing or partial never promotes to exact match, negative or failed answers never trigger a third attempt',async()=>{
  const p=prepare(),missing=await ask(p,[atom(entry(undefined,'')),list()])
  expect(save(p,missing.d).r.records[0].paper.match).toBe('candidate')
  const absent=await ask(p,[atom(),list(work('Unrelated title'))])
  expect(absent.d.results).toHaveLength(0);expect(absent.requests).toHaveLength(2)
  const firstError=[Error('HTTP 429'),list(work())];await expect(ask(p,firstError)).rejects.toThrow('429');expect(firstError).toHaveLength(1)
  const challenge=['<html>verify</html>',list(work())];await expect(ask(p,challenge)).rejects.toThrow('arXiv');expect(challenge).toHaveLength(1)
  const partial=await ask(p,[atom(entry(undefined,'Fixture Author','')),Error('HTTP 403')]);expect(partial.d.fallbackUnavailable).toBe(true);expect(save(p,partial.d).r.records[0].evidence).toBe('bibliographic-metadata')
  const c=new AbortController();let count=0;await expect(scholarlyLookup(p,c.signal,async()=>{count++;c.abort();return atom()},[],false)).rejects.toThrow();expect(count).toBe(1)
})
test('ordinary snippets cannot promote themselves to paper summaries; credentials, malformed source identifiers, and forged paper targets cannot enter evidence',async()=>{
  const p=prepare(),{d}=await ask(p,[atom(entry(undefined,'Fixture Author','safe text','not-arxiv')),list({...work(),DOI:'https://bad.example.org'} )])
  expect(d.results).toHaveLength(0)
  const {d:valid}=await ask(p,[atom(entry(undefined,'Fixture Author','A public observation.')),list()])
  const secret=await ask(p,[atom(entry(undefined,'Fixture Author','cookie=secret-data')),list()]);const credentialRecord=save(p,secret.d).r.records[0];expect(JSON.stringify(credentialRecord)).not.toContain('secret-data');expect(credentialRecord.evidence).toBe('bibliographic-metadata')
  const general=save({web:true},valid).r.records;expect(general[0].paper).toBeUndefined();expect(general[0].evidence).toBe('search-snippet')
  const bad=save(p,{...valid,results:valid.results.map(row=>({...row,url:'https://other.example.org/fake'}))}).r.records[0]
  expect(bad.paper).toBeUndefined();expect(bad.evidence).toBe('search-snippet')
})
