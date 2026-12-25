import {expect,test} from 'bun:test'
import {TaskRegistry} from './task-registry.mjs'
function task(id,root='D:\\repo'){
  return {id,session:{id,root,messages:[],title:'Project '+id},answer:{model:'demo'},controller:new AbortController()}
}
test('session reservations, concurrency and stale targets',()=>{
  const pool=new TaskRegistry(),j=pool.add(task('a'))
  expect(()=>pool.add(task('a'))).toThrow()
  pool.add(task('b'));pool.add(task('c'))
  expect(()=>pool.add(task('d'))).toThrow()
  expect(pool.target(j)).toBe(j)
  pool.finish(j)
  const next=pool.add(task('a'))
  expect(()=>pool.target(j)).toThrow()
  expect(pool.finish(j)).toBe(false)
  expect(pool.owns(next)).toBe(true)
})
test('overlap lock uses Windows path boundaries, reentry and cleanup',()=>{
  for(const root of ['d:\\REPO','D:\\repo\\nested','D:\\repo\\..','d:\\repo\\']){
    const pool=new TaskRegistry(),a=pool.add(task('a')),b=pool.add(task('b',root)),c=pool.add(task('c','D:\\repo-other'))
    expect(pool.acquire(a,{kind:'file'})).toBe(true)
    expect(pool.acquire(a,{kind:'file'})).toBe(true)
    expect(pool.acquire(b,{kind:'shell'})).toBe(false)
    expect(pool.acquire(c,{kind:'file'})).toBe(true)
    expect(pool.acquire(b,{kind:'research'})).toBe(true)
    pool.finish(a);pool.finish(c)
    expect(pool.acquire(b,{kind:'shell'})).toBe(true)
    expect(pool.acquire(a,{kind:'file'})).toBe(false)
  }
})
test('external tool writer is exclusive and no approval body appears in summaries',()=>{
  const pool=new TaskRegistry(),a=pool.add(task('a','')),b=pool.add(task('b'))
  a.approval={info:{id:'only-a',title:'Tool',detail:'private arguments'}}
  a.answer.team=[{name:'assistant',task:'review',status:'分析中',result:'private report'}]
  expect(pool.acquire(a,{kind:'mcp'})).toBe(true)
  expect(pool.acquire(b,{kind:'file'})).toBe(false)
  expect(pool.views()[0].status).toBe('待审批')
  expect(pool.views()[1].approvalId).toBeUndefined()
  expect(JSON.stringify(pool.views())).not.toContain('private')
  pool.finish(a)
  expect(pool.acquire(b,{kind:'file'})).toBe(true)
})

test('browser and Computer Use operations acquire a global exclusive lease',()=>{
  for(const kind of ['browser','computer']){
    const pool=new TaskRegistry(),a=pool.add(task('a','D:\\a')),b=pool.add(task('b','D:\\b'))
    expect(pool.acquire(a,{kind})).toBe(true)
    expect(pool.acquire(b,{kind:'file'})).toBe(false)
    expect(pool.acquire(a,{kind:'file'})).toBe(true)
    expect(pool.acquire(b,{kind:'computer'})).toBe(false)
    pool.finish(a)
    expect(pool.acquire(b,{kind:'computer'})).toBe(true)
  }
})