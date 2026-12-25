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
