import {test,expect} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {admitGraph,planGraph,splitBudget,graphBudgetRows,dispatchGraph,graphChanged,graphReference,prepareGraphResume,graphSummary,graphWritePaths,safeGraphReceipt,graphRootSnapshot,graphRootMatches,graphResourceSnapshot,graphRefreshBaseline} from './advanced-team.mjs'
const profiles=[{id:'a',name:'Design',model:'m1',capability:'设计实现',enabled:true},{id:'b',name:'Review',model:'m2',capability:'验证审查',enabled:true},{id:'c',name:'Disabled',model:'m3',capability:'other',enabled:false}]
const models=['m1','m2','m3']
const make=(limit=2,budget=128000)=>admitGraph({text:'synthetic',mode:'graph',limit,budget},models,profiles)
const task=(id,agentId,role='analysis',dependsOn=[],writes=[])=>({id,agentId,role,task:'synthetic task '+id,dependsOn,writes})
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'manbo-graph-'))
const settings=(plan,policy=make())=>{const graph={limit:policy.limit,budget:policy.budget,files:plan.files};graphBudgetRows(plan.rows,graph.budget);return graph}

test('strict admitted roster, bounded graph/task roles and unique real models',()=>{
  const p=make();expect(p.profiles.map(x=>x.id)).toEqual(['a','b']);expect(Object.isFrozen(p.profiles)).toBe(true);expect(splitBudget(128000)).toEqual({total:128000,leader:51200,children:76800})
  expect(()=>admitGraph({text:'x',mode:'graph',limit:4,budget:128000},models,profiles)).toThrow()
  expect(()=>admitGraph({text:'x',mode:'graph',limit:1,budget:2},models,profiles)).toThrow()
  expect(()=>planGraph({tasks:[task('T1','c')]},p,models,'')).toThrow()
  expect(()=>planGraph({tasks:[task('T1','a'),task('T2','b')]},make(1),models,'')).toThrow()
  expect(()=>planGraph({tasks:[task('T1','a','review',[],['f.txt'])]},p,models,'')).toThrow()
  expect(()=>planGraph({tasks:[{...task('T1','a'),task:'sk-synthetic-secret-credentials-123456'}]},p,models,'')).toThrow()
  expect(()=>planGraph({tasks:[task('T1','a'),task('T1','b')]},p,models,'')).toThrow()
  expect(()=>planGraph({tasks:[task('T1','a','analysis',['T2']),task('T2','b','analysis',['T1'])]},p,models,'')).toThrow('循环')
  expect(()=>planGraph({tasks:[task('T1','a','analysis',['T2'])]},p,models,'')).toThrow('不存在')
  expect(()=>planGraph({tasks:[{...task('T1','a'),fake:true}]},p,models,'')).toThrow()
})
test('real canonical file conflicts, paths, fingerprints and same-content inode replacement',()=>{
  const root=temp();try{
    fs.writeFileSync(path.join(root,'one.txt'),'SYNTHETIC');fs.mkdirSync(path.join(root,'sub'))
    const p=make()
    expect(()=>planGraph({tasks:[task('T1','a','implement',[],['one.txt']),task('T2','b','implement',[],['ONE.txt'])]},p,models,root)).toThrow('文件冲突')
    const x=planGraph({tasks:[task('T1','a','implement',[],['one.txt','sub/new.txt']),task('T2','b','implement',['T1'],['ONE.txt'])]},p,models,root)
    expect(x.files.length).toBe(2);expect(graphChanged(root,x.files)).toEqual([])
    expect(graphWritePaths('apply_patch',{edits:[{path:'one.txt'},{path:'sub/new.txt'}]})).toEqual(['one.txt','sub/new.txt'])
    for(const bad of ['../outside.txt','C:\\outside.txt','\\\\host\\share\\f','.env','secrets.pem','one.txt:stream','new-parent/file.txt'])expect(()=>planGraph({tasks:[task('T1','a','implement',[],[bad])]},p,models,root)).toThrow()
    fs.renameSync(path.join(root,'one.txt'),path.join(root,'old.txt'));fs.writeFileSync(path.join(root,'one.txt'),'SYNTHETIC');expect(graphChanged(root,x.files)).toEqual(['one.txt'])
    fs.writeFileSync(path.join(root,'sub','new.txt'),'external');expect(graphChanged(root,x.files)).toEqual(['one.txt','sub/new.txt'])
  }finally{fs.rmSync(root,{recursive:true,force:true})}
})
test('bounded waves share actual completed dependency report, same member serial; durable claim before request',async()=>{
  const p=make(),plan=planGraph({tasks:[task('T1','a'),task('T2','b'),task('T3','a','review',['T1','T2']),task('T4','b','review',['T3'])]},p,models,'')
  const graph=settings(plan),controller=new AbortController(),events=[],running=new Set();let peak=0,saves=0
  await dispatchGraph(plan.rows,graph,{signal:controller.signal,memberSignal:()=>controller.signal,alive:()=>true,save:async()=>{saves++;events.push('save');return true},update:()=>{},changed:()=>[],
    run:async(row,frame)=>{expect(saves).toBeGreaterThan(0);expect(running.has(row.agentId)).toBe(false);running.add(row.agentId);peak=Math.max(peak,running.size);events.push('start:'+row.taskId)
      if(row.taskId==='T3'){expect(frame.text).toContain('REPORT_T1');expect(frame.text).toContain('REPORT_T2')}
      if(row.taskId==='T4'){expect(frame.text).toContain('REPORT_T3');expect(frame.text).not.toContain('REPORT_T1')}
      await Bun.sleep(10);row.status='已完成';row.result='REPORT_'+row.taskId;running.delete(row.agentId);events.push('finish:'+row.taskId)
    }})
  expect(peak).toBe(2);expect(events.indexOf('start:T3')).toBeGreaterThan(events.indexOf('finish:T2'));expect(events.indexOf('start:T4')).toBeGreaterThan(events.indexOf('finish:T3'));expect(graph.status).toBe('completed')
  expect(plan.rows.reduce((n,r)=>n+r.allocation,graph.leader||splitBudget(graph.budget).leader)).toBeLessThanOrEqual(graph.budget)
  expect(graphSummary(plan.rows,graph)).toContain('REPORT_T4')
})
test('failure stops dependents, unrelated continues, explicit safe resume skips finished tasks',async()=>{
  const p=make(),plan=planGraph({tasks:[task('T1','a'),task('T2','b'),task('T3','a','review',['T1','T2'])]},p,models,'')
  const graph=settings(plan),c=new AbortController(),ids=[]
  await dispatchGraph(plan.rows,graph,{signal:c.signal,memberSignal:()=>c.signal,alive:()=>true,save:async()=>true,update:()=>{},changed:()=>[],run:async r=>{ids.push(r.taskId);r.status=r.taskId==='T1'?'已完成':'失败';if(r.taskId==='T1')r.result='Synthetic report\nsecond line'}})
  expect(ids.sort()).toEqual(['T1','T2']);expect(graph.status).toBe('partial');expect(plan.rows[2].status).toBe('依赖未完成')
  const resumed=prepareGraphResume({graph,team:plan.rows},p,models,'',[])
  expect(resumed.rows[0].reused).toBe(true);expect(resumed.rows[0].result).toContain('second line')
  expect(()=>prepareGraphResume({graph:{...graph,leaderChanged:true},team:plan.rows},p,models,'',[])).toThrow()
  const next=settings(resumed);ids.length=0
  await dispatchGraph(resumed.rows,next,{signal:c.signal,memberSignal:()=>c.signal,alive:()=>true,save:async()=>true,update:()=>{},changed:()=>[],run:async(r,frame)=>{ids.push(r.taskId);if(r.taskId==='T3')expect(frame.text).toContain('reused":true');r.status='已完成';r.result='fresh'}})
  expect(ids).toEqual(['T2','T3']);expect(next.status).toBe('completed')
})
test('budget/scope and durable failures never dispatch unauthorized work',async()=>{
  const p=make(),x=planGraph({tasks:[task('T1','a'),task('T2','b','analysis',['T1'])]},p,models,'')
  const g=settings(x),c=new AbortController();let called=0
  await expect(dispatchGraph(x.rows,g,{signal:c.signal,memberSignal:()=>c.signal,alive:()=>true,save:async()=>false,update:()=>{},changed:()=>[],run:async()=>{called++}})).rejects.toThrow('保存失败')
  expect(called).toBe(0);expect(g.status).toBe('partial')
  const y=planGraph({tasks:[task('T1','a'),task('T2','b','analysis',['T1'])]},p,models,'')
  await dispatchGraph(y.rows,settings(y),{signal:c.signal,memberSignal:()=>c.signal,alive:()=>true,save:async()=>true,update:()=>{},changed:r=>r.taskId==='T1'?['x.txt']:[],run:async()=>{called++}})
  expect(called).toBe(0);expect(y.rows.map(r=>r.status)).toEqual(['文件冲突','依赖未完成'])
  expect(()=>graphReference(y.rows[1],y.rows)).toThrow('依赖成果缺失')
  expect(safeGraphReceipt({limit:1000,reserved:1001,requests:1,providerTokens:0,unknownRequests:1,exhausted:true},1000)).toBeNull()
  expect(safeGraphReceipt({limit:1000,reserved:999,requests:1,providerTokens:24,unknownRequests:0,exhausted:false},1000).providerTokens).toBe(24)
})

