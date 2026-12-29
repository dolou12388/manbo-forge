import {test,expect} from 'bun:test'
import {createHash,randomUUID} from 'node:crypto'
import {reserveBackground,finishBackground,summaryReady,recoverBackground,publicBackground,publishingImages,committedBackgroundView,studioContext,planStudioCredentialRotation} from './background-jobs.mjs'
import {controlBackground} from './background-control.mjs'
import {studioOwner,studioCapacity,studioMessageArtifacts,readArtifactVersion,stageStudioResult} from './artifact-registry.mjs'
import {keyProfile} from './runtime-state.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const valid=()=>{const key='mock-owner-image',s={id:randomUUID(),messages:[],root:'',projectId:null},b={id:randomUUID(),messages:[],root:'',projectId:null},db={key,profile:keyProfile(key),projects:[],active:s.id,sessions:[s,b],profiles:{}};return {s,b,db}}
function reserve(db,s,source='model'){
 const turn=randomUUID(),item={name:'manbo_image',callId:4,decision:'allowed',phase:'executing'},a={turnId:turn,role:'assistant',tools:[item],runState:'succeeded'}
 s.messages.push({role:'user',turnId:turn},a)
 const row=reserveBackground(db,s,{scope:studioOwner(db,s),originTurnId:turn,toolCallId:4,model:'fixture',source,label:'图像'})
 item.backgroundTaskId=row.id;row.submitted=true;return {row,item,a}
}
test('immutable origin persists after two later turns, switch and independent recovery; save barrier hides bytes and success',()=>{
 const {s,b,db}=valid(),{row,item,a}=reserve(db,s),bytes=syntheticPair()[0],image={bytes,sha256:createHash('sha256').update(bytes).digest('hex')}
 item.phase='completed';const receipt='已移交后台';item.output=receipt
 for(let i=0;i<2;i++){const t=randomUUID();s.messages.push({role:'user',turnId:t},{role:'assistant',turnId:t,runState:'succeeded',tools:[]})}
 db.active=b.id;s.recovery=[s.messages.at(-1).turnId]
 expect(()=>stageStudioResult(db,b,item,a,image,null,row)).toThrow()
 expect(()=>stageStudioResult(db,s,item,a,image)).toThrow()
 const result=stageStudioResult(db,s,item,a,image,null,row)
 publishingImages.add(row);finishBackground(row,'completed','已保存',{version:result.versionId,unread:true})
 expect(publicBackground(db).backgroundTasks[0].phase).toBe('running');expect(studioMessageArtifacts(db,b)).toEqual([])
 db.active=s.id;expect(studioMessageArtifacts(db,s)).toEqual([]);expect(summaryReady(db,s,false)).toBe(null)
 publishingImages.delete(row);const [ref]=studioMessageArtifacts(db,s);expect(ref.turnId).toBe(a.turnId);expect(readArtifactVersion(db,s,{id:ref.id,versionId:ref.versionId}).bytes.equals(bytes)).toBe(true)
 expect(item.output).toBe(receipt);expect(item.studioImageVersion).toBeUndefined()
 expect(publicBackground(db).backgroundTasks[0].phase).toBe('completed');s.recovery=[];expect(summaryReady(db,s,false)).toBe(row)
})
test('foreground commit cannot prematurely announce a successful write while disk flush is pending',()=>{
 const {s,db}=valid(),{row,item}=reserve(db,s,null)
 item.phase='completed';item.status='已完成';item.studioImageVersion='123';publishingImages.add(row)
 const view=committedBackgroundView(s,{messages:s.messages})
 expect(view.messages.at(-1).tools[0].phase).toBe('executing');expect(view.messages.at(-1).tools[0].studioImageVersion).toBeUndefined()
 expect(item.studioImageVersion).toBe('123');publishingImages.delete(row)
})
test('encoded 24 MiB/session, 64 MiB/global and 64 version slots reserved synchronously across profiles',()=>{
 const {s,b,db}=valid(),MiB=1024*1024
 s.studioImages=[{data:{length:16*MiB}}];studioCapacity(db,s);const {row}=reserve(db,s)
 expect(()=>studioCapacity(db,s)).toThrow();studioCapacity(db,s,row)
 db.profiles.old={sessions:[{studioImages:[{data:{length:40*MiB}}]}]};db.active=b.id
 expect(()=>studioCapacity(db,b)).toThrow()
 finishBackground(row,'cancelled','fixture');expect(()=>studioCapacity(db,b)).not.toThrow()
 delete db.profiles.old;db.active=s.id;s.studioImages=Array.from({length:63},()=>({data:''}))
 studioCapacity(db,s);reserve(db,s);expect(()=>studioCapacity(db,s)).toThrow()
 const empty=valid()
 empty.s.studioImages=Array.from({length:64},()=>({data:''}))
 expect(()=>studioCapacity(empty.db,empty.s)).toThrow()
})
test('a crash during summary never creates a fake turn or replay; unrelated user recovery survives',()=>{
 const {s,db}=valid(),{row}=reserve(db,s);finishBackground(row,'completed','ok',{version:'saved'})
 row.eventState='dispatching';row.summaryTurnId=randomUUID()
 s.messages.push({role:'assistant',turnId:row.summaryTurnId,backgroundEventId:row.eventId,runState:'interrupted',text:'partial'});s.recovery=['another',row.summaryTurnId]
 expect(recoverBackground(db)).toBe(true);expect(row.eventState).toBe('unknown');expect(s.messages.some(m=>m.backgroundEventId)).toBe(false);expect(s.recovery).toEqual(['another'])
})
for(const mode of ['success','save-fails','parent-stop'])test('completion waits for handoff transaction: '+mode,async()=>{
 const {s,db}=valid(),{row}=reserve(db,s,null),signal=new AbortController()
 let write,calls=0;const gate=new Promise(resolve=>write=resolve)
 const ctrl=controlBackground({row,signal:signal.signal,durable:()=>++calls===1?gate:Promise.resolve(true),changed(){},allowed:()=>true,suggestAfter:1})
 await Bun.sleep(15);const choosing=ctrl.choose(true).then(()=>true,()=>false);let finished=false
 const finish=ctrl.beginFinish().then(()=>{finished=true;finishBackground(row,'completed','ok',{version:'image'})})
 expect(publicBackground(db).backgroundTasks.length).toBe(0);expect(finished).toBe(false)
 if(mode==='parent-stop')signal.abort()
 write(mode!=='save-fails');expect(await choosing).toBe(mode==='success');await finish;ctrl.close()
 expect(row.source).toBe(mode==='success'?'system_suggestion':null);expect(!!row.eventState).toBe(mode==='success')
 if(mode==='success')expect(await ctrl.release).toEqual({detached:true})
 if(mode==='parent-stop')expect(ctrl.controller.signal.aborted).toBe(true)
})


