import {test,expect} from 'bun:test'
import {deliveryPrimary,deliveryStatus,pageIdentity,versionForTarget,artifactVersion} from './artifact-page-routing.mjs'

test('HTML routing uses preference irrespective of stale metadata, content, or missing original snapshot',()=>{
  for(const name of ['工作台演示.HTML','A.HTM'])for(const state of [undefined,'changed','replaced','metadata','missing']){
    const receipt={name,state,canOpen:false}
    expect(deliveryPrimary(receipt,undefined)).toBe('page')
    expect(deliveryPrimary(receipt,'embedded')).toBe('page')
    expect(deliveryPrimary(receipt,'system')).toBe('systemBrowser')
  }
})
test('other formats retain native, snapshot, and context actions; missing file is revalidated rather than searched',()=>{
  expect(deliveryPrimary({name:'a.docx',state:'metadata',canOpen:true},'system')).toBe('open')
  expect(deliveryPrimary({name:'a.json',state:'changed',canOpen:false,previewId:'v'},'embedded')).toBe('preview')
  expect(deliveryPrimary({name:'a.bin',canOpen:false},'system')).toBe('menu')
  expect(deliveryPrimary({name:'a.md',state:'missing',canOpen:false,previewId:'v'},'system')).toBe('current')
  expect(deliveryStatus({state:'missing'})).toBe('找不到文件')
  expect(deliveryStatus({state:'metadata'})).toBe('')
  expect(deliveryStatus({state:'changed'})).toBe('文件已更新')
})
test('immutable historical snapshot is distinct from live page at same path',()=>{
  const html={id:'a',kind:'html',versions:[{turnId:'q',id:'v1',state:'snapshot'},{turnId:'q',id:'v2',state:'snapshot'}]}
  expect(versionForTarget([html],{turnId:'q',versionId:'v1'})).toBe(html)
  expect(versionForTarget([html],{turnId:'wrong',versionId:'v1'})).toBe(null)
  expect(versionForTarget([html,{...html,id:'other'}],{turnId:'q',versionId:'v1'})).toBe(null)
  expect(versionForTarget([html],{turnId:'q',deliveryId:'receipt'})).toBe(null)
  expect(artifactVersion(html,'pruned-version')).toBeNull()
  expect(artifactVersion(html,'v1').id).toBe('v1')
  const live=pageIdentity('a','receipt',null)
  expect(live).toBe(pageIdentity(null,'receipt',null))
  expect(live).not.toBe(pageIdentity('a','receipt','v1'))
  expect(live).not.toBe(pageIdentity('a','another',null))
})
