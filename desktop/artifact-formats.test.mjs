import {test,expect} from 'bun:test'
import {previewKind,canOpenNative,deliveryFallback} from './artifact-formats.mjs'
import {documentTextExtensions,documentStructuredExtensions,inspectDocument} from './attachments/document-parser.mjs'
import {referenceDocumentKind} from './attachments/document-limits.mjs'
import {buildArtifactPreview} from './artifact-preview.mjs'
import {artifactDocument} from './artifact-presentation.mjs'

test('all text extensions pass the actual attachment parser and preview with inert fixture content',async()=>{
  const formats=new Set()
  for(const ext of documentTextExtensions){
    const name='交付 (1).'+ext.toUpperCase(),kind=previewKind(ext)
    const text=kind==='html'?'<h1>Format772</h1><script>FORBIDDEN</script>':'Format772 <tag>'
    const input={name,bytes:Buffer.from(text)}
    const attachment=await inspectDocument(input)
    expect(attachment.kind).toBe('text')
    expect(attachment.sections[0].text).toContain('Format772')
    const preview=await buildArtifactPreview(input)
    expect(preview.kind).toBe(kind)
    const html=artifactDocument(preview)
    expect(html).toContain('Format772')
    expect(html).not.toContain('FORBIDDEN')
    if(kind==='html')expect(html).toContain('静态阅读视图')
    else expect(html).toContain('&lt;tag&gt;')
    formats.add(ext)
  }
  expect(formats.size).toBe(documentTextExtensions.length)
})
test('preview eligibility, attached bytes and native launch are independent decisions',async()=>{
  for(const ext of documentStructuredExtensions)expect(previewKind(ext)).toBe(ext==='pdf'?'pdf':'document')
  for(const ext of ['png','jpg','jpeg','webp'])expect(previewKind(ext)).toBe('image')
  for(const ext of ['html','htm','js','bat','cmd','ps1','sh','svg','exe'])expect(canOpenNative(ext)).toBe(false)
  for(const ext of ['gif','bmp','avif','svg','mmd','mermaid','mp3','wav','mp4','mkv','mov','zip','7z','rar','psd','ai','sqlite','bin']){
    const name='fixture.'+ext
    expect(referenceDocumentKind(name)).toBe('file')
    expect(previewKind(ext)).toBeNull()
    await expect(buildArtifactPreview({name,bytes:Buffer.from('plain')})).rejects.toThrow()
  }
  expect(canOpenNative('zip')).toBe(true)
  expect(canOpenNative('gif')).toBe(true)
  expect(canOpenNative('7z')).toBe(false)
})

test('fallback messages match the active delivery row, not just its suffix',async()=>{
  for(const [exts,label,native] of [
    ['svg','SVG',false],['mmd mermaid dot gv puml drawio','图表源码',false],
    ['gif bmp avif tif tiff','图片预览',true],
    ['mp3 wav flac m4a mp4 mov webm mkv','播放器',true],['aac ogg avi','播放器',false],
    ['zip','压缩包',true],['7z rar tar gz','压缩包',false]
  ])for(const ext of exts.split(' ')){
    const name='demo.'+ext.toUpperCase(),item={name,canOpen:canOpenNative(ext)}
    expect(item.canOpen).toBe(native)
    expect(previewKind(ext)).toBeNull()
    expect(referenceDocumentKind(name)).toBe('file')
    expect(deliveryFallback(item)).toContain(label)
    expect(deliveryFallback(item)).toContain(native?'系统应用':'复制路径')
    expect(deliveryFallback({...item,state:'changed'})).toBe('')
    expect(deliveryFallback({...item,canOpen:false})).not.toContain('系统应用')
    await expect(buildArtifactPreview({name,bytes:Buffer.from('dummy')})).rejects.toThrow()
  }
  for(const name of ['doc.pdf','graph.png','app.html','raw.xml','data.csv'])expect(deliveryFallback({name})).toBe('')
})
