import {test,expect} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {startResearch} from './background-research.mjs'
import {prepareSearch} from './research.mjs'
import {recoverBackground,studioReservations,studioContext,summaryReady,publicBackground} from './background-jobs.mjs'

function fixture(){
  const s={id:randomUUID(),messages:[]},db={sessions:[s],active:s.id,profile:'user-1',key:'fake'}
  const done=Promise.withResolvers(),gate=Promise.withResolvers(),live=new Map(),notices=[]
  const options={db,s,live,scope:'test',secrets:[],plan:prepareSearch('github_lookup','sample'),valid:()=>db.sessions.includes(s),
    save:async()=>true,notice:r=>notices.push(r.phase),committed:()=>{},closed:done.resolve,barrier:async()=>{},update:()=>{},
    transport:async()=>{await gate.promise;return Response.json({items:[{full_name:'sample/demo',private:false}],total_count:1,incomplete_results:false})}}
  return {db,s,options,live,notices,release:gate.resolve,done:done.promise}
}
test('background lookup leaves the composer free and does not claim paid image slots or request summaries',async()=>{
  const {options,db,s,done,release,notices}=fixture()
  await startResearch(options)
  expect(studioReservations(db,s)).toEqual({session:0,global:0})
  expect(studioContext(db,s)).toEqual([])
  await expect(startResearch(options)).rejects.toThrow('相同检索')
  expect(s.messages).toHaveLength(2)
  s.messages.push({role:'user',text:'next'})
  db.active=randomUUID()
  release();await done
  expect(s.messages[1].text).toContain('sample/demo')
  expect(s.messages.at(-1).text).toBe('next')
  expect(summaryReady(db,s,false)).toBeNull()
  expect(notices).toEqual(['completed'])
  const view=publicBackground(db)
  expect(view.backgroundTasks[0].unread).toBe(true)
  expect(JSON.stringify(view)).not.toContain('sample')
})
test('cold recovery never repeats search and late responses cannot override cancellation',async()=>{
  const {options,db,s,live,release,done}=fixture()
  await startResearch(options)
  const cold=structuredClone(db)
  expect(recoverBackground(cold)).toBe(true)
  expect(cold.sessions[0].backgroundRuns[0].phase).toBe('cancelled')
  expect(recoverBackground(cold)).toBe(false)
  live.values().next().value.ctrl.controller.abort()
  release();await done
  expect(s.messages[1].text).toBe('')
  expect(s.backgroundRuns[0].phase).toBe('cancelled')
})
test('failed intent never sends, failed result never publishes sources or success',async()=>{
  const {options,s,live}=fixture()
  let calls=0
  await expect(startResearch({...options,save:async()=>false,transport:async()=>{calls++}})).rejects.toThrow('未发送')
  expect(calls).toBe(0);expect(s.messages).toHaveLength(0);expect(live.size).toBe(0)
  const second=fixture()
  let writes=0
  await startResearch({...second.options,save:async()=>++writes!==2})
  second.release();await second.done
  expect(second.s.messages[1].sources).toBeUndefined()
  expect(second.s.messages[1].text).toBe('')
  expect(second.notices).toEqual(['failed'])
})
