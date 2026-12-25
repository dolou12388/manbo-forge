import {test,expect} from 'bun:test'
import {localDateInput,parseScheduleInstant,scheduleZone,scheduleCadence,scheduleEligibility,eligibleScheduleSessions,validateScheduleDraft} from './schedule-format.mjs'
test('absolute once datetime input uses pinned zone rather than host clock',()=>{
  const t=Date.UTC(2027,0,15,4,30)
  expect(localDateInput(t,'Asia/Shanghai')).toBe('2027-01-15T12:30')
  expect(parseScheduleInstant('2027-01-15T12:30','Asia/Shanghai')).toEqual({startAt:t})
  expect(parseScheduleInstant('2027-01-15T04:30','UTC')).toEqual({startAt:t})
  expect(parseScheduleInstant('2027-02-31T12:30','UTC')).toHaveProperty('error')
  expect(parseScheduleInstant('2027-03-14T02:30','America/New_York')).toHaveProperty('error')
  expect(parseScheduleInstant('2027-11-07T01:30','America/New_York')).toHaveProperty('error')
  expect(scheduleZone('invalid')).toBe('UTC')
})
const state={models:['demo-1','demo-2'],projects:[{id:'archive',archived:true}],sessions:[{id:'a',model:'demo-1'},{id:'b',model:'demo-3'},{id:'c',model:'demo-1',archived:true},{id:'d',model:'demo-1',projectId:'archive'}],tasks:[]}
const draft={name:'task',prompt:'explicit task',sessionId:'a',kind:'once',start:'2027-01-15T12:30',timeZone:'Asia/Shanghai',enabled:false,maxRuns:'3',hour:'12',minute:'30',intervalMinutes:'30'}
test('schedule includes only target session current authorized model and explicit enabled setting',()=>{
  expect(eligibleScheduleSessions(state).map(x=>x.id)).toEqual(['a'])
  const now=Date.UTC(2027,0,1)
  expect(validateScheduleDraft(draft,state,{now}).value).toEqual({name:'task',prompt:'explicit task',sessionId:'a',model:'demo-1',kind:'once',timeZone:'Asia/Shanghai',enabled:false,maxRuns:1,startAt:Date.UTC(2027,0,15,4,30)})
  expect(validateScheduleDraft({...draft,sessionId:'b'},state,{now})).toHaveProperty('error')
  expect(validateScheduleDraft({...draft},state,{now:Date.UTC(2027,1,1)})).toHaveProperty('error')
  expect(validateScheduleDraft({...draft,prompt:'x'.repeat(8001)},state,{now})).toHaveProperty('error')
})
test('daily and interval settings retain pinned timezone and backend bounds',()=>{
  expect(validateScheduleDraft({...draft,kind:'daily',enabled:true},state).value).toMatchObject({hour:12,minute:30,timeZone:'Asia/Shanghai',enabled:true,maxRuns:3})
  expect(validateScheduleDraft({...draft,kind:'interval',intervalMinutes:'15'},state).value).toMatchObject({intervalMinutes:15,maxRuns:3})
  for(const intervalMinutes of ['14','43201','15.5'])expect(validateScheduleDraft({...draft,kind:'interval',intervalMinutes},state)).toHaveProperty('error')
  for(const maxRuns of ['0','366','0.5'])expect(validateScheduleDraft({...draft,kind:'daily',maxRuns},state)).toHaveProperty('error')
  expect(scheduleCadence({...draft,kind:'daily',hour:8,minute:9})).toBe('每天 08:09')
})
test('run now guard blocks consumed, model changes, active target and invalid scope',()=>{
  const row={sessionId:'a',model:'demo-1',kind:'once',maxRuns:1,runCount:0,status:'paused'}
  expect(scheduleEligibility(row,state)).toBe('')
  expect(scheduleEligibility({...row,runCount:1},state)).toMatch(/次数/)
  expect(scheduleEligibility({...row,model:'demo-2'},state)).toMatch(/模型/)
  expect(scheduleEligibility({...row,targetValid:false},state)).toMatch(/目标/)
  expect(scheduleEligibility(row,{...state,tasks:[{id:'a'}]})).toMatch(/运行/)
  expect(scheduleEligibility({...row,status:'running'},state)).toMatch(/运行/)
  expect(scheduleEligibility({...row,pausedReason:'invalid'},state)).toMatch(/无效/)
})
