import {describe,test,expect} from 'bun:test'
import {documentBudget,documentLabel,documentSendIssue,isImageFile,planAttachments,planDocuments,MAX_DOCUMENT_BYTES,MAX_DOCUMENT_COUNT} from './document-input.mjs'
const file=(name='example.pdf',size=10,type='')=>({name,size,type})
describe('file attachment renderer preflight',()=>{
  test('mixed file selection keeps relative order; no HTML/URL or filesystem paths',()=>{
    const pdf=file('a.PDF'),code=file('index.html'),pic=file('sample.png',1,'image/png'),second=file('b.xlsx')
    expect(planAttachments([pdf,pic,code,second])).toEqual({images:[pic],documents:[pdf,code,second]})
    expect(isImageFile(file('hi.txt',10,'image/jpeg'))).toBeTrue()
    expect(isImageFile(file('data.webp'))).toBeTrue()
    expect(isImageFile(file('scan.pdf',10,'application/pdf'))).toBeFalse()
    expect(planDocuments([file('table.csv'),file('slides.pptx'),file('contract.docx'),file('run.ps1')])).toHaveLength(4)
    for(const name of ['https://example.com/a.pdf','C:\\Users\\private\\a.txt','/etc/private.txt','bad\u0000.txt','a.exe','a.zip','a.doc','a.ppt','a.xls','a.webp'])expect(()=>planDocuments([file(name)])).toThrow()
  })
  test('counts and combined raw-byte budget include previously selected files and images',()=>{
    expect(()=>planDocuments([file()],MAX_DOCUMENT_COUNT)).toThrow(/6/)
    expect(()=>planDocuments([file('a.txt',0)])).toThrow()
    expect(()=>planDocuments([file('a.txt',MAX_DOCUMENT_BYTES+1)])).toThrow(/16/)
    expect(()=>planDocuments([file('a.txt',MAX_DOCUMENT_BYTES),file('b.txt',MAX_DOCUMENT_BYTES),file('c.txt',1)])).toThrow(/32/)
    expect(planAttachments([file('a.txt',MAX_DOCUMENT_BYTES),file('b.png',MAX_DOCUMENT_BYTES,'image/png')])).toHaveProperty('documents')
    expect(()=>planAttachments([file('b.png',MAX_DOCUMENT_BYTES,'image/png')],[],[{rawBytes:MAX_DOCUMENT_BYTES+1}])).toThrow(/32/)
    expect(()=>planAttachments([file('a.txt',MAX_DOCUMENT_BYTES)],[{rawBytes:MAX_DOCUMENT_BYTES+1}])).toThrow(/32/)
    expect(()=>planAttachments([file('a.txt',1),file('bad.gif',1,'image/gif')])).toThrow(/PNG/)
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
