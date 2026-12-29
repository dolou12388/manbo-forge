import {test,expect} from 'bun:test'
import {workspaceFact} from './tools.mjs'
import {observeWorkspaceStep,workspacePolicy,type WorkspaceProgress} from './workspace-steps'

function receive(state:WorkspaceProgress,item:Record<string,unknown>&{name:string},paths:string[]=[],receipt='applied'){
  const changes=[{id:'verified',state:receipt,files:paths.map(path=>({path}))}]
  observeWorkspaceStep(state,item.name,workspaceFact(item,changes))
}
const write={name:'edit_file',phase:'completed',changeId:'verified'}
const ok={name:'run_terminal',phase:'completed',status:'已完成'}
test('commands only count after an applied change, a later edit invalidates prior verification',()=>{
  const s:WorkspaceProgress={}
  receive(s,ok)
  receive(s,write,['src/private.ts'])
  expect(workspacePolicy(s)).toContain('No completed terminal command')
  receive(s,{...ok,status:'未成功',output:'ALL TESTS PASS'})
  receive(s,ok)
  expect(workspacePolicy(s)).toContain('since last edit: 2. Failed: 1.')
  expect(workspacePolicy(s)).not.toMatch(/ALL TESTS PASS|private\.ts/)
  receive(s,{name:'edit_file',phase:'completed'}) // no-op
  expect(s.commands).toBe(2)
  receive(s,write,['docs/report.MD'])
  expect(s.commands).toBe(0)
  expect(s.failed).toBe(0)
  expect(s.document&&s.other).toBe(true)
})
test('blocked writes, missing receipts, command handoff and cross-tool data cannot certify work',()=>{
  for(const state of ['rejected','rolled_back','unknown','partial']){
    const s:WorkspaceProgress={}
    receive(s,write,['review.md'],state)
    expect(s).toEqual({blocked:true})
  }
  const s:WorkspaceProgress={}
  receive(s,{...write,changeId:'absent'},['review.md'])
  observeWorkspaceStep(s,'read_file','commandOk')
  observeWorkspaceStep(s,'run_terminal','document')
  expect(s).toEqual({blocked:true})
  receive(s,write,['draft.md'])
  for(const phase of ['failed','unknown','not_executed','cancelled']){
    receive(s,{...ok,phase,output:'退出码 0'})
  }
  const failed={...ok,phase:'failed',status:'未成功'}
  expect(workspaceFact(failed,[],null)).toBe('blocked')
  expect(workspaceFact(failed,[],1)).toBe('commandFailed')
  expect(s.commands).toBe(0)
  expect(workspacePolicy(s)).toContain('Never replay')
  receive(s,{...ok,status:'已移交后台'})
  expect(workspacePolicy(s)).toContain('without polling')
  expect(workspacePolicy({})).not.toContain('handed off')
})
test('mixed patches need both reviews, documents alone do not prompt a build',()=>{
  const s:WorkspaceProgress={}
  receive(s,{...write,name:'apply_patch'},['book.tex','refs.bib'])
  expect(workspacePolicy(s)).toContain('cross-references')
  expect(workspacePolicy(s)).not.toContain('For code')
  receive(s,{...write,name:'apply_patch'},['README.md','main.rs'])
  expect(workspacePolicy(s)).toContain('For code')
  expect(workspacePolicy(s)).toContain('For document')
})
