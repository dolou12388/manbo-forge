import {test,expect} from 'bun:test'
import {catalogImageCapabilities,getCapability,refreshCapabilities,setManualCapability,turnInput,IMAGE_ONLY_PROMPT,restoreFailedAttachments} from './image-policy.mjs'
const one='a'.repeat(64),two='b'.repeat(64),yes={status:'supported'},unknown={status:'unknown'}
const db=()=>({key:'fixture',profile:'A',models:['m','n']})
test('exact model, active owner, known metadata before manual; no name inference',()=>{
 const d=db();expect(getCapability(d,'vision-by-name')).toEqual(unknownResult())
 setManualCapability(d,'m','supported');expect(getCapability(d,'m')).toEqual({status:'supported',source:'manual'})
 d.profile='B';expect(getCapability(d,'m')).toEqual(unknownResult())
 refreshCapabilities(d,[{id:'m',architecture:{input_modalities:['text']}},{id:'n',capabilities:{input:['text','image']}}],d.models)
 expect(getCapability(d,'m')).toEqual({status:'unsupported',source:'gateway'});expect(getCapability(d,'n')).toEqual({status:'supported',source:'gateway'})
 expect(()=>setManualCapability(d,'m','supported')).toThrow()
 refreshCapabilities(d,[],d.models);expect(getCapability(d,'n')).toEqual(unknownResult())
 d.profile='A';expect(getCapability(d,'m').source).toBe('manual')
 d.models=[];expect(getCapability(d,'m')).toEqual(unknownResult())
 function unknownResult(){return {status:'unknown',source:'unknown'}}
})
test('unavailable/contradictory metadata never grants image input',()=>{
 expect(catalogImageCapabilities([{id:'m',capabilities:{output:['image']}},{id:'not-in-scope',input_modalities:['image']}],['m'])).toEqual([])
 expect(catalogImageCapabilities([{id:'m',input_modalities:['image']},{id:'m',input_modalities:['text']}],['m'])).toEqual([])
})
test('legacy text unchanged; only explicit, ordered draft references can be sent',()=>{
 expect(turnInput('send',' hello ',[],unknown)).toEqual({text:'hello',refs:[]})
 const refs=[{id:one},{id:two}]
 expect(turnInput('send',{text:'',attachmentIds:[one,two]},refs,yes)).toEqual({text:IMAGE_ONLY_PROMPT,refs})
 for(const kind of ['send','teamSend','autoSend']){
   for(const ids of [[one],[two,one],[one,one],[one,two,two],['file:///foo'],['https://example.org']])
     expect(()=>turnInput(kind,{text:'test',attachmentIds:ids},refs,yes)).toThrow()
   expect(()=>turnInput(kind,{text:'x',attachmentIds:[one,two]},refs,unknown)).toThrow()
   expect(()=>turnInput(kind,{text:'/github sample',attachmentIds:[one,two]},refs,yes)).toThrow()
   expect(()=>turnInput(kind,{text:'x',userImages:[1],attachmentIds:[one,two]},refs,yes)).toThrow()
 }
 expect(()=>turnInput('send','x',refs,yes)).toThrow()
 expect(restoreFailedAttachments([{id:two}],[{id:one}])).toEqual([{id:two}])
 expect(restoreFailedAttachments([],refs)).toEqual(refs)
})
