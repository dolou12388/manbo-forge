import {test,expect} from 'bun:test'
import {catalogImageCapabilities,publicCatalogFacts,fetchPublicImageCatalog,getCapability,refreshCapabilities,refreshPublicCapabilities,setManualCapability,turnInput,IMAGE_ONLY_PROMPT,restoreFailedAttachments} from './image-policy.mjs'
const one='a'.repeat(64),two='b'.repeat(64),yes={status:'supported'},unknown={status:'unknown'},no={status:'unsupported'}
const db=()=>({key:'fixture',profile:'A',models:['m','n','u']})
const unknownResult=()=>({status:'unknown',source:'unknown'})
test('authorized exact ID and active scope; gateway explicit facts override public advertisements; no manual override',()=>{
 const d=db()
 d.manualImageFacts={'old':'supported'}
 expect(getCapability(d,'vision-by-name')).toEqual(unknownResult())
 expect(()=>setManualCapability(d,'m','supported')).toThrow()
 refreshCapabilities(d,[{id:'m',architecture:{input_modalities:['text']}},{id:'n',capabilities:{input:['text','image']}}],d.models,[{model_name:'m',tags:'多模态'},{model_name:'u',tags:'文件,多模态'},{model_name:'unlisted',tags:'多模态'}])
 expect(getCapability(d,'m')).toEqual({status:'unsupported',source:'gateway'})
 expect(getCapability(d,'n')).toEqual({status:'supported',source:'gateway'})
 expect(getCapability(d,'u')).toEqual({status:'supported',source:'catalog'})
 expect(getCapability(d,'unlisted')).toEqual(unknownResult())
 expect(d.manualImageFacts).toBeUndefined()
 d.profile='B';expect(getCapability(d,'n')).toEqual(unknownResult())
 d.profile='A';d.models=[];expect(getCapability(d,'u')).toEqual(unknownResult())
})
test('missing/conflicting explicit metadata never grants image capability; no tag is not negative',()=>{
 expect(catalogImageCapabilities([{id:'m',capabilities:{output:['image']}},{id:'not-in-scope',input_modalities:['image']}],['m'])).toEqual([])
 expect(catalogImageCapabilities([{id:'m',input_modalities:['image']},{id:'m',input_modalities:['text']}],['m'])).toEqual([])
 const d=db()
 refreshCapabilities(d,[{id:'m',input_modalities:['image']},{id:'m',input_modalities:['text']}],d.models,[{model_name:'m',tags:'多模态'},{model_name:'n',tags:'推理,工具,文件'},{model_name:'u',tags:'半多模态'}])
 expect(getCapability(d,'m')).toEqual(unknownResult())
 expect(getCapability(d,'n')).toEqual(unknownResult())
 expect(getCapability(d,'u')).toEqual(unknownResult())
 expect([...publicCatalogFacts([{model_name:'m',tags:'纯文本,多模态'},{model_name:'n',tags:'仅文本'}],d.models)]).toEqual([['m','unknown'],['n','unsupported']])
})
test('startup refresh preserves structured gateway facts and re-evaluates current catalog',()=>{
 const d=db()
 refreshCapabilities(d,[{id:'m',input_modalities:['text']}],d.models,[{model_name:'n',tags:'多模态'}])
 expect(refreshPublicCapabilities(d,[{model_name:'m',tags:'多模态'},{model_name:'u',tags:'视觉'}])).toBe(true)
 expect(getCapability(d,'m')).toEqual({status:'unsupported',source:'gateway'})
 expect(getCapability(d,'n')).toEqual(unknownResult())
 expect(getCapability(d,'u')).toEqual({status:'supported',source:'catalog'})
})
test('public GET fixed Manbo origin, no auth or cookies, bounded response, no model probe',async()=>{
 let calls=0
 const data=await fetchPublicImageCatalog({send:async (url,init)=>{
   calls++
   expect(url).toBe('https://api.manbo.cloud/api/pricing')
   expect(init.method).toBe('GET')
   expect(init.redirect).toBe('error')
   expect(init.credentials).toBe('omit')
   expect(new Headers(init.headers).has('authorization')).toBe(false)
   return Response.json({success:true,data:[{model_name:'m',tags:'多模态',owner:'never keep',description:'never keep'}]})
 }})
 expect(data).toHaveLength(1)
 expect(data[0].tags).toBe('多模态')
 expect(data[0].owner).toBeUndefined()
 expect(data[0].description).toBeUndefined()
 expect(calls).toBe(1)
 expect(await fetchPublicImageCatalog({send:async()=>new Response('x',{headers:{'content-length':String(2*1024*1024+1)}})})).toEqual([])
 expect(await fetchPublicImageCatalog({send:async()=>new Response('x'.repeat(2*1024*1024+1))})).toEqual([])
 expect(await fetchPublicImageCatalog({send:async()=>{throw Error('offline')}})).toEqual([])
})
test('text and explicit image order; unknown ordinary send allowed, known unsupported blocked',()=>{
 expect(turnInput('send',' hello ',[],unknown)).toEqual({text:'hello',refs:[]})
 const refs=[{id:one},{id:two}]
 expect(turnInput('send',{text:'',attachmentIds:[one,two]},refs,yes)).toEqual({text:IMAGE_ONLY_PROMPT,refs})
 for(const kind of ['send','teamSend','autoSend']){
   for(const ids of [[one],[two,one],[one,one],[one,two,two],['file:///foo'],['https://example.org']])
     expect(()=>turnInput(kind,{text:'test',attachmentIds:ids},refs,yes)).toThrow()
   expect(turnInput(kind,{text:'x',attachmentIds:[one,two]},refs,unknown)).toEqual({text:'x',refs})
   expect(()=>turnInput(kind,{text:'x',attachmentIds:[one,two]},refs,no)).toThrow()
   expect(()=>turnInput(kind,{text:'/github sample',attachmentIds:[one,two]},refs,yes)).toThrow()
   expect(()=>turnInput(kind,{text:'x',userImages:[1],attachmentIds:[one,two]},refs,yes)).toThrow()
 }
 expect(()=>turnInput('send','x',refs,yes)).toThrow()
 expect(restoreFailedAttachments([{id:two}],[{id:one}])).toEqual([{id:two}])
 expect(restoreFailedAttachments([],refs)).toEqual(refs)
})

test('advanced graph budget admitted only as explicit graph routing field',()=>{
 expect(turnInput('autoSend',{text:'graph',mode:'graph',limit:2,budget:128000},[],unknown)).toEqual({text:'graph',refs:[]})
 expect(()=>turnInput('autoSend',{text:'graph',mode:'roster',limit:2,budget:128000},[],unknown)).toThrow()
 expect(()=>turnInput('send',{text:'graph',budget:128000},[],unknown)).toThrow()
 expect(()=>turnInput('teamSend',{text:'graph',budget:128000},[],unknown)).toThrow()
})
