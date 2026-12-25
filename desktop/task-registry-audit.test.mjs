import {expect,test} from 'bun:test'
import {TaskRegistry} from './task-registry.mjs'
const task=(id,root)=>({id,session:{id,root,messages:[]}})
test('unconfined shell excludes other workspaces until settlement',()=>{
 const p=new TaskRegistry(),a=p.add(task('a','D:\\alpha')),b=p.add(task('b','D:\\beta'))
 expect(p.acquire(a,{kind:'shell',detail:'Set-Content D:\\beta\\fixture.txt sample'})).toBe(true)
 expect(p.acquire(b,{kind:'file'})).toBe(false)
 p.finish(a)
 expect(p.acquire(b,{kind:'file'})).toBe(true)
})
test('unconfined shell cannot run while unrelated file writer holds a lease',()=>{
 const p=new TaskRegistry(),a=p.add(task('a','D:\\alpha')),b=p.add(task('b','D:\\beta'))
 expect(p.acquire(a,{kind:'file'})).toBe(true)
 expect(p.acquire(b,{kind:'shell',detail:'Set-Content D:\\alpha\\fixture.txt sample'})).toBe(false)
})
test('global exclusive lease never narrows to project scope on subsequent file call',()=>{
 const p=new TaskRegistry(),a=p.add(task('a','D:\\alpha')),b=p.add(task('b','D:\\beta'))
 expect(p.acquire(a,{kind:'shell'})).toBe(true)
 expect(p.acquire(a,{kind:'file'})).toBe(true)
 expect(p.acquire(b,{kind:'file'})).toBe(false)
})