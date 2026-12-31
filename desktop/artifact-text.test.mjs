import {configTree} from './artifact-config.mjs'
import {test,expect} from 'bun:test'
import {segmentChars,textSegment} from './artifact-text.mjs'

test('all text segments concatenate exactly with continuous line numbers and intact unicode',()=>{
  for(const text of ['', 'a\r\n'.repeat(900)+'尾', 'x'.repeat(segmentChars-1)+'😀!'+'z'.repeat(90000),'a'.repeat(segmentChars-1)+'\r\n下一行']){
    const {pages}=textSegment(text)
    let raw=''
    for(let page=1;page<=pages;page++){
      const part=textSegment(text,{page})
      expect(part.firstLine).toBe(raw.split(/\r\n?|\n/).length)
      expect(part.text).not.toMatch(/[\ud800-\udbff]$|\r$/)
      raw+=part.text
    }
    expect(raw).toBe(text)
  }
})
test('exact literal hits span segments and reach the end past the former truncation limit',()=>{
  const query='[test].*中文',text='a'.repeat(segmentChars-3)+query+'\n'.repeat(900)+'x'.repeat(150000)+query
  const one=textSegment(text,{query}),two=textSegment(text,{query,hit:2})
  expect(one.total).toBe(2);expect(two.page).toBeGreaterThan(5)
  expect(one.text.slice(one.match,one.match+one.length)).toBe(query)
  expect(two.text.slice(two.match)).toBe(query)
  expect(two.firstLine).toBe(901)
  expect(textSegment(text,{query:'missing'}).total).toBe(0)
  expect(textSegment(text,{query,hit:3})).toEqual(one)
  for(const bad of [{hit:0},{query:'\n'},{query:'x'.repeat(161)},{query:{}},{page:9},{page:1.2}])
    expect(()=>textSegment('abc',bad)).toThrow()
})

test('configuration projection limits depth and rejects malformed inputs or aliases',()=>{
  expect(configTree('json','{"items":[1,"two"]}').children[0].children[1]).toEqual({label:'[1]',value:'"two"'})
  expect(configTree('yaml','site:\n  enabled: true').children[0].children[0].value).toBe('true')
  expect(configTree('toml','[local.server]\nport = 8010 # port\nname = "tag#1"\nlist = [1,2]').children[0].children[0].children[1].value).toBe('"tag#1"')
  for(const [fmt,source] of [
    ['json','{"a":NaN}'],['json','{"bad":9007199254740993}'],['json','['.repeat(45)+'0'+']'.repeat(45)],
    ['json',JSON.stringify(Array(1600).fill(false))],['yaml','loop: &a [*a]'],['yaml','---\na: !custom value'],
    ['yml','foo: {'],['toml','x=1\nx=2'],['toml','[bad\nx=2'],['toml','[a]\nx="y"\n[a]\nz=1'],
    ['toml','a=5\n[a]\nx=1'],['xml','<!DOCTYPE a SYSTEM "file:///never"><a/>'],['js','{}']
  ])expect(configTree(fmt,source)).toBeNull()
})

test('search cannot end a segment inside a surrogate pair',()=>{
  expect(()=>textSegment('😀',{query:'\ud83d'})).toThrow()
  expect(textSegment('😀',{query:'😀'}).total).toBe(1)
})
