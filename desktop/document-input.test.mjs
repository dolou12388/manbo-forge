import {describe,test,expect} from 'bun:test'
import {RAW_IMAGE_BYTES} from './image-input.mjs'
import {documentBudget,documentLabel,documentSendIssue,isImageFile,planAttachments,planDocuments,MAX_DOCUMENT_BYTES,MAX_DOCUMENT_COUNT,MAX_REFERENCE_BYTES} from './document-input.mjs'
const file=(name='example.pdf',size=10,type='')=>({name,size,type})
describe('file attachment renderer preflight',()=>{
  test('mixed file selection keeps relative order; no HTML/URL or filesystem paths',()=>{
    const pdf=file('a.PDF'),code=file('index.html'),pic=file('sample.png',1,'image/png'),second=file('b.xlsx')
    expect(planAttachments([pdf,pic,code,second])).toEqual({images:[pic],documents:[pdf,code,second]})
    expect(isImageFile(file('hi.txt',10,'image/jpeg'))).toBeTrue()
    expect(isImageFile(file('data.webp'))).toBeTrue()
    expect(isImageFile(file('scan.pdf',10,'application/pdf'))).toBeFalse()
    for(const name of ['a','a.exe','a.zip','成绩.docm','a.pptm','a.xlsb'])expect(planDocuments([file(name)])[0].reference).toBeTrue()
    expect(planDocuments([file('table.csv'),file('slides.pptx'),file('contract.docx'),file('run.ps1')])).toHaveLength(4)
    for(const ext of ['doc','xls','ppt','rtf','odt','ods','odp'])expect(planDocuments([file('中文.'+ext)])[0].reference).toBeFalse()
    for(const name of ['https://example.com/a.pdf','C:\\Users\\private\\a.txt','/etc/private.txt','bad\u0000.txt','a.webp'])expect(()=>planDocuments([file(name)])).toThrow()
  })
  test('counts and combined raw-byte budget include previously selected files and images',()=>{
    expect(()=>planDocuments([file()],MAX_DOCUMENT_COUNT)).toThrow(/20/)
    expect(()=>planDocuments([file('a.txt',0)])).toThrow()
    expect(planDocuments([file('a.txt',MAX_DOCUMENT_BYTES+1)])[0].reference).toBeTrue()
    expect(()=>planDocuments([file('a.txt',MAX_REFERENCE_BYTES+1)])).toThrow(/512/)
    expect(planDocuments([file('a.txt',MAX_DOCUMENT_BYTES),file('b.txt',MAX_DOCUMENT_BYTES),file('c.txt',1)]).map(x=>x.reference)).toEqual([false,false,true])
    expect(planAttachments([file('a.txt',MAX_DOCUMENT_BYTES),file('b.png',MAX_DOCUMENT_BYTES,'image/png')])).toHaveProperty('documents')
    expect(()=>planAttachments([file('b.png',MAX_DOCUMENT_BYTES,'image/png')],[],[{rawBytes:MAX_DOCUMENT_BYTES+1}])).toThrow(/32/)
    const f=file('a.txt',MAX_DOCUMENT_BYTES)
    expect(planAttachments([f],[{rawBytes:MAX_DOCUMENT_BYTES+1}]).localFiles.has(f)).toBeTrue()
    expect(planAttachments([f],[],[{localReference:true,rawBytes:MAX_REFERENCE_BYTES}]).localFiles).toBeUndefined()
    expect(()=>planAttachments([file()],[{},{}],Array(18).fill({}))).toThrow(/20/)
    for(const [name,type] of [['预览.svg','image/svg+xml'],['图片.heic','image/heic'],['a.gif','image/gif']]){
      const unknown=file(name,100,type),plan=planAttachments([unknown])
      expect(plan.images.length).toBe(0);expect(plan.localFiles.has(unknown)).toBeTrue()
    }
    expect(()=>planAttachments([file('错配.png',1,'image/gif')])).toThrow(/PNG/)
  })
  test('oversize image extension uses only a bounded native reference, not visual bytes',()=>{
    for(const name of ['图片.png','报告 1.JPG','手机.jpeg','示例.webp']){
      const image=file(name,RAW_IMAGE_BYTES,'')
      const inline=planAttachments([image]);expect(inline.images).toEqual([image]);expect(inline.documents).toEqual([])
      for(const size of [RAW_IMAGE_BYTES+1,MAX_REFERENCE_BYTES]){
        const large=file(name,size,'');const plan=planAttachments([large])
        expect(plan.images).toEqual([]);expect(plan.documents).toEqual([large]);expect(plan.localFiles.has(large)).toBeTrue()
      }
      expect(()=>planAttachments([file(name,MAX_REFERENCE_BYTES+1)])).toThrow(/512/)
    }
    expect(()=>planAttachments([file('图片.png',RAW_IMAGE_BYTES,'image/gif')])).toThrow(/PNG/)
    expect(documentLabel({localReference:true,kind:'file',name:'图片.png',rawBytes:RAW_IMAGE_BYTES+1})).toContain('未作为视觉输入')
  })
  test('search blocked for all file turns; no implicit loss of files while importing',()=>{
    for(const command of ['/github','/search','/bing','/baidu','/ddg'])expect(documentSendIssue({count:1,command})).toMatch(/搜索引擎/)
    expect(documentSendIssue({count:1,command:null})).toBe('')
    expect(documentSendIssue({count:0,command:'/search'})).toBe('')
    expect(documentSendIssue({count:0,working:true})).toMatch(/处理附件/)
    expect(documentSendIssue({count:0,failed:true})).toMatch(/导入结果/)
  })
  test('model excerpt and scanner metadata, do not conflate with full local content',()=>{
    expect(documentBudget([{chars:15000},{chars:15000}])).toBeFalse()
    expect(documentBudget([{chars:15000},{chars:15001}])).toBeTrue()
    expect(documentLabel({kind:'pdf',sectionCount:3,chars:0})).toMatch(/3 页.*未提取文字/)
    expect(documentLabel({kind:'xlsx',sectionCount:2,chars:125})).toMatch(/2 张工作表.*125/)
    expect(documentLabel({kind:'pptx',sectionCount:1,chars:25})).toMatch(/1 张幻灯片/)
  })
})
