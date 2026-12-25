import {test,expect} from 'bun:test'
import {messageTime} from './message-time.mjs'
test('history shows only stored per-message times, never neighbouring or session metadata',()=>{
  for(const m of [null,{}, {role:'user',startedAt:1,updatedAt:42},{role:'assistant',elapsed:30},
    ...[0,-1,NaN,Infinity,1e16,'2026-12-15',false].map(createdAt=>({role:'user',createdAt}))])expect(messageTime(m)).toBeNull()
})
test('recorded creation and legacy assistant start format in the local calendar and 24-hour clock',()=>{
  const d=new Date(2026,11,15,0,5),t=d.getTime(),expected={label:'12月15日 00:05',iso:d.toISOString()}
  for(const m of [{role:'user',createdAt:t},{role:'assistant',startedAt:t},{role:'assistant',startedAt:t-999999,createdAt:t}])expect(messageTime(m)).toEqual(expected)
})
