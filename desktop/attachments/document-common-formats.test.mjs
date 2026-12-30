import {test,expect} from 'bun:test'
import {inspectDocument,documentKind,documentStructuredExtensions} from './document-parser.mjs'
import {buildArtifactPreview} from '../artifact-preview.mjs'
import fixture from '../verify-workspace-document-fixture.json'
const expected={doc:'FORGE LEGACY DOC 中文正文',xls:'SECOND SHEET 8174',ppt:'FORGE_BODY_1 中文正文',rtf:'FORGE LEGACY DOC 中文正文',odt:'FORGE LEGACY DOC 中文正文',ods:'SECOND SHEET 8174',odp:'FORGE ODP 第一页'}
test('actual independent writer inputs through unified format routing and safe artifact text projection',async()=>{
  for(const [kind,marker] of Object.entries(expected)){
    const name='离线验收.'+kind,bytes=Buffer.from(fixture[kind],'base64')
    expect(documentKind(name)).toBe(kind)
    const result=await inspectDocument({name,bytes})
    expect(result.kind).toBe(kind);expect(result.truncated).toBe(false)
    expect(result.sections.map(s=>s.text).join('\n')).toContain(marker)
    const preview=await buildArtifactPreview({name,bytes},{inspectDocument})
    expect(preview.kind).toBe('document');expect(preview.sections.map(s=>s.text).join('\n')).toContain(marker)
    expect(JSON.stringify(preview)).not.toContain('0M8R4KGxGuEA')
    await expect(inspectDocument({name,bytes:Buffer.from('invalid binary')})).rejects.toThrow()
  }
})
test('unsupported macro/prior/proprietary formats remain references rather than silently reinterpreted as XML or text',()=>{
  expect(documentStructuredExtensions).toHaveLength(11)
  for(const kind of ['docm','xlsm','pptm','xlsb','wps','et','dps','zip','epub'])expect(()=>documentKind('a.'+kind)).toThrow('不支持')
})
