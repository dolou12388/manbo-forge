import {test,expect} from 'bun:test'
import {taskOutcome,operationState} from './task-outcome.mjs'
import {manualTurnReason} from './permission-policy.mjs'
import {taskNoticeText} from './task-notifications.mjs'

const turn=(...tools)=>({runState:'succeeded',turnId:'origin',text:'Done!',tools})
const done={phase:'completed',name:'read_file',callId:1}
test('model success never masks a blocked, denied, failed or uncertain operation',()=>{
  const outcomes=[
    [{phase:'failed'},'toolFailed'],
    [{phase:'completed',status:'未成功'},'toolFailed'],
    [{phase:'not_executed',decision:'denied'},'denied'],
    [{phase:'not_executed',decision:'not_granted',hostIssue:'fullLocalForbidden',status:'未执行 · 完整访问策略禁止'},'skipped'],
    [{phase:'not_executed',status:'未执行 · 已达上限'},'skipped'],
    [{phase:'executing'},'unconfirmed'],
    [{phase:'unknown'},'unconfirmed'],
    [{phase:'cancelled'},'stopped']
  ]
  for(const [tool,code] of outcomes){
    const answer=turn({...tool,output:'PRIVATE_TEXT'})
    expect(taskOutcome(answer)).toBe(code)
    expect(taskNoticeText(code)).toBeTruthy()
    expect(taskNoticeText(code)).not.toContain('PRIVATE_TEXT')
    expect(operationState(answer.tools[0],answer).critical).toBeTruthy()
    expect(answer.runState).toBe('succeeded')
  }
  const forbidden={name:'run_terminal',phase:'not_executed',decision:'not_granted',hostIssue:'fullLocalForbidden',status:'未执行 · 完整访问策略禁止'}
  expect(operationState(forbidden,turn(forbidden)).critical).toBe('未执行')
  expect(taskOutcome(turn())).toBe('succeeded')
  expect(taskOutcome(turn(done,{phase:'failed'}))).toBe('mixed')
  expect(taskOutcome(turn({phase:'unknown'},done))).toBe('unconfirmed')
  expect(taskOutcome({...turn(done),runState:'interrupted'})).toBe('interrupted')
  expect(taskOutcome({...turn(done),scheduleOutcome:'failed'})).toBe('failed')
  expect(taskOutcome({...turn(),team:[{status:'已完成'},{status:'失败'}]})).toBe('mixed')
})
test('only exact host receipt replaces detached status; missing or stale results stay uncertain',()=>{
  const tool={...done,name:'run_terminal',backgroundTaskId:'bg',status:'已移交后台'}
  const a=turn(tool)
  const r={id:'bg',originTurnId:'origin',toolCallId:1,kind:'terminal',phase:'running'}
  expect(taskOutcome(a,[],[r])).toBe('background')
  for(const patch of [{originTurnId:'other'},{kind:'image'},{id:'other'},{toolCallId:3}]){
    expect(taskOutcome(a,[],[{...r,...patch,phase:'completed'}])).toBe('unconfirmed')
  }
  for(const [phase,code] of Object.entries({completed:'succeeded',cancelled:'stopped',unknown:'unconfirmed',failed:'toolFailed'})){
    expect(taskOutcome(a,[],[{...r,phase}])).toBe(code)
  }
  for(const [key,kind] of [['researchTaskId','research'],['backgroundTeamId','team']]){
    const answer={...turn(),[key]:'bg'}
    expect(taskOutcome(answer,[],[{...r,kind}])).toBe('background')
    expect(taskOutcome(answer,[],[{...r,kind,phase:'failed'}])).toBe('toolFailed')
    expect(taskOutcome(answer,[],[])).toBe('unconfirmed')
  }
})
test('committed change state overrides stale SDK file status',()=>{
  const answer=turn({...done,changeId:'a',name:'write_file'})
  for(const [state,expected] of Object.entries({partial:'unconfirmed',rolled_back:'rolledBack',unknown:'unconfirmed',rejected:'denied',conflict:'skipped'})){
    expect(taskOutcome(answer,[{id:'a',state}])).toBe(expected)
  }
})
test('each full-access exception gives a specific reason without exposing input',()=>{
  const reasons={imageTurn:'图片',documentTurn:'文档',referenceTurn:'项目文件',replyTurn:'历史消息',externalInput:'外部内容',graphMode:'协同',recoveryRun:'恢复'}
  for(const [field,reason] of Object.entries(reasons)){
    const value=manualTurnReason({[field]:'PRIVATE'})
    expect(value).toContain(reason)
    expect(value).not.toContain('PRIVATE')
  }
  expect(manualTurnReason({answer:{team:[]}})).toContain('协同')
  expect(manualTurnReason({answer:{autoLimit:2}})).toContain('自动子代理')
  expect(manualTurnReason({imageTurn:true,documentTurn:true})).toContain('图片和文档')
  expect(manualTurnReason({answer:{}})).toBe('')
})