test('only exact applied receipt refreshes graph baseline and root replacement fails closed',()=>{
 const root=temp(),renamed=root+'-renamed'
 try{
  const name='a.txt',f=path.join(root,name);fs.writeFileSync(f,'ORIGINAL')
  const owner=graphRootSnapshot(root),prior=graphResourceSnapshot(root,name);expect(graphRootMatches(root,owner)).toBe(true)
  fs.writeFileSync(f,'APPROVED');const applied=graphResourceSnapshot(root,name)
  const receipt={state:'applied',files:[{path:name,state:'applied',after:{sha256:applied.sha256,length:applied.size,identity:{dev:applied.dev,ino:applied.ino,mtimeMs:applied.mtime,ctimeMs:applied.ctime,mode:applied.mode}}}]}
  expect(graphRefreshBaseline(root,prior,receipt)).toEqual(applied)
  fs.writeFileSync(f,'EXTERNAL');expect(graphRefreshBaseline(root,prior,receipt)).toEqual(prior);expect(graphChanged(root,[applied])).toEqual([name])
  fs.renameSync(root,renamed);fs.mkdirSync(root);expect(graphRootMatches(root,owner)).toBe(false)
 }finally{if(fs.existsSync(root))fs.rmSync(root,{recursive:true,force:true});if(fs.existsSync(renamed))fs.rmSync(renamed,{recursive:true,force:true})}
})
