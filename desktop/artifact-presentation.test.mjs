import {test,expect} from 'bun:test'
import {compareArtifactText,artifactDocument,checkedPreview} from './artifact-presentation.mjs'
test('diff decodes editor UTF-8/UTF-16, preserves removal/addition and stops at bounds',()=>{
  expect(compareArtifactText(Buffer.from('a\r\nb\n'),Buffer.from('\ufeffa\nc\n','utf16le')).lines).toEqual([{kind:'same',text:'a'},{kind:'remove',text:'b'},{kind:'add',text:'c'}])
  expect(compareArtifactText('a'.repeat(2000),'a'.repeat(2000)).truncated).toBe(true)
  expect(()=>compareArtifactText('a'.repeat(300000),'')).toThrow()
})
test('standalone local view serializes as text and omits unknown markup/foreign attrs',()=>{
  const p={kind:'html',name:'<sample>',tree:[{tag:'h1',text:'April & May',href:'https://example.invalid'},{tag:'unknown',text:'<sample>'}]}
  const h=artifactDocument(p)
  expect(h).toContain('<h1>April &amp; May</h1>');expect(h).toContain('&lt;sample&gt;')
  expect(h).not.toContain('example.invalid');expect(h).not.toContain('<sample>');expect(h).toContain("default-src 'none'")
  expect(artifactDocument({kind:'image',name:'photo',dataUrl:'https://example.invalid',width:1})).not.toContain('example.invalid')
})
test('private extract is not routed into the viewer',()=>{
  const p={kind:'document',sections:[{label:'Page 1',text:'fixture access test-0000-secret-value'}]}
  expect(()=>checkedPreview(p,['test-0000-secret-value'])).toThrow()
  expect(checkedPreview({...p,sections:[{text:'a normal page'}]},[]).kind).toBe('document')
})
