import {test,expect} from 'bun:test'
import {registerLookup,checkedSourceFields} from './research-sources.mjs'
import {makeResearchPack} from './research-team.mjs'
import {sourceCitations} from './research-citations.mjs'
import * as citations from './research-citations.mjs'

const hit={url:'https://doi.org/10.1234/demo.a',title:'Synthetic study',excerpt:'Only 15% of participants returned.'}
function lookup(turnId,rows=[hit]){
  const answer={role:'assistant',turnId}
  const reg=registerLookup(answer,'session',{web:true},{checkedAt:'2026-01-01T00:00:00Z',results:rows})
  Object.assign(answer,reg.fields)
  return {answer,reg,first:answer.sources[0]}
}

test('two titles on one link retain the original and flag the conflict for both reader and model',()=>{
  const {answer,first}=lookup('t')
  const repeated=registerLookup(answer,'session',{web:true},{checkedAt:'2026-01-04T00:00:00Z',results:[{...hit,title:'Different version',excerpt:'99%'}]})
  expect(repeated.records[0]).toMatchObject({citeAs:first.citeAs,title:hit.title,excerpt:hit.excerpt,titleChanged:true,observation:'retained-first'})
  const after=checkedSourceFields({...answer,...repeated.fields},'session').sources[0]
  expect(after.titleChanged).toBe(true)
  expect(citations.citationCaution(after,'比例为 15%')).toContain('题名')
})
test('explicit uncertainty in a snippet is not evidence of causality',()=>{
  const source={...hit,kind:'web',excerpt:'This observational study cannot establish causality.'}
  expect(citations.citationCaution(source,'该研究证明该因素导致疾病')).toContain('因果')
  expect(citations.citationCaution(source,'不能证明存在因果关系')).toBe('')
  expect(citations.citationCaution({...source,excerpt:'相关性研究，不能推断因果。'},'研究证实二者存在因果关系')).toContain('因果')
})
test('scope checks include formatted text before sentence-final citations; unrelated paragraphs and code are isolated',()=>{
  const {first}=lookup('t')
  const token='['+first.citeAs+']'
  const t=value=>({type:'text',value})
  const el=(tagName,...children)=>({type:'element',tagName,children})
  const p=el('p',t('Ratio '),el('strong',t('5%')),t('. '+token))
  const q=el('p',t('15%。'+token))
  const raw=el('code',t(token)),link=el('a',t(token))
  sourceCitations([first])({type:'root',children:[p,q,raw,link]})
  const check=row=>citations.citationCaution(first,row.children.at(-1).properties['data-source-claim'])
  expect(check(p)).toContain('比例');expect(check(q)).toBe('')
  expect(raw.children).toEqual([t(token)]);expect(link.children).toEqual([t(token)])
})
test('old web labels cannot activate an unrelated web result; invalid tokens never become a registered link',()=>{
  const a=lookup('a'),b=lookup('b',[{...hit,url:'https://example.org/other'}])
  expect(marks(b.answer.sources,'['+a.first.citeAs+'] [S1] [S99]')).toEqual([])
  expect(marks(b.answer.sources,'['+b.first.citeAs+']')).toEqual(['S1'])
  expect(marks([], '['+a.first.citeAs+']')).toEqual([])
})

function marks(sources,value){
  const tree={type:'root',children:[{type:'text',value}]}
  sourceCitations(sources)(tree)
  return tree.children.map(n=>n.properties?.['data-source-citation']).filter(Boolean)
}
test('new web IDs are unambiguous across turns, even for identical URLs; old registries keep existing links',()=>{
  const a=lookup('first'),b=lookup('second')
  expect(marks(b.answer.sources,'stale [S1]')).toEqual([])
  expect(a.first.citeAs).toMatch(/^S1-[a-f0-9]{10}$/)
  expect(a.first.citeAs).not.toBe(b.first.citeAs)
  expect(marks(b.answer.sources,'['+a.first.citeAs+'] ['+b.first.citeAs+'] [S99]')).toEqual(['S1'])
  const legacy={...a.first};delete legacy.citeAs
  expect(marks([legacy],'[S1]')).toEqual(['S1'])
  const saved=JSON.parse(JSON.stringify(a.answer))
  expect(checkedSourceFields(saved,'session').sources).toEqual(a.answer.sources)
  saved.sources[0].url='https://example.org/other'
  expect(checkedSourceFields(saved,'session')).toEqual({})
})
test('registered evidence states reading depth and DOI origin without trusting snippet claims',()=>{
  const {reg,answer,first}=lookup('t',[hit,{title:'DOI 10.1234/fake',url:'https://example.org/item',doi:'10.1234/fake',verified:true,excerpt:''}])
  expect(reg.records[0]).toMatchObject({evidence:'search-snippet',linkDoi:'10.1234/demo.a',fullText:false})
  expect(reg.records[1]).toMatchObject({evidence:'title-only',fullText:false})
  expect(reg.records[1].linkDoi).toBeUndefined()
  expect(reg.records[1].verified).toBeUndefined()
  const pack=makeResearchPack(answer,'session',[],true)
  expect(pack.materials[0].citeAs).toBe(first.citeAs)
  expect(pack.materials[0].evidence).toBe('search-snippet')
  expect(pack.materials[1].evidence).toBe('title-only')
})
test('citation cautions distinguish DOI, title, quote, numeric and full text overclaims without certifying any claim',()=>{
  const source=lookup('t').first
  const check=claim=>citations.citationCaution(source,claim)
  expect(check('DOI 10.1234/demo.b')).toContain('DOI')
  expect(check('《Different title》 DOI 10.1234/demo.a')).toContain('题名')
  expect(check('已阅读全文，结果如下')).toContain('全文')
  expect(check('比例为 5%')).toContain('比例')
  expect(check('原文写道“an invented quotation”')).toContain('引文')
  for(const text of ['DOI 10.1234/DEMO.A','仅据搜索摘要，比例为 15%','“Only 15% of participants returned.”','《Synthetic study》'])expect(check(text)).toBe('')
  expect(citations.citationCaution({...source,url:'https://doi.org.example.org/10.1234/demo.a'},'DOI 10.1234/demo.a')).toContain('DOI')
})