test('current image facts stay scoped, contain no prompt/provider/secrets, and supersede historical running receipts',()=>{
 const {s,b,db}=valid(),{row,item,a}=reserve(db,s)
 const pending=studioContext(db,s)
 expect(pending.length).toBe(1);expect(pending[0].phase).toBe('running')
 item.output='{"status":"running"}';row.detail='private-provider-detail';row.promptDigest='hidden-digest'
 finishBackground(row,'unknown','private-detail');row.reasonCode='response-png'
 const facts=studioContext(db,s)
 expect(facts[0]).toMatchObject({taskId:row.id,originTurnId:a.turnId,phase:'unknown',submitted:true,artifactSaved:false,reasonCode:'response-png'})
 expect(JSON.stringify(facts)).not.toContain('private');expect(JSON.stringify(facts)).not.toContain('hidden-digest')
 expect(studioContext(db,b)).toEqual([])
 db.active=b.id;expect(publicBackground(db).studioTaskReceipts).toEqual([])
 db.active=s.id;expect(publicBackground(db).studioTaskReceipts[0].phase).toBe('unknown')
 s.messages=[];expect(studioContext(db,s)).toEqual([]);expect(publicBackground(db).studioTaskReceipts).toEqual([])
})

function rotationFixture(){
 const {s,b,db}=valid(),priorKey='mba_'+'a'.repeat(48),nextKey='mba_'+'b'.repeat(48)
 db.key=priorKey;db.profile='user-17';db.account={id:17,user:'fixture',refresh:'a'.repeat(48),expires:Date.now()+500000}
 const prior={key:db.key,account:db.account,profile:db.profile},next={key:nextKey,account:{id:17,user:'fixture',refresh:'b'.repeat(48),expires:Date.now()+1800000}}
 const scopeFor=(session)=>{try{return JSON.stringify([studioOwner(db,session),db.profile,keyProfile(db.key),session.id,session.root||'',session.projectId||''])}catch{return ''}}
 const record=(owner,source)=>{const r=reserve(db,owner,source);r.row.scope=scopeFor(owner);return r}
 return {db,s,b,prior,next,scopeFor,record}
}
test('exact refresh continuity migrates original detached requests and saved pending summaries only, not foreground/unknown rows',()=>{
 const {db,s,b,prior,next,scopeFor,record}=rotationFixture()
 const running=record(s,'model'),old=running.row.scope,foreground=record(s,null),notSubmitted=record(s,'model')
 notSubmitted.row.submitted=false
 const stored=record(b,'model'),bytes=syntheticPair()[0]
 const image=stageStudioResult(db,b,stored.item,stored.a,{bytes,sha256:createHash('sha256').update(bytes).digest('hex')},null,stored.row)
 finishBackground(stored.row,'completed','saved',{version:image.versionId})
 const rotate=planStudioCredentialRotation(db,prior,next,scopeFor,r=>r===running.row||r===notSubmitted.row)
 expect(running.row.scope).toBe(old);Object.assign(db,next);rotate()
 expect(running.row.scope).toBe(scopeFor(s));expect(stored.row.scope).toBe(scopeFor(b));expect(running.row.scope).not.toBe(old)
 expect(foreground.row.scope).toBe(old);expect(notSubmitted.row.scope).toBe(old)
 expect(running.row.submitted).toBe(true);expect(running.row.phase).toBe('running');expect(()=>rotate()).toThrow()
})
test('same account ID by itself, different grant, different profile/root/origin or expired old binding cannot migrate',()=>{
 const {db,s,b,prior,next,scopeFor,record}=rotationFixture()
 const good=record(s,'model'),bad=record(b,'model'),old=good.row.scope
 const mismatch={...next,account:{...next.account,id:18}}
 expect(()=>planStudioCredentialRotation(db,prior,mismatch,scopeFor,()=>true)).toThrow()
 db.account={...prior.account};expect(()=>planStudioCredentialRotation(db,prior,next,scopeFor,()=>true)).toThrow();db.account=prior.account
 const rotate=planStudioCredentialRotation(db,prior,next,scopeFor,()=>true)
 b.messages=[];Object.assign(db,next);rotate()
 expect(bad.row.scope).not.toBe(scopeFor(b));expect(good.row.scope).toBe(scopeFor(s));expect(good.row.scope).not.toBe(old)
})
test('a new unrelated login before application cannot call a rotation again or adopt detached paid work',()=>{
 const {db,s,prior,next,scopeFor,record}=rotationFixture(),{row}=record(s,'model'),old=row.scope
 const rotate=planStudioCredentialRotation(db,prior,next,scopeFor,()=>true)
 db.key='mba_'+'c'.repeat(48);db.account={...next.account,refresh:'c'.repeat(48)}
 expect(()=>rotate()).toThrow();expect(row.scope).toBe(old)
})
