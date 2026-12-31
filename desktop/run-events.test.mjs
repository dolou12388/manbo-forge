import {test,expect} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {startRunEvents,runEventsSince} from './run-events.mjs'

test('host sequence binds an approval command to exactly one step across reload',()=>{
  const turnId=randomUUID(),answer={turnId,runState:'running'},approval=randomUUID()
  const add=startRunEvents(answer)
  expect(add('tool',1)).toBe(true)
  expect(add('tool',1)).toBe(false)
  expect(add('approval',1,approval)).toBe(true)
  expect(add('allow',2,approval)).toBe(false)
  expect(add('allow',1,approval)).toBe(true)
  expect(add('deny',1,approval)).toBe(false)
  expect(add('received',1)).toBe(false)
  expect(add('outcome',1)).toBe(true)
  expect(add('received',1)).toBe(true)
  const events=runEventsSince(answer)
  expect(events.map(e=>e.seq)).toEqual([1,2,3,4,5,6])
  expect(events[3]).toMatchObject({approvalId:approval,commandId:turnId+'/4',callId:1})
  const restored=JSON.parse(JSON.stringify(answer))
  expect(runEventsSince(restored,2)).toEqual(events.slice(2))
  restored.runState='interrupted'
  expect(runEventsSince(restored,6)).toEqual([{kind:'finish',seq:7,id:turnId+'/7',outcome:'interrupted'}])
  expect(runEventsSince(restored,7)).toEqual([])
})
test('commands contain no executable payload, old messages have no synthetic audit history',()=>{
  const answer={turnId:randomUUID()}
  expect(runEventsSince(answer)).toEqual([])
  const add=startRunEvents(answer)
  expect(add('stop','private input')).toBe(true)
  expect(add('stop')).toBe(false)
  expect(add('send')).toBe(false)
  expect(JSON.stringify(answer)).not.toContain('private input')
  expect(()=>startRunEvents(answer)).toThrow()
  expect(runEventsSince({...answer,runEvents:{v:2,rows:[]}})).toEqual([])
})
