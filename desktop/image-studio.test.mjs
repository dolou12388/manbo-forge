import {test,expect} from 'bun:test'
import {getImageModels,imageModels,imagePlan,requestImage} from './image-studio.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const [png]=syntheticPair(),signal=()=>new AbortController().signal,id='gpt-image-2',key='test-synthetic'
const p={success:true,data:[{model_name:id,supported_endpoint_types:['image-generation']},{model_name:'looks-like-image',supported_endpoint_types:['other']}],supported_endpoint:{'image-generation':{path:'/v1/images/generations',method:'POST'},other:{path:'/v1/chat/completions',method:'POST'}}}
const roster=[{id},{id:'looks-like-image'}],select=()=>imageModels(roster,p,false,'')
const planning=(a,refs=[])=>imagePlan(a,{models:select(),refs,secrets:[key]})
test('image capabilities intersect rosters with exact immutable routes; no fuzzy names or accidental device scopes',()=>{
 expect(select()).toEqual([{id,generate:true,edit:true}]);expect(imageModels([],p,false,'')).toEqual([])
 expect(imageModels(roster,p,true,'')).toEqual([]);expect(imageModels(roster,p,true,'images.generate.extra, images-edit')).toEqual([])
 expect(imageModels(roster,p,true,'images.generate',id)).toEqual([{id,generate:true,edit:false}])
 expect(imageModels(roster,p,true,'images.edit',id)).toEqual([{id,generate:false,edit:true}])
 expect(imageModels(roster,{...p,data:[p.data[0],p.data[0]]},false,'')).toEqual([])
 expect(imageModels(roster,{...p,supported_endpoint:{'image-generation':{path:'https://elsewhere/v1/images/generations',method:'POST'}}},false,'')).toEqual([])
})
test('device marker must name the authorized model and operation; preference blocks substitution',()=>{
 const alt='another-model',list=[{id:alt},...roster],q={...p,data:[...p.data,{model_name:alt,supported_endpoint_types:['image-generation']}]}
 expect(imageModels(list,q,true,'images.generate','')).toEqual([])
 expect(imageModels(list,q,true,'images.generate',alt)).toEqual([{id:alt,generate:true,edit:false}])
 expect(imageModels([],q,true,'images.generate',alt)).toEqual([])
 const models=imageModels(list,q,false,'')
 expect(imagePlan({operation:'generate',prompt:'paint'},{models,refs:[],preferred:alt}).model).toBe(alt)
 expect(()=>imagePlan({operation:'edit',prompt:'paint',reference:'A1'},{models,refs:[{label:'A1'}],preferred:alt})).toThrow('未改用')
 expect(()=>imagePlan({operation:'generate',prompt:'paint'},{models,refs:[],preferred:'removed'})).toThrow('未改用')
})
test('catalog fixed-origin reads separate authenticated model list from credential-free public pricing',async()=>{
 const seen=[]
 const send=async(u,o)=>{seen.push(u);expect(o.redirect).toBe('error');expect(o.credentials).toBe('omit');expect(o.method).toBe('GET')
 if(u.endsWith('/api/pricing')){expect(o.headers.Authorization).toBeUndefined();return Response.json(p)}
 expect(u).toBe('https://api.manbo.cloud/v1/models');expect(o.headers.Authorization).toBe('Bearer '+key);return Response.json({data:roster})}
 expect(await getImageModels({key,device:false,signal:signal(),send})).toEqual(select());expect(seen.length).toBe(2)
 await expect(getImageModels({key:'mba_abc',device:true,signal:signal(),send:async u=>Response.json(u.endsWith('pricing')?p:{data:roster})})).rejects.toMatchObject({code:'IMAGE_DEVICE_SCOPE_REQUIRED'})
})
test('plans reject foreign references, secrets, paths and field overrides',()=>{
 for(const a of [{operation:'edit',reference:'I-foreign',prompt:'paint'}, {operation:'generate',prompt:'paint',reference:'A1'}, {operation:'generate',prompt:key},{operation:'generate',prompt:'paint',url:'https://elsewhere'},{operation:'generate',prompt:'paint',model:'dummy'}])expect(()=>planning(a)).toThrow()
 expect(planning({operation:'edit',reference:'A1',prompt:'paint'},[{label:'A1'}]).reference.label).toBe('A1')
})
test('single POST exact endpoint, opaque-reference multipart and canonical checked PNG',async()=>{
 for(const op of ['generate','edit']){
 const ref={label:'A1'},plan=planning({operation:op,prompt:'paint',...(op==='edit'?{reference:'A1'}:{})},[ref]);let n=0
 const image=await requestImage(plan,{key,reference:{mime:'image/png',bytes:png},signal:signal(),send:async(u,opt)=>{
 n++;expect(u).toBe('https://api.manbo.cloud/v1/images/'+(op==='edit'?'edits':'generations'));expect(opt.headers.Authorization).toBe('Bearer '+key);expect(opt.redirect).toBe('error')
 if(op==='edit'){expect(opt.body.get('image[]').name).toBe('reference.png');expect(opt.body.get('response_format')).toBe('b64_json');expect(opt.body.get('mask')).toBe(null)}
 else expect(JSON.parse(opt.body).n).toBe(1)
 return Response.json({data:[{b64_json:png.toString('base64')}]})}})
 expect(n).toBe(1);expect(image.width).toBeGreaterThan(0);expect(image.sha256).toHaveLength(64)
 }
})
test('server errors, URL-only / malformed / inflated / unsupported outputs never trigger retry or download',async()=>{
 const plan=planning({operation:'generate',prompt:'paint'})
 for(const response of [Response.json({data:[{url:'https://private.invalid/image.png'}]}),Response.json({data:[{b64_json:'AAAA'}]}),Response.json({data:[]}),new Response('upstream private detail',{status:503}),Response.json({}, {headers:{'content-length':'9999999999'}})]){
 let n=0;await expect(requestImage(plan,{key,signal:signal(),send:async()=>{n++;return response}})).rejects.toThrow();expect(n).toBe(1)
 }
 const stop=new AbortController();stop.abort();let sent=0;await expect(requestImage(plan,{key,signal:stop.signal,send:()=>sent++})).rejects.toThrow('取消');expect(sent).toBe(0)
})

