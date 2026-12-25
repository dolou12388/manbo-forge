import {expect,test} from 'bun:test'
import {scheduledWireWindow} from './scheduled-window'
test('scheduled first wire is bounded and cannot re-open after expiration or clock reversal',()=>{
  const t=1800000000000
  const okay=scheduledWireWindow(t,t+60000,t,1000)
  expect(okay(t+1000,2000)).toBe(true)
  expect(okay(t+120000,121000)).toBe(true) // approved later continuation
  const late=scheduledWireWindow(t,t+60000,t,1000)
  expect(late(t+60001,61001)).toBe(false)
  expect(late(t+2000,3000)).toBe(false) // latch; no retry after a clock correction
  const moved=scheduledWireWindow(t,t+60000,t,1000)
  expect(moved(t+8000,1001)).toBe(false)
  const backward=scheduledWireWindow(t,t+60000,t,1000)
  expect(backward(t-1001,1001)).toBe(false)
  expect(scheduledWireWindow(t,undefined,t,1000)(t,1000)).toBe(false)
  expect(scheduledWireWindow(t,t+60001,t,1000)(t,1000)).toBe(false)
  expect(scheduledWireWindow(undefined,undefined,t,1000)(t+100000,1001)).toBe(true)
})
