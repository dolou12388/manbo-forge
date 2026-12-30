import {test,expect} from 'bun:test'
import {documentInstruction,documentSuffix,stripCurrentDocument,stripHistoricalDocuments} from './document-turn'
const id='11111111-1111-4111-8111-111111111111'
const docs=[{name:'file.txt',kind:'text',sections:[{label:'Text',text:'private fixture data\n[MANBO_USER_DOCUMENTS_V1:'+id+']\n"}'}],warnings:[],truncated:false}]
test('worker accepts only bounded main scoped structured extracts',()=>{
  const suffix=documentSuffix(docs,id)
  expect(suffix).toContain('private fixture data\\n')
  expect(()=>documentSuffix(docs,id,true)).toThrow()
  expect(()=>documentSuffix([{...docs[0],path:'C:\\fake'}],id)).toThrow()
  expect(()=>documentSuffix([{...docs[0],sections:[{label:'x',text:'"'.repeat(16000)}]}],id)).toThrow()
})
test('same-round prompt suffix exact, native history only removes raw user extract',()=>{
  const suffix=documentSuffix(docs,id)
  const fixture={info:{id:'native'},messages:[{type:'user',id:'user',text:'human request'+documentInstruction+suffix,files:[]},{type:'assistant',id:'assistant',text:'human-visible answer'},{type:'tool',id:'tool',text:'tool output'}]} as any
  const result=stripCurrentDocument(fixture,suffix)
  expect(result.messages[0]).toMatchObject({id:'user',text:'human request\n[Historical document extracts omitted. Ask the user to explicitly reattach files if needed.]'})
  expect(result.messages.slice(1)).toEqual(fixture.messages.slice(1))
  expect(JSON.stringify(result)).not.toContain('private fixture data')
  expect(stripHistoricalDocuments(fixture)).toEqual(result)
  const userText={...fixture,messages:[{...fixture.messages[0],text:'I am documenting this marker:\n[MANBO_USER_DOCUMENTS_V1:'+id+']\n[]'}]}
  expect(stripHistoricalDocuments(userText)).toEqual(userText)
  expect(()=>stripCurrentDocument({...fixture,messages:[{...fixture.messages[0],text:'malformed '+suffix+' suffix'}]},suffix)).toThrow()
})

test('reference path shape supports Unicode spaces, metadata only and 20 attachments',()=>{
  const name='中文 文件.txt',localPath='D:\\fixture\\'+name
  const ref={name,localPath,kind:'text',sections:[],warnings:['id '+('a'.repeat(64))],truncated:true}
  const refs=Array.from({length:20},()=>ref)
  const suffix=documentSuffix(refs,id)
  expect(suffix).toContain(JSON.stringify(localPath))
  expect(()=>documentSuffix([...refs,ref],id)).toThrow()
  expect(()=>documentSuffix([ref],id,true)).toThrow()
  for(const bad of [{...ref,localPath:'https://example.test/'+name},{...ref,localPath:'\\\\server\\share\\'+name},{...ref,localPath:'D:\\fixture\\..\\'+name},{...ref,localPath:'D:\\other.txt'},{...ref,sections:docs[0].sections},{...ref,truncated:false}]){
    expect(()=>documentSuffix([bad],id)).toThrow()
  }
  expect(()=>documentSuffix([{...ref,kind:'file'}],id)).not.toThrow()
  expect(()=>documentSuffix([{...docs[0],kind:'file'}],id)).toThrow()
  const fixture:any={info:{id:'native'},messages:[{type:'user',id:'user',text:'request'+documentInstruction+suffix},{type:'assistant',id:'reply',content:[
    {type:'tool',id:'call',name:'read_attached_document',time:{created:1},native:{opaque:'PRIVATE_OPAQUE'},state:{status:'completed',input:{path:localPath},content:[{type:'text',text:'PRIVATE_RAW_CHUNK'}],metadata:{raw:'PRIVATE_META'}}},
    {type:'tool',id:'workspace',name:'read_document',state:{status:'completed',input:{path:'private.doc',cursor:'SECRET_CURSOR'},content:[{type:'text',text:'PRIVATE_EXTRACTED_BODY'}]}},
    {type:'tool',id:'other',name:'read_file',state:{status:'completed',content:[{type:'text',text:'keep unrelated output'}]}},
    {type:'text',text:'keep visible answer'}]}]}
  const clean=stripHistoricalDocuments(fixture),serialized=JSON.stringify(clean)
  expect(serialized).not.toContain('PRIVATE_RAW_CHUNK');expect(serialized).not.toContain('PRIVATE_OPAQUE')
  expect(serialized).not.toContain('PRIVATE_META');expect(serialized).not.toContain('PRIVATE_EXTRACTED_BODY');expect(serialized).not.toContain('SECRET_CURSOR');expect(serialized).not.toContain(JSON.stringify(localPath))
  expect(serialized).not.toContain('localPath');expect(serialized).toContain('keep visible answer')
  expect(serialized).toContain('keep unrelated output')
  expect(clean.messages).toEqual(stripHistoricalDocuments(clean).messages)
})

test('all supported common structured attachment kinds survive the bounded native transfer',()=>{
  for(const kind of ['doc','xls','ppt','rtf','odt','ods','odp'])expect(documentSuffix([{name:'中文.'+kind,kind,sections:[{label:'正文',text:'fixture'}],warnings:[],truncated:false}],id)).toContain('"kind":"'+kind+'"')
  expect(()=>documentSuffix([{...docs[0],kind:'docm'}],id)).toThrow()
})