const asked=(text,id='origin')=>({role:'user',turnId:id,text})
const noGit={name:'git_diff',phase:'failed',status:'无 Git 仓库',hostIssue:'gitNoRepository'}
const edit={name:'edit_file',phase:'completed',status:'已完成',changeId:'applied'}
const applied=(path)=>[{id:'applied',state:'applied',files:[{path,state:'applied'}]}]
const ran=(command)=>({name:'run_terminal',phase:'completed',status:'已完成',args:{cwd:'.',command}})
test('the two manual edit/check scenarios are verified without hiding optional no-repo diagnostics',()=>{
  for(const [path,command,prompt] of [
    ['sum.cjs','node.exe check.cjs','sum.cjs 应实现两数相加。请定位并修复错误，只改 sum.cjs，保留现有测试文件。改完运行 node.exe check.cjs，告诉我实际结果。'],
    ['report.md','node.exe check-doc.cjs','只改 report.md 第 7 行。请先按行读取第 6 到 7 行，保留原有编码、换行和其他全部内容。最后运行 node.exe check-doc.cjs。']
  ]){
    const pre={...ran(command),status:'未成功'}
    const m=turn(done,pre,edit,noGit,ran(command))
    expect(taskOutcome(m,applied(path),[],asked(prompt))).toBe('verifiedEdit')
    expect(operationState(noGit,m,applied(path)).critical).toBe('无 Git 仓库')
    expect(taskNoticeText('verifiedEdit')).not.toContain('PRIVATE')
    expect(m.tools[1].status).toBe('未成功')
    expect(m.tools[3].phase).toBe('failed')
    for(const changed of [prompt+' 另请给出 Git 差异。',prompt.replace(command,command+' --full'),prompt.replace('运行','不要运行'),prompt.replaceAll(path,'different.txt')]){
      expect(taskOutcome(m,applied(path),[],asked(changed))).toBe('mixed')
    }
    expect(taskOutcome(m,applied(path),[],asked(prompt,'other'))).toBe('mixed')
    expect(taskOutcome(m,applied(path),[],{...asked(prompt),role:'assistant'})).toBe('mixed')
  }
})
test('optional checks never hide a required read, failed post-edit check, unknown result or missing proof',()=>{
  const ok=ran('node.exe check.cjs'),q=asked('修改 sum.cjs，运行 node.exe check.cjs。'),changes=applied('sum.cjs')
  for(const [rows,expected] of [
    [[noGit],'toolFailed'],[[done,noGit],'mixed'],[[edit,noGit],'mixed'],
    [[ok,edit,noGit],'mixed'],[[edit,ok,edit,noGit],'mixed'],
    [[edit,{...ok,status:'未成功'},noGit],'mixed'],
    [[edit,ok,{...noGit,hostIssue:undefined,output:'无 Git 仓库'}],'mixed'],
    [[edit,ok,noGit,{name:'read_file',phase:'failed',output:'SUM_OK'}],'mixed'],
    [[edit,ok,noGit,{name:'run_terminal',phase:'unknown'}],'unconfirmed'],
    [[edit,ok,noGit,{name:'write_file',phase:'not_executed',decision:'denied'}],'mixed'],
    [[edit,{...ok,args:{...ok.args,cwd:'other'}},noGit],'mixed'],
    [[edit,{...ok,status:'已移交后台',backgroundTaskId:'no-receipt'},noGit],'unconfirmed']
  ])expect(taskOutcome(turn(...rows),changes,[],q)).toBe(expected)
  expect(taskOutcome(turn(edit,ok,noGit),[],[],q)).toBe('mixed')
  expect(taskOutcome(turn(edit,ok,noGit),[{...changes[0],state:'undo_unknown'}],[],q)).toBe('unconfirmed')
  expect(taskOutcome(turn(edit,ok,noGit),changes,[],undefined)).toBe('mixed')
})
test('preparatory reads cannot turn a denied write into a partial completion; independent results are preserved',()=>{
  const denied={name:'write_file',args:{path:'docs/demo.txt'},phase:'not_executed',decision:'denied'}
  const inspect=(name,args)=>({name,args,phase:'completed',status:'已完成'})
  const root=inspect('project_instructions',{source:'task-admission'})
  const same=inspect('read_file',{path:'docs/demo.txt'})
  expect(taskOutcome(turn(root,inspect('list_files',{path:'docs'}),same,denied))).toBe('denied')
  expect(taskOutcome(turn(root,denied,inspect('read_file',{path:'other.txt'})))).toBe('mixed')
  expect(taskOutcome(turn(inspect('run_terminal',{}),denied))).toBe('mixed')
  expect(taskOutcome(turn(denied,{phase:'unknown'}))).toBe('unconfirmed')
})
