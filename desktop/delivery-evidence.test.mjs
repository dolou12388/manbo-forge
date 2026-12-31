import {test,expect} from 'bun:test'
import {deliveryEvidence,previewEvidence,recordPreview,observeEvidence} from './delivery-evidence.mjs'

test('existence, byte verification, version display and explicit user assessment are independent',()=>{
  const row={id:'id',previewId:'v',canOpen:true}
  expect(deliveryEvidence(row)).toEqual({file:'文件存在',content:'待核验',render:'未预览',goal:'待用户确认',verified:false})
  expect(deliveryEvidence(row,'预览已显示','yes').goal).toBe('待用户确认')
  const verified={...row,contentVerified:true}
  expect(deliveryEvidence(verified,'预览已显示').goal).toBe('待用户确认')
  expect(deliveryEvidence(verified,'预览已显示','no').goal).toBe('用户标记未达成')
  expect(deliveryEvidence(verified,'预览已显示','yes').goal).toBe('用户确认达成')
  expect(deliveryEvidence({canOpen:true},'预览已显示').render).toBe('无交付版预览')
  expect(deliveryEvidence({...row,checkFailed:true}).content).toBe('核验失败')
  for(const state of ['missing','changed','replaced']){
    const value=deliveryEvidence({...verified,state},'只读页已加载','yes')
    expect(value.verified).toBe(false)
    expect(value.goal).toBe('待用户确认')
    expect(value.render).toBe('只读页已加载')
    expect(value.file).not.toBe('文件存在')
  }
})
test('render observations are bounded and never shared across sessions, turns or versions',()=>{
  let notifications=0
  const stop=observeEvidence(()=>notifications++)
  recordPreview('s','t','v','done')
  recordPreview('s','t','v','done')
  expect(previewEvidence('s','t','v')).toBe('done')
  expect(previewEvidence('other','t','v')).toBeUndefined()
  expect(previewEvidence('s','other','v')).toBeUndefined()
  expect(previewEvidence('s','t','next')).toBeUndefined()
  stop()
  for(let i=0;i<256;i++)recordPreview('s','t','next'+i,'done')
  expect(notifications).toBe(1)
  expect(previewEvidence('s','t','v')).toBeUndefined()
})
