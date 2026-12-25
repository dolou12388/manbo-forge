import {test,expect} from 'bun:test'
import {sourceCitations} from './research-citations.mjs'
const t=value=>({type:'text',value})
const e=(tagName,...children)=>({type:'element',tagName,children,properties:{}})
const root=(...children)=>({type:'root',children})
function ids(node){return [node.properties?.['data-source-citation'],...(node.children||[]).flatMap(ids)].filter(Boolean)}
test('cite only known exact token IDs, preserve unmatched text',()=>{
  const tree=root(e('p',t('A [S1] [S12] [S2] [S99] [S01] [s1]')))
  sourceCitations([{id:'S1'},{id:'S12'}])(tree)
  expect(ids(tree)).toEqual(['S1','S12'])
  expect(tree.children[0].children.at(-1).value).toBe(' [S2] [S99] [S01] [s1]')
})
test('plain nested markdown text allowed, links and code/raw untouched',()=>{
  const raw={type:'raw',value:'<span data-source-citation="S1">[S1]</span>'}
  const tree=root(e('p',e('em',t('[S1]')),e('a',e('strong',t('[S1]'))),e('code',t('[S1]')),e('pre',e('code',t('[S1]'))),raw))
  sourceCitations([{id:'S1'}])(tree)
  expect(ids(tree)).toEqual(['S1'])
  expect(tree.children[0].children.at(-1)).toEqual(raw)
})
test('without registry there are no citation labels',()=>{
  const tree=root(e('p',t('[S1]')))
  const old=structuredClone(tree)
  sourceCitations([])(tree)
  expect(tree).toEqual(old)
})
