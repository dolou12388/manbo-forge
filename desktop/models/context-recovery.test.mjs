import {test,expect} from 'bun:test'
import {keyProfile} from '../runtime-state.mjs'
import {contextPolicy,recordContextRejection,workerContextPolicy} from './context-policy.mjs'
import {parseContextRejection} from './context-overflow.mjs'
import {contextRecoveryQueue} from './context-recovery.mjs'

const evidence=(max=64000,total=null)=>({rejection:parseContextRejection(400,{error:{type:'invalid_request_error',code:'context_length_exceeded',max_input_tokens:max,...(total===null?{}:{max_context_length:total})}})})
const deferred=()=>{let release;const wait=new Promise(r=>{release=r});return {wait,release}}
function setup(){
 const key='offline-synthetic-key',db={key,profile:keyProfile(key),models:['m','n'],sessions:[]}
 const live=new Set(),faultOwners=new Set(),acks=[],stops=[],writes=[]
 const io={save:async()=>true}
 const job=(id,model='m')=>{
   const s={id,model};db.sessions.push(s)
   const j={runId:id,session:s,recoveryProfile:db.profile,recoveryKey:keyProfile(db.key),contextRecoveryAllowed:true,
     answer:{model},calls:new Map(),contextPolicy:workerContextPolicy(db,model,{auto:true})}
   live.add(j);return j
 }
 const enqueue=contextRecoveryQueue({getDB:()=>db,live:j=>live.has(j),faultOwners,keyProfile,
   persist:async()=>{writes.push(structuredClone(db.contextWindowAdjustments));return io.save()},
   stop:(j,why)=>{j.stopping=true;stops.push([j.runId,why])},send:(j,v)=>acks.push([j.runId,v]),update:()=>{}})
 return {db,io,job,live,faultOwners,acks,stops,writes,enqueue}
}

test('two independent pre-tool turns with the same refusal receive per-turn ACKs only AFTER one durable write',async()=>{
 const h=setup(),a=h.job('a'),b=h.job('b'),ready=deferred(),disk=deferred()
 h.io.save=()=>{ready.release();return disk.wait}
 const x=h.enqueue(a,evidence()),y=h.enqueue(b,evidence())
 await ready.wait
 expect(h.acks).toEqual([]);expect(a.contextRecoveryPersisted).toBeUndefined();expect(b.contextRecoveryPersisted).toBeUndefined()
 disk.release(true);await Promise.all([x,y])
 expect(h.writes).toHaveLength(1);expect(h.acks).toEqual([['a',true],['b',true]]);expect(h.stops).toEqual([])
 expect([a.contextRecoveryPersisted,b.contextRecoveryPersisted]).toEqual([true,true])
 // The same run's duplicate notification is not a new admission.
 await h.enqueue(b,evidence());expect(h.acks.at(-1)).toEqual(['b',false]);expect(h.writes).toHaveLength(1)
})
test('storage failure/rejection never permits either turn; unrelated queued work cannot clear owner hold',async()=>{
 for(const mode of ['false','throw']){
   const h=setup(),a=h.job('a'),b=h.job('b')
   h.io.save=async()=>{if(mode==='throw')throw Error('fake storage unavailable');return false}
   await Promise.all([h.enqueue(a,evidence()),h.enqueue(b,evidence())])
   expect(h.acks).toEqual([['a',false],['b',false]])
   expect(h.faultOwners.has(h.db.profile)).toBe(true);expect(a.session.contextAutoHold).toBe(true)
   expect(h.writes).toHaveLength(2);expect(h.db.contextWindowAdjustments).toBeUndefined()
 }
})
test('equal in-memory row not written by coordinator is not durability proof',async()=>{
 const h=setup(),a=h.job('a'),stale=h.job('stale')
 expect(recordContextRejection(h.db,'m',stale.contextPolicy,evidence().rejection)).toBe(true)
 await h.enqueue(a,evidence())
 expect(h.acks).toEqual([['a',false]]);expect(h.writes).toHaveLength(0)
})
test('two receipts can strictly narrow further; obsolete or wider stale worker cannot borrow smaller budget',async()=>{
 const h=setup(),a=h.job('a'),b=h.job('b'),c=h.job('c'),d=h.job('d')
 await h.enqueue(a,evidence(64000));await h.enqueue(b,evidence(16000));await h.enqueue(c,evidence(64000));await h.enqueue(d,evidence(16000))
 expect(h.acks).toEqual([['a',true],['b',true],['c',false],['d',true]]);expect(h.writes).toHaveLength(2)
 expect(contextPolicy(h.db,'m').observedInput).toBe(16000)
})
test('a partial improvement persists the useful limit but does not admit a now-too-wide proposal',async()=>{
 const h=setup(),a=h.job('a'),b=h.job('b')
 await h.enqueue(a,evidence(10000));await h.enqueue(b,evidence(18000,40000))
 expect(h.acks).toEqual([['a',true],['b',false]]);expect(h.writes).toHaveLength(2)
 const row=Object.values(h.db.contextWindowAdjustments.rows)[0]
 expect(row.input).toBe(10000);expect(row.total).toBe(40000)
})
test('matching input alone cannot waive a smaller output allowance from a different refusal',async()=>{
 const h=setup(),a=h.job('a'),b=h.job('b')
 await h.enqueue(a,evidence(1024,2048));await h.enqueue(b,evidence(1024))
 expect(h.acks).toEqual([['a',true],['b',false]]);expect(h.writes).toHaveLength(1)
})
test('cancellation, tool/result, output, permissions and protocol changes revoke pending ACK after flush',async()=>{
 const cases=[
   (h,j)=>{j.stopping=true},(h,j)=>h.live.delete(j),(h,j)=>{j.contextRecoveryAllowed=false},(h,j)=>{j.session.contextAutoHold=true},
   (h,j)=>{j.answer.text='partial'},(h,j)=>{j.answer.thinking='visible status'},(h,j)=>{j.toolSeen=true},
   (h,j)=>j.calls.set(1,{}),(h,j)=>{j.answer.tools=[{}]},(h,j)=>{j.compactionStarted=true},
   (h,j)=>{h.db.sessions=[]},(h,j)=>{h.db.key='different';h.db.profile=keyProfile(h.db.key)},
   (h,j)=>{j.session.model='n'},(h,j)=>{h.db.protocolPreferences={[h.db.profile]:'responses'}},
 ]
 for(const mutate of cases){
   const h=setup(),a=h.job('a'),ready=deferred(),disk=deferred()
   h.io.save=()=>{ready.release();return disk.wait}
   const p=h.enqueue(a,evidence())
   await ready.wait;mutate(h,a);disk.release(true);await p
   expect(h.acks).toEqual([['a',false]]);expect(a.contextRecoveryPersisted).toBeUndefined()
 }
})
test('one first-session cancellation cannot erase a durable observation for a separate, still eligible session',async()=>{
 const h=setup(),a=h.job('a'),b=h.job('b'),ready=deferred(),disk=deferred()
 h.io.save=()=>{ready.release();return disk.wait}
 const both=Promise.all([h.enqueue(a,evidence()),h.enqueue(b,evidence())])
 await ready.wait;a.stopping=true;disk.release(true);await both
 expect(h.acks).toEqual([['a',false],['b',true]]);expect(h.writes).toHaveLength(1)
})
