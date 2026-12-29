import {test,expect} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {startBackgroundTeam,memberBudget} from './background-team.mjs'
import {committedBackgroundView,publicBackground,recoverBackground,studioReservations,summaryReady} from './background-jobs.mjs'

function fixture(){
  const s={id:randomUUID(),messages:[],model:'mock'}
  const db={profile:'user-1',key:'mock',sessions:[s],active:s.id}
  const team=[0,1].map(i=>({task:'task '+i,model:'mock',status:'等待中',reads:[]}))
  const live=new Map(),gate=Promise.withResolvers(),done=Promise.withResolvers(),calls=[],notices=[]
  const options={s,db,team,text:'test',scope:'owned',live,valid:()=>db.profile==='user-1'&&db.sessions.includes(s),
    save:async()=>true,committed:()=>{},update:()=>{},closed:done.resolve,notice:r=>notices.push(r.phase),barrier:async()=>{},
    run:async(m,signal,track)=>{
      calls.push(m.allocation)
      m.status='分析中';track()
      await gate.promise
      if(signal.aborted)m.status='已停止'
      else{m.status='已完成';m.result='private report'}
      track()
    }}
  return {s,db,options,live,calls,notices,finish:async()=>{gate.resolve();await done.promise}}
}
test('one background group, independent stops, no image reservations or automatic summary',async()=>{
  const f=fixture()
  await startBackgroundTeam(f.options)
  expect(f.calls).toEqual([memberBudget,memberBudget])
  expect(studioReservations(f.db,f.s).global).toBe(0)
  await expect(startBackgroundTeam(f.options)).rejects.toThrow('已有后台分工')
  f.live.values().next().value.assistants[0].abort()
  f.db.active=randomUUID()
  await f.finish()
  const [a,b]=f.s.messages[1].team
  expect(a.status).toBe('已停止');expect(b.result).toBe('private report')
  expect(summaryReady(f.db,f.s,false)).toBeNull()
  const view=publicBackground(f.db)
  expect(view.backgroundTasks[0].unread).toBe(true)
  expect(JSON.stringify(view)).not.toContain('private report')
  expect(f.live.size).toBe(0)
})
test('invalidated session never receives a late report, interrupted submissions stay unknown',async()=>{
  const f=fixture()
  await startBackgroundTeam(f.options)
  const cold=structuredClone(f.db)
  expect(recoverBackground(cold)).toBe(true)
  expect(cold.sessions[0].backgroundRuns[0].phase).toBe('unknown')
  expect(cold.sessions[0].messages[1].team.every(m=>m.status==='已停止')).toBe(true)
  expect(recoverBackground(cold)).toBe(false)
  f.db.profile='user-2'
  await f.finish()
  expect(f.s.backgroundRuns[0].phase).toBe('cancelled')
  expect(JSON.stringify(f.s)).not.toContain('private report')
  expect(publicBackground(f.db).backgroundTasks).toHaveLength(0)
})
test('failed intent launches no workers and failed final commit cannot announce success',async()=>{
  const f=fixture()
  await expect(startBackgroundTeam({...f.options,save:async()=>false})).rejects.toThrow('未启动')
  expect(f.calls).toHaveLength(0);expect(f.s.messages).toHaveLength(0);expect(f.live.size).toBe(0)
  const g=fixture()
  let n=0,masked
  await startBackgroundTeam({...g.options,save:async()=>{
    if(++n===2){masked=JSON.stringify(committedBackgroundView(g.s,{messages:g.s.messages}));return false}
    return true
  }})
  await g.finish()
  expect(n).toBe(3);expect(masked).not.toContain('private report')
  expect(JSON.stringify(g.s)).not.toContain('private report')
  expect(g.notices).toEqual(['failed'])
})

test('restart settles a pending member whose partner was still reading',async()=>{
 const f=fixture()
 await startBackgroundTeam(f.options)
 const cold=structuredClone(f.db),members=cold.sessions[0].messages[1].team
 members[0].status='待保存'
 await f.finish()
 expect(recoverBackground(cold)).toBe(true)
 expect(members.map(m=>m.status)).toEqual(['未保存','已停止'])
 expect(recoverBackground(cold)).toBe(false)
})
