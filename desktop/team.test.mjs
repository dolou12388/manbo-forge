import {test,expect} from 'bun:test'
import {planTeam,runAssistant,teamContext,manualAssignment} from './team.mjs'
import {markInterrupted} from './runtime-state.mjs'
test('manual assignments keep shared context subordinate and omit a sibling question from the child request',()=>{
  const rows=[{task:'请全面分析当前项目，各自独立完成分工，不要修改任何文件。'},{task:'请告诉我 JavaScript 和 TypeScript 的区别。'}]
  const first=manualAssignment(rows[0],rows,rows[1].task)
  expect(first).not.toContain('JavaScript')
  expect(first.endsWith(rows[0].task)).toBe(true)
  expect(manualAssignment(rows[0],rows,'请告诉我 JAVASCRIPT 和 TypeScript 的区别?')).not.toContain('JAVASCRIPT')
  expect(manualAssignment(rows[1],rows,rows[1].task).split('JavaScript')).toHaveLength(2)
  const shared=manualAssignment(rows[0],rows,'优先查看桌面端')
  expect(shared).toContain('优先查看桌面端')
  expect(shared.endsWith(rows[0].task)).toBe(true)
  const summary=teamContext(rows,undefined,true).text
  expect(summary).toContain('分别汇总')
  expect(summary).toContain('"workspaceReadAttempts":0')
})
const task={model:'demo',task:'review'}
test('strict model, task size and concurrency limits',()=>{
  for(const tasks of [null,[],[task],[task,task,task],[task,{...task,model:'invalid'}],[task,{...task,task:' '}],[task,{...task,task:'x'.repeat(801)}]])
    expect(()=>planTeam(tasks,['demo'])).toThrow()
})
function fixture(workspace=true,timeout=1000){
  const [row]=planTeam([task,task],['demo'])
  const signal=new AbortController(),sent=[]
  let receive,retired=0,reads=0
  const done=runAssistant({row,input:{runId:'child',workspace,text:'x'},signal:signal.signal,
    launch:cb=>{receive=cb;return {location:'temp'}},retire:()=>retired++,send:(_,msg)=>sent.push(msg),
    read:async()=>{reads++;return 'r'},redact:s=>s.replaceAll('sensitive','***'),update(){},timeout})
  return {row,done,sent,signal,receive:msg=>receive({runId:'child',...msg}),counts:()=>[retired,reads]}
}
test('block writes, shell, MCP, delegation and rootless reads before execution',async()=>{
  for(const name of ['write_file','edit_file','apply_patch','run_terminal','call_mcp_tool','delegate','read_file']){
    const f=fixture(name!=='read_file')
    await f.receive({type:'tool',id:1,name,args:{}})
    await f.done
    expect(f.row.status).toBe('已拦截')
    expect(f.counts()).toEqual([1,0])
  }
})
test('ignore other turns, cap output, strip secrets, exclude read logs from merge',async()=>{
  const f=fixture()
  await f.receive({type:'complete',runId:'unrelated'})
  expect(f.row.status).toBe('分析中')
  await f.receive({type:'tool',name:'read_file',id:1,args:{path:'secret-path'}})
  await f.receive({type:'complete',outcome:'succeeded',text:'sensitive'+'x'.repeat(9000)})
  await f.done
  expect(f.row.result.length).toBe(6000)
  expect(f.row.result).toEndWith('[报告已截断]')
  expect(teamContext([f.row]).text).toContain('[报告已截断]')
  expect(teamContext([f.row]).text).not.toMatch(/secret-path|sensitive/)
  expect(f.counts()).toEqual([1,1])
})
test('stop, deadline, crash recovery and late results',async()=>{
  const f=fixture()
  f.signal.abort()
  await f.done
  await f.receive({type:'complete',outcome:'succeeded',text:'late'})
  expect(f.row.status).toBe('已停止')
  expect(f.row.result).toBeUndefined()
  const slow=fixture(true,5)
  await slow.done
  expect(slow.row.status).toBe('超时')
  const answer={turnId:'a',team:planTeam([task,task],['demo'])}
  markInterrupted({recovery:[]},answer,'stopped')
  expect(answer.team.every(r=>r.status==='已停止')).toBe(true)
})
import {autoPlan} from './team.mjs'
test('automatic delegation enforces configured model, distinct tasks and count',()=>{
  const policy={model:'demo',limit:2}
  const plan=tasks=>autoPlan({tasks,model:'override'},policy,['demo'])
  expect(plan(['inspect'])[0].model).toBe('demo')
  expect(plan(['inspect','review'])).toHaveLength(2)
  for(const invalid of [[],['x',' x'],['x','y','z'],[{}],[' '],null])expect(()=>plan(invalid)).toThrow()
  expect(()=>autoPlan({tasks:['x']},policy,[])).toThrow()
})