// No network or provider text logging. Distinguish the actual phase so an
// HTTP200 is not mistaken for a successful locally saved image.
test('terminal image diagnostics identify response contract, truncated transfer and PNG validation without repeating POST',async()=>{
 const plan=planning({operation:'generate',prompt:'fixture'})
 const cases=[
   [new Response('secret error',{status:503}),'http-status'],
   [new Response('data: []',{headers:{'content-type':'text/event-stream'}}),'response-media'],
   [Response.json({}, {headers:{'content-length':'9999999999'}}),'response-limit'],
   [new Response('{bad',{headers:{'content-type':'application/json'}}),'response-json'],
   [new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{"data":'));c.error(Error('provider-private-response'))}}),{headers:{'content-type':'application/json'}}),'response-incomplete'],
   [Response.json({data:[{url:'https://private.invalid'}]}),'response-url-only'],
   [Response.json({data:[{b64_json:'!!!!'}]}),'response-base64'],
   [Response.json({data:[{b64_json:'AAAA'}]}),'response-png']
 ]
 for(const [response,code] of cases){
   let n=0,error
   try{await requestImage(plan,{key,signal:signal(),send:async()=>{n++;return response}})}catch(e){error=e}
   expect(n).toBe(1);expect(error?.studioCode).toBe(code);expect(error?.message||'').not.toMatch(/secret error|provider-private-response|private\.invalid/)
 }
})

test('gateway verified object/split and URL+base64 envelopes save exactly one inline image without fetching URLs',async()=>{
 const [a,b]=syntheticPair(),plan=planning({operation:'generate',prompt:'envelope fixture'})
 const url='https://private.invalid/do-not-visit?opaque=sensitive-signed-value',x=a.toString('base64'),y=b.toString('base64')
 for(const data of [
   [{url,b64_json:x}],{url,b64_json:x},[{url},{b64_json:x}], [{url},{revised_prompt:'opaque private description'},{b64_json:x}],
   [{b64_json:x},{b64_json:x,url}], [{url,b64_json:null},{b64_json:x}]
 ]){
   let requests=0
   const result=await requestImage(plan,{key,signal:signal(),send:async(u,opts)=>{
     requests++;expect(u).toBe('https://api.manbo.cloud/v1/images/generations');expect(opts.method).toBe('POST')
     return Response.json({data})
   }})
   expect(requests).toBe(1);expect(result.bytes.equals(a)).toBe(true);expect(result.mime).toBe('image/png')
 }
 for(const [data,reason] of [
   [[{url}],'response-url-only'],[{url,b64_json:null},'response-url-only'],
   [[{url,b64_json:x},{b64_json:y}],'response-image-contract'],
   [[{b64_json:x},{b64_json:42}],'response-base64'],
   [[{b64_json:'data:image/png;base64,'+x}],'response-base64'],
   [[{},null,{b64_json:x}],'response-image-contract'],
   [[{image:{b64_json:x}}],'response-image-contract'],
   [Array.from({length:9},()=>({b64_json:x})),'response-image-contract']
 ]){
   let requests=0,failure
   try{await requestImage(plan,{key,signal:signal(),send:async(u,o)=>{requests++;expect(u).toBe('https://api.manbo.cloud/v1/images/generations');expect(o.method).toBe('POST');return Response.json({data})}})}catch(e){failure=e}
   expect(requests).toBe(1);expect(failure?.studioCode).toBe(reason);expect(failure?.message).toContain('data=');expect(failure?.message).not.toMatch(/private\.invalid|sensitive-signed-value|opaque private description/)
 }
})
