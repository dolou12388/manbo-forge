import {test,expect} from 'bun:test'
import {reserveBackground,finishBackground,summaryReady,recoverBackground,publicBackground,studioReservations} from './background-jobs.mjs'
import {controlBackground} from './background-control.mjs'
const fixture=()=>{const s={id:'a',messages:[{role:'assistant',turnId:'one',runState:'succeeded'}]},db={key:'fixture-key',profile:'owner',active:'a',projects:[],sessions:[s]};return {s,db}}
const input={originTurnId:'one',toolCallId:7,scope:'root',model:'image',label:'生成图片'}
test('host assigns durable identifiers, charges a slot once per origin, serializes completion only at an idle committed boundary',()=>{
 const {s,db}=fixture(),row=reserveBackground(db,s,{...input,source:'model'})
 expect(row.id).not.toBe(row.runId);expect(()=>reserveBackground(db,s,input)).toThrow()
 expect(studioReservations(db,s)).toEqual({session:1,global:1})
 row.submitted=true;expect(finishBackground(row,'completed','已保存',{version:'v1',unread:true})).toBe(true)
 expect(finishBackground(row,'completed','重复')).toBe(false);expect(studioReservations(db,s).session).toBe(0)
 expect(summaryReady(db,s,true)).toBe(null);expect(summaryReady(db,s,false)).toBe(row)
 expect(publicBackground(db).backgroundTasks[0].unread).toBe(true); expect(publicBackground({...db,key:''}).backgroundTasks).toHaveLength(0)
 row.eventState='dispatching';expect(recoverBackground(db)).toBe(true);expect(row.eventState).toBe('unknown');expect(summaryReady(db,s,false)).toBe(null)
})
test('cold-start separates never submitted, external unknown and saved work with provable summary',()=>{
 const {s,db}=fixture(),a=reserveBackground(db,s,input),b=reserveBackground(db,s,{...input,originTurnId:'two',source:'model'});b.submitted=true
 expect(recoverBackground(db)).toBe(true);expect(a.phase).toBe('cancelled');expect(b.phase).toBe('unknown')
 b.phase='completed';b.eventState='dispatching';b.summaryTurnId='summary';b.eventId='event'
 s.messages.push({role:'assistant',runState:'succeeded',turnId:'summary',backgroundEventId:'event'})
 expect(recoverBackground(db)).toBe(true);expect(b.eventState).toBe('delivered');expect(recoverBackground(db)).toBe(false)
})
test('suggestion acceptance is independent from paid approval, moves an existing control, and cannot revive completed work',async()=>{
 const {s,db}=fixture(),r=reserveBackground(db,s,input),fg=new AbortController();r.submitted=true
 const c=controlBackground({row:r,signal:fg.signal,durable:async()=>true,changed(){},allowed:()=>true,suggestAfter:3})
 await Bun.sleep(20);expect(publicBackground(db).backgroundSuggestions).toHaveLength(1)
 await c.choose(true);expect(await c.release).toEqual({detached:true});fg.abort();expect(c.controller.signal.aborted).toBe(false)
 expect(r.source).toBe('system_suggestion');c.close();await expect(c.choose(true)).rejects.toThrow()
 const b=reserveBackground(db,s,{...input,originTurnId:'another'});b.submitted=true
 const d=controlBackground({row:b,durable:async()=>true,changed(){},allowed:()=>true,suggestAfter:3})
 await Bun.sleep(20);await d.choose(false);expect(b.source).toBe(null);expect(publicBackground(db).backgroundSuggestions).toHaveLength(0);d.close()
})
