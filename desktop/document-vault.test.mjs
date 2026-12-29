import {test,expect} from 'bun:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {DocumentVault,validateDocumentTurn,documentName} from './document-vault.mjs'
import {createDocumentBroker,documentScope,recoverDocumentScopes} from './document-broker.mjs'
import {attachmentTurn,recoverAttachmentDrafts} from './document-input-policy.mjs'
const bytes=new TextEncoder().encode('synthetic raw input')
const one={kind:'text',sections:[{label:'Text',text:'synthetic extracted content'}],warnings:[],truncated:false}
const scope='["owner","project","A","workspace"]'
async function fixture(fn,parse=async()=>one){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'manbo-doc-test-'))
  // Independent authenticated fixture encryption; genuine Windows safeStorage
  // is exercised in the Electron acceptance path.
  const key=randomBytes(32)
  const ss={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async text=>{
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv),b=Buffer.concat([c.update(text,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),b])
  },decryptStringAsync:async cipher=>{
    const d=createDecipheriv('aes-256-gcm',key,cipher.subarray(0,12));d.setAuthTag(cipher.subarray(12,28));return {result:Buffer.concat([d.update(cipher.subarray(28)),d.final()]).toString('utf8')}
  }}
  const vault=new DocumentVault({directory,safeStorage:ss,parse})
  try{await fn(vault,directory)}finally{await fs.rm(directory,{recursive:true,force:true})}
}
test('extracts only encrypted text; scoped random IDs, no original binary, no forged metadata or path',async()=>{
  await fixture(async(vault,directory)=>{
    const r=await vault.import(scope,{name:'fixture.md',bytes})
    expect(r).toMatchObject({name:'fixture.md',kind:'text',rawBytes:bytes.length,chars:one.sections[0].text.length,sectionCount:1,warnings:[],truncated:false})
    const dirs=await fs.readdir(directory);expect(dirs).toHaveLength(1)
    const saved=await fs.readFile(path.join(directory,dirs[0],r.id+'.bin'))
    expect(saved.includes(Buffer.from('synthetic raw input'))).toBe(false)
    expect(saved.includes(Buffer.from(one.sections[0].text))).toBe(false)
    expect(await vault.preview(scope,r)).toEqual(one)
    await expect(vault.preview('different',r)).rejects.toThrow()
    await expect(vault.preview(scope,{...r,name:'forged.md'})).rejects.toThrow()
    await expect(vault.import(scope,{name:'C:\\fixture.md',bytes})).rejects.toThrow()
    await expect(vault.import(scope,{name:'../fixture.md',bytes})).rejects.toThrow()
    const copy=await vault.import(scope,{name:'fixture.md',bytes});expect(copy.id).not.toBe(r.id)
    await vault.sweep(scope,[r])
    await expect(vault.preview(scope,copy)).rejects.toThrow()
    expect(await vault.preview(scope,r)).toEqual(one)
  })
})
test('serialized model context has fair per-file budget and truncation',async()=>{
  const long={kind:'text',sections:[{label:'A',text:'"\t中文\\'.repeat(8000)}],warnings:['synthetic warning'],truncated:false}
  await fixture(async(v)=>{
    const a=await v.import(scope,{name:'a.txt',bytes}),b=await v.import(scope,{name:'b.txt',bytes})
    const out=await v.model(scope,[a,b])
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(30000)
    expect(out.map(x=>x.name)).toEqual(['a.txt','b.txt'])
    expect(out.every(x=>x.truncated&&x.sections[0].text.length>1000)).toBe(true)
    expect(out[0].sections[0].truncated).toBe(true)
  },async()=>long)
})
test('bounds malformed parser results and raw mixed turns',async()=>{
  await fixture(async(v)=>{
    await expect(v.import(scope,{name:'x.txt',bytes})).rejects.toThrow()
  },async()=>({...one,sections:[{label:'invalid\nlabel',text:'x'}]}))
  await fixture(async(v)=>{
    const r=await v.import(scope,{name:'x.txt',bytes})
    expect(()=>validateDocumentTurn([{...r,rawBytes:16*1024*1024}],[{rawBytes:17*1024*1024}])).toThrow()
    expect(()=>documentName('abc\u202e.txt')).toThrow()
    expect(()=>validateDocumentTurn([r,r])).toThrow()
    expect(()=>attachmentTurn('send',{text:'',documentIds:[r.id]},[],[r],{status:'unsupported'}).text).not.toThrow()
    expect(attachmentTurn('send',{text:'',documentIds:[r.id]},[],[r],{status:'unsupported'}).documents).toEqual([r])
    for(const value of [{text:'',documentIds:[]},{text:'/search test',documentIds:[r.id]},{text:'x',documentIds:[r.id],bytes:[1]}])expect(()=>attachmentTurn('send',value,[],[r],{status:'supported'})).toThrow()
  })
})
test('broker admission, durable rollback, explicit reuse, owner switch and conservative cleanup',async()=>{
  await fixture(async(vault)=>{
    const s={id:'A',root:'',messages:[],imageDraft:[]},b={id:'B',messages:[]},db={profile:'user-one',active:'A',key:'fixture',sessions:[s,b],projects:[]}
    let save=true
    const broker=createDocumentBroker({db:()=>db,vault,save:async()=>save,notify(){},unavailable:()=>false})
    await broker.perform('import','A',{name:'x.txt',bytes})
    const r=s.documentDraft[0]
    await expect(broker.perform('preview','B',{id:r.id})).rejects.toThrow()
    await expect(broker.perform('import','A',{name:'x.txt',bytes,url:'https://invalid.example'})).rejects.toThrow()
    s.messages=[{role:'user',turnId:'T',documents:[r]}]
    await broker.perform('draft','A',[])
    expect(await vault.preview(documentScope(db.profile,s),r)).toEqual(one)
    await expect(broker.perform('reuse','A',{id:r.id,turnId:'bad'})).rejects.toThrow()
    await broker.perform('reuse','A',{id:r.id,turnId:'T'})
    save=false;await expect(broker.perform('draft','A',[])).rejects.toThrow();expect(s.documentDraft).toEqual([r])
    const vanished=documentScope(db.profile,{id:'vanished'})
    db.documentScopeLedger=[vanished,...db.documentScopeLedger]
    expect(await recoverDocumentScopes(db,vault)).toBe(true);expect(db.documentScopeLedger).not.toContain(vanished)
  })
})
test('failed mixed turn never adds prior attachments to a newer draft of either kind',()=>{
  const oldImage={id:'old-image'},oldDoc={id:'old-doc'},newDoc={id:'new-doc'}
  const fresh={},a={}
  recoverAttachmentDrafts(fresh,a,[oldImage],[oldDoc])
  expect(fresh).toEqual({imageDraft:[oldImage],documentDraft:[oldDoc]})
  expect(a).toEqual({imageDraftRecovered:true,documentDraftRecovered:true})
  const later={documentDraft:[newDoc]},b={}
  recoverAttachmentDrafts(later,b,[oldImage],[oldDoc])
  expect(later).toEqual({documentDraft:[newDoc]})
  delete later.documentDraft
  recoverAttachmentDrafts(later,b,[oldImage],[oldDoc])
  expect(later).toEqual({})
})

test('native reference fallback code is reserved for controlled parser failures, not storage/validation failures',async()=>{
  await fixture(async(v)=>{
    await expect(v.import(scope,{name:'fixture.md',bytes})).rejects.toMatchObject({code:'DOCUMENT_PARSE_UNSUPPORTED'})
  },async()=>{throw Error('unsupported format')})
  await fixture(async(v)=>{
    for(const run of [()=>v.import(scope,{name:'fixture.md',bytes}),()=>v.import(scope,{name:'../bad.md',bytes})]){
      try{await run();throw Error('must reject')}catch(e){expect(e.code).not.toBe('DOCUMENT_PARSE_UNSUPPORTED')}
    }
  },async()=>({...one,sections:[{label:'invalid\nlabel',text:'x'}]}))
})
