import {test,expect} from 'bun:test'
import {addLookupSources} from './research-sources.mjs'
import {makeResearchPack,memberResearchMeta,publicProjectInvestigation,researchDelegationBlock,projectLookupBlock} from './research-team.mjs'
import {runAssistant,teamContext} from './team.mjs'
const at='2026-12-24T00:00:00.000Z'
const m=(turnId='turn-A')=>({role:'assistant',turnId,tools:[]})
const attach=(a,session,plan,data)=>Object.assign(a,addLookupSources(a,session,plan,{checkedAt:at,...data}))
const exact=(a=m())=>attach(a,'s',{exact:true,q:'owner/orca'},{results:[{title:'owner/orca',stars:0,excerpt:'safe'}],readme:'README: project self-report'})
test('narrow project research intent, block before evidence and user choice without touching ordinary collaboration',()=>{
  for(const p of ['调研一下 orca 这个开源项目','分析 https://github.com/acme/test','research owner/project','调研orca项目'])expect(publicProjectInvestigation(p)).toBe(true)
  for(const p of ['写一个页面','调研本地代码','调研市场行情','P58_PEER_CONTRACT_CHECK','Fix owner/project.ts build'])expect(publicProjectInvestigation(p)).toBe(false)
  const j={answer:m(),id:'s',researchRequested:true,researchPrompt:'调研 orca 这个开源项目',secrets:[]}
  expect(researchDelegationBlock(j)).toContain('未取得')
  const plain={...j,researchRequested:false}
  expect(researchDelegationBlock(plain)).toBe('')
  const a=attach(j.answer,'s',{}, {results:[{title:'owner/orca'},{title:'other/orca'}]})
  expect(researchDelegationBlock({...j,answer:a,researchNeedsChoice:true})).toContain('尚未由用户确认')
  expect(researchDelegationBlock({...j,answer:exact(),researchBlocked:true})).toContain('被拒绝')
  expect(researchDelegationBlock({...j,answer:exact(),researchNeedsChoice:true})).toContain('尚未由用户确认')
  expect(researchDelegationBlock({...j,answer:exact(),researchNeedsChoice:true,researchPrompt:'调研 owner/orca'})).toBe('')
  expect(researchDelegationBlock({...j,answer:exact()})).toBe('')
})
test('project lookup preflight cannot choose a guessed repo, switch after ambiguity, or block ordinary web research',()=>{
  const j={answer:m(),id:'s',researchRequested:true,researchPrompt:'调研一下 orca 这个开源项目',secrets:[]}
  const names={q:'orca'},guessed={exact:true,q:'owner/orca'},web={web:true,q:'owner/orca'}
  expect(projectLookupBlock(j,guessed)).toContain('先按公开项目名称')
  expect(projectLookupBlock(j,web)).toContain('先使用 github_lookup')
  expect(projectLookupBlock(j,names)).toBe('')
  const ambiguous={...j,researchNeedsChoice:true}
  for(const plan of [guessed,web,names])expect(projectLookupBlock(ambiguous,plan)).toContain('须先让用户选择')
  const unique={...j,researchResolvedByCandidate:'owner/orca'}
  expect(projectLookupBlock(unique,guessed)).toBe('')
  expect(projectLookupBlock(unique,{exact:true,q:'other/orca'})).toContain('未明确指定')
  const named={...j,researchPrompt:'比较 owner/orca 和 other/orca 两个开源项目'}
  expect(projectLookupBlock(named,guessed)).toBe('')
  expect(projectLookupBlock(named,{exact:true,q:'other/orca'})).toBe('')
  expect(projectLookupBlock({...j,answer:exact()},web)).toBe('')
  expect(projectLookupBlock({...j,researchBlocked:true},names)).toContain('不重复或换源检索')
  expect(projectLookupBlock({...j,researchRequested:false},web)).toBe('')
})
test('read-only pack copies only checked current source records; deep frozen, ≤12, no old or sensitive content',()=>{
  const answer=exact(),source=answer.sources[0]
  answer.native={raw:'SNAPSHOT'}
  answer.tools=[{output:'PRIVATE_TOOL_OUTPUT'}]
  answer.sources.push({...source,id:'S3',turnId:'previous'})
  answer.sources.push({...source,id:'S4',sessionId:'cross-account'})
  const pack=makeResearchPack(answer,'s',[],true)
  expect(pack.ids).toEqual(['S1','S2']);expect(pack.materials[0].repo.stars).toBe(0)
  expect(pack.status).toBe('available');expect(pack.turnId).toBe('turn-A')
  expect(JSON.stringify(pack)).not.toMatch(/SNAPSHOT|PRIVATE_TOOL_OUTPUT|cross-account|previous|readmeExcerpt/)
  expect(Object.isFrozen(pack)&&Object.isFrozen(pack.materials)&&Object.isFrozen(pack.materials[0].repo)).toBe(true)
  expect(()=>{pack.materials[0].repo.stars=100000}).toThrow()
  answer.sources[0].repo.stars=9
  expect(pack.materials[0].repo.stars).toBe(0)
  expect(makeResearchPack(answer,'other',[],true).ids).toEqual([])
  expect(memberResearchMeta(makeResearchPack(m(),'s',[],true))).toEqual({status:'unavailable',ids:[]})
  expect(memberResearchMeta(makeResearchPack(m(),'s'))).toBeUndefined()
})
test('bounded pack keeps exact delivered ids and preserves first batch snapshot',()=>{
  const msg=m()
  for(let n=0;n<3;n++)attach(msg,'s',{web:true},{results:Array.from({length:6},(_,i)=>({title:'x'.repeat(178),url:'https://example.org/'+(n*6+i)+'/'+['a','b','c','d','e','f','g','h','i','j'].map(s=>s.repeat(50)).join('/'),excerpt:'a'.repeat(320)}))})
  const p=makeResearchPack(msg,'s',[],true)
  expect(p.ids.length).toBeLessThanOrEqual(12);expect(p.limited).toBe(true)
  expect(JSON.stringify(p).length).toBeLessThan(12500)
  expect(p.ids).toEqual(p.materials.map(r=>r.id))
})
test('member metadata is an immutable dispatch projection, reports remain untrusted, no new child tools',async()=>{
  const row={model:'demo',name:'test',task:'read',reads:[]}
  const pack=makeResearchPack(exact(),'s',[],true)
  let receive,request,sent=[]
  const ac=new AbortController()
  const done=runAssistant({row,input:{runId:'child',workspace:true,text:'test',researchPack:pack},signal:ac.signal,
    launch:cb=>{receive=cb;return {location:'test'}},retire(){},send:(_,msg)=>{sent.push(msg);request??=msg},
    read:async()=>{throw Error('No read')},redact:s=>s,update(){}})
  expect(request.researchPack).toBe(pack)
  expect(row.researchEvidence).toEqual({status:'available',ids:['S1','S2']})
  await receive({runId:'stale',type:'complete',outcome:'succeeded',text:'late'})
  expect(row.status).toBe('分析中')
  await receive({runId:'child',type:'tool',id:1,name:'github_lookup',args:{query:'nope'}})
  await done
  expect(row.status).toBe('已拦截');expect(sent).toHaveLength(1)
  const report={...row,status:'已完成',result:'自称 20 万星 [S99]'}
  const ctx=teamContext([report]).text
  expect(ctx).toContain('不能新增来源');expect(ctx).toContain('"ids":["S1","S2"]')
  expect(ctx).toContain('自称 20 万星 [S99]')
})
