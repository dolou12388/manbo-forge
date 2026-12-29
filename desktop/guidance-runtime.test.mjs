import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {skillPrefs,setSkillEnabled,setSkillSelected,consumeSkillSelection,staleSelection,guidanceView,discoverGuidance,GuidanceTurn,guidanceLimits as L} from './guidance-runtime.mjs'

const roots=[]
const TEMP=fs.realpathSync.native(os.tmpdir())
function fixture(){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(TEMP,'manbo-guidance-')))
  roots.push(base)
  const global=path.join(base,'global'),project=path.join(base,'project-a'),other=path.join(base,'project-b')
  for(const dir of [global,project,other])fs.mkdirSync(dir)
  return {base,global,project,other}
}
afterEach(()=>{
  for(const root of roots.splice(0)){
    if(path.dirname(root).toLowerCase()!==TEMP.toLowerCase()||!path.basename(root).startsWith('manbo-guidance-'))throw Error('fixture cleanup outside target')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
function put(root,relative,text){
  const target=path.join(root,...relative.split('/'))
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text)
}
function skill(root,source,name,body,description='Description '+name){
  const prefix=source==='project'?'.agents/skills/':''
  const rel=prefix+name+'/SKILL.md'
  put(root,rel,'---\nname: '+name+'\ndescription: \''+description.replaceAll("'","''")+'\'\n---\n'+body)
  return prefix+name
}
const session=(root,id='synthetic-session')=>({id,root,messages:[]})
const view=(s,frame,secrets=[])=>guidanceView(s,frame,secrets)
function demo(){
  const f=fixture()
  skill(f.global,'global','shared','GLOBAL-SHADOWED-BODY')
  skill(f.global,'global','docs','DOCS-BODY')
  skill(f.global,'global','lint','LINT-BODY')
  skill(f.project,'project','shared','PROJECT-SHARED-BODY')
  skill(f.project,'project','test','TEST-BODY')
  skill(f.other,'project','other-skill','OTHER-PROJECT-BODY')
  return {...f,frame:discoverGuidance(f.global,f.project)}
}
function turn(s,frame,secrets=[]){return new GuidanceTurn({session:s,catalog:frame.catalog,secrets})}
const textOfContexts=r=>r.contexts.map(x=>x.text).join('\n')
const getItem=(v,id)=>v.items.find(x=>x.id===id)

test('skill preferences are per session/root; shadowed/disabled and fourth manual selection rejected; consume clears',()=>{
  const f=demo(),a=session(f.project),b=session(f.project,a.id)
  expect(skillPrefs(a)).toEqual({root:f.project,disabled:[],selected:[]})
  setSkillEnabled(a,f.frame.catalog,{id:'global:docs',enabled:false})
  expect(()=>setSkillSelected(a,f.frame.catalog,{id:'global:docs',selected:true})).toThrow(/启用/)
  expect(()=>setSkillSelected(a,f.frame.catalog,{id:'global:shared',selected:true})).toThrow(/启用/)
  expect(()=>setSkillEnabled(a,f.frame.catalog,{id:'global:shared',enabled:true})).toThrow(/覆盖/)
  expect(()=>setSkillEnabled(a,f.frame.catalog,{id:'missing',enabled:true})).toThrow()
  setSkillSelected(a,f.frame.catalog,{id:'project:shared',selected:true})
  setSkillSelected(a,f.frame.catalog,{id:'project:test',selected:true})
  setSkillSelected(a,f.frame.catalog,{id:'global:lint',selected:true})
  setSkillEnabled(a,f.frame.catalog,{id:'global:docs',enabled:true})
  expect(()=>setSkillSelected(a,f.frame.catalog,{id:'global:docs',selected:true})).toThrow(/最多手动选择/)
  // A separate account/session object with an identical synthetic ID and root
  // does not inherit these preferences. Actual account switching is covered by integration.
  expect(skillPrefs(b).selected).toEqual([])
  setSkillEnabled(a,f.frame.catalog,{id:'global:lint',enabled:false})
  expect(skillPrefs(a).selected).toEqual(['project:shared','project:test'])
  expect(getItem(view(a,f.frame),'global:lint').enabled).toBe(false)
  expect(getItem(view(a,f.frame),'global:shared').available).toBe(false)
  consumeSkillSelection(a)
  expect(skillPrefs(a).selected).toEqual([])
  expect(skillPrefs(a).disabled).toEqual(['global:lint'])
  a.root=f.other
  expect(skillPrefs(a)).toEqual({root:f.other,disabled:[],selected:[]})
  const otherFrame=discoverGuidance(f.global,f.other)
  expect(getItem(view(a,otherFrame),'project:shared')).toBeUndefined()
  expect(getItem(view(a,otherFrame),'global:shared').enabled).toBe(true)
})

test('unavailable selected skill stays stale until cleared; preparation never silently loads a replacement',()=>{
  const f=demo(),s=session(f.project)
  setSkillSelected(s,f.frame.catalog,{id:'project:test',selected:true})
  fs.unlinkSync(path.join(f.project,'.agents','skills','test','SKILL.md'))
  const updated=discoverGuidance(f.global,f.project)
  expect(staleSelection(s,updated.catalog)).toEqual(['project:test'])
  expect(view(s,updated).issues.some(i=>i.message.includes('不在可用目录'))).toBe(true)
  expect(()=>turn(s,updated).prepare()).toThrow(/不可用|覆盖/)
  setSkillSelected(s,updated.catalog,{id:'project:test',selected:false})
  expect(staleSelection(s,updated.catalog)).toEqual([])
})

test('discovery/UI catalog include sanitized metadata only; manual preparation loads selected + root, no sibling',()=>{
  const f=demo(),s=session(f.project)
  put(f.project,'AGENTS.md','ROOT-INSTRUCTION-BODY')
  put(f.project,'src/AGENTS.md','NESTED-INSTRUCTION-BODY')
  put(f.other,'AGENTS.md','OTHER-ROOT-BODY')
  const frame=discoverGuidance(f.global,f.project)
  expect(JSON.stringify(frame.catalog)).not.toContain('DOCS-BODY')
  expect(JSON.stringify(frame.catalog)).not.toContain('PROJECT-SHARED-BODY')
  expect(JSON.stringify(frame.rootReview)).not.toContain('ROOT-INSTRUCTION-BODY')
  const publicView=view(s,frame)
  expect(JSON.stringify(publicView)).not.toContain('ROOT-INSTRUCTION-BODY')
  expect(JSON.stringify(publicView)).not.toContain('TEST-BODY')
  expect(publicView.projectInstructions.map(x=>x.relative)).toEqual(['AGENTS.md'])
  expect(publicView.items.some(x=>x.id==='project:test')).toBe(true)
  expect(publicView.items.some(x=>x.id==='project:other-skill')).toBe(false)
  setSkillSelected(s,frame.catalog,{id:'global:docs',selected:true})
  const t=turn(s,frame),prepared=t.prepare(),loaded=textOfContexts(prepared)
  expect(loaded).toContain('ROOT-INSTRUCTION-BODY')
  expect(loaded).toContain('DOCS-BODY')
  expect(loaded).not.toContain('NESTED-INSTRUCTION-BODY')
  expect(loaded).not.toContain('PROJECT-SHARED-BODY')
  expect(loaded).not.toContain('OTHER-ROOT-BODY')
  expect(prepared.manual).toEqual([{id:'global:docs',name:'docs',source:'global',method:'manual'}])
  expect(t.provenance().instructionUses.map(x=>x.relative)).toEqual(['AGENTS.md'])
  expect(t.provenance().localGuidance).toBe(true)
  expect(t.loadedNow).toBe(true)
  s.messages.push({role:'assistant',...t.provenance()})
  const v=view(s,frame)
  expect(getItem(v,'global:docs').loaded).toBe(true)
  expect(getItem(v,'global:docs').loadedMethod).toBe('manual')
  expect(getItem(v,'project:test').loaded).toBe(false)
  expect(v.projectInstructions[0].loaded).toBe(true)
})

test('automatic list returns metadata only; current-task load required for resources, deny traversal/protected and wrong-project IDs',()=>{
  const f=demo(),s=session(f.project)
  const folder='.agents/skills/test'
  put(f.project,folder+'/refs/help.md','RESOURCE-BODY')
  put(f.project,folder+'/.env','DO-NOT-READ-SECRET')
  put(f.project,'.agents/skills/shared/other.md','SIBLING-RESOURCE')
  put(f.other,'.agents/skills/other-skill/refs/help.md','FOREIGN-RESOURCE')
  const frame=discoverGuidance(f.global,f.project),t=turn(s,frame)
  const list=t.tool('list_skills',{query:'test'})
  expect(list.status).toBe('已完成')
  expect(list.text).toContain('project:test')
  expect(list.text).not.toContain('TEST-BODY')
  expect(list.text).not.toContain('OTHER-PROJECT-BODY')
  expect(t.provenance().skillUses).toEqual([])
  expect(()=>t.resource('project:test','refs/help.md')).toThrow(/当前任务加载/)
  expect(()=>t.load('project:other-skill')).toThrow(/不属于/)
  expect(()=>t.load('global:shared')).toThrow(/覆盖/)
  const result=t.tool('load_skill',{id:'project:test'})
  expect(result.status).toBe('已加载')
  expect(result.info.method).toBe('model')
  expect(result.text).toContain('TEST-BODY')
  expect(t.tool('load_skill',{id:'project:test'}).status).toContain('本轮已有')
  expect(t.resource('project:test','refs/help.md')).toContain('RESOURCE-BODY')
  expect(t.resource('project:test','refs/help.md')).toContain('本轮读取')
  expect(()=>t.resource('project:test','.env')).toThrow(/无法安全访问/)
  expect(()=>t.resource('project:test','../shared/other.md')).toThrow(/无法安全访问/)
  expect(()=>t.resource('project:test',path.join(f.other,'.agents','skills','other-skill','refs','help.md'))).toThrow()
  expect(()=>t.resource('project:test','SKILL.md')).toThrow()
  const next=turn(s,frame)
  expect(()=>next.resource('project:test','refs/help.md')).toThrow(/当前任务加载/)
})

test('per-turn skill load, resource, and total text caps are enforced; duplicates do not consume count',()=>{
  const f=fixture(),s=session(f.project)
  for(let i=0;i<6;i++)skill(f.global,'global','skill-'+i,'BODY-'+i)
  for(let i=0;i<L.resources+1;i++)put(f.global,'skill-0/refs/file-'+i+'.md','RESOURCE-'+i)
  const frame=discoverGuidance(f.global,f.project),t=turn(s,frame)
  for(let i=0;i<L.loads;i++)t.load('global:skill-'+i)
  expect(t.loaded.size).toBe(L.loads)
  expect(t.load('global:skill-0').prior).toBe(true)
  expect(()=>t.load('global:skill-'+L.loads)).toThrow(/加载数量/)
  for(let i=0;i<L.resources;i++)expect(t.resource('global:skill-0','refs/file-'+i+'.md')).toContain('RESOURCE-'+i)
  expect(t.resource('global:skill-0','refs/file-0.md')).toContain('本轮读取')
  expect(t.resourceReads.size).toBe(L.resources)
  expect(()=>t.resource('global:skill-0','refs/file-'+L.resources+'.md')).toThrow(/资源读取数量/)
  skill(f.global,'global','large-a','A'.repeat(40*1024))
  skill(f.global,'global','large-b','B'.repeat(40*1024))
  const large=turn(s,discoverGuidance(f.global,f.project))
  large.load('global:large-a')
  expect(()=>large.load('global:large-b')).toThrow(/上下文已达安全上限/)
  expect(large.loaded.size).toBe(1)
  expect(large.usedBytes).toBeLessThanOrEqual(L.bytes)
})

test('catalog listing limit omits excess metadata with refinement hint but never loads body',()=>{
  const f=fixture(),s=session(f.project)
  for(let i=0;i<L.catalogItems+3;i++)skill(f.global,'global','catalog-'+i,'PRIVATE-BODY-'+i)
  const t=turn(s,discoverGuidance(f.global,f.project)),list=t.list()
  const parsed=JSON.parse(list.slice(list.lastIndexOf('\n')+1))
  expect(parsed.total).toBe(L.catalogItems+3+6) // local fixtures plus the six bundled entries
  expect(parsed.items.filter(x=>x.source==='system')).toHaveLength(6)
  expect(parsed.items.length).toBeLessThanOrEqual(L.catalogItems)
  expect(parsed.omitted).toBeGreaterThan(0)
  expect(parsed.refine).toContain('query')
  expect(list).not.toContain('PRIVATE-BODY-')
  expect(t.provenance().skillUses).toEqual([])
})

test('root/nested instruction preflight blocks mutation on first new/changed/removed guidance and only allows retry after review',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','ROOT-OLD')
  put(f.project,'src/AGENTS.md','NESTED-OLD')
  put(f.project,'src/code.txt','code')
  put(f.project,'root.txt','root target')
  put(f.project,'sibling/AGENTS.md','SIBLING-NOT-APPLICABLE')
  const t=turn(s,discoverGuidance(f.global,f.project))
  expect(textOfContexts(t.prepare())).toContain('ROOT-OLD')
  expect(t.beforeWorkspace('write_file',{path:'root.txt'},true)).toEqual({text:'',blocked:false})
  const first=t.beforeWorkspace('edit_file',{path:'src/code.txt'},true)
  expect(first.blocked).toBe(true)
  expect(first.text).toContain('NESTED-OLD')
  expect(first.text).not.toContain('SIBLING-NOT-APPLICABLE')
  expect(t.beforeWorkspace('edit_file',{path:'src/code.txt'},true)).toEqual({text:'',blocked:false})
  put(f.project,'AGENTS.md','ROOT-NEW-CHANGED')
  const updatedRoot=t.beforeWorkspace('write_file',{path:'root.txt'},true)
  expect(updatedRoot.blocked).toBe(true)
  expect(updatedRoot.text).toContain('ROOT-NEW-CHANGED')
  expect(t.beforeWorkspace('write_file',{path:'root.txt'},true).blocked).toBe(false)
  put(f.project,'src/AGENTS.md','NESTED-NEW-CHANGED')
  const updatedNested=t.beforeWorkspace('edit_file',{path:'src/code.txt'},true)
  expect(updatedNested.blocked).toBe(true)
  expect(updatedNested.text).toContain('NESTED-NEW-CHANGED')
  expect(t.beforeWorkspace('edit_file',{path:'src/code.txt'},true).blocked).toBe(false)
  fs.unlinkSync(path.join(f.project,'src','AGENTS.md'))
  const deleted=t.beforeWorkspace('edit_file',{path:'src/code.txt'},true)
  expect(deleted.blocked).toBe(true)
  expect(deleted.text).toContain('此前的说明已消失')
  expect(deleted.text).toContain('"src"')
  expect(t.beforeWorkspace('edit_file',{path:'src/code.txt'},true).blocked).toBe(false)
  fs.unlinkSync(path.join(f.project,'AGENTS.md'))
  const removedRoot=t.beforeWorkspace('write_file',{path:'root.txt'},true)
  expect(removedRoot.blocked).toBe(true)
  expect(removedRoot.text).toContain('此前的说明已消失')
  expect(t.beforeWorkspace('write_file',{path:'root.txt'},true).blocked).toBe(false)
})

test('read-only path receives new instruction context without blocking; subsequent mutation reviewed, sibling and protected/external targets denied',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','ROOT')
  put(f.project,'src/AGENTS.md','READ-APPLICABLE')
  put(f.project,'src/file.txt','content')
  put(f.project,'sibling/AGENTS.md','SIBLING-NOT-APPLICABLE')
  put(f.other,'foreign.txt','outside')
  const t=turn(s,discoverGuidance(f.global,f.project))
  t.prepare()
  const read=t.beforeWorkspace('read_file',{path:'src/file.txt'},false)
  expect(read.blocked).toBe(false)
  expect(read.text).toContain('READ-APPLICABLE')
  expect(read.text).not.toContain('SIBLING-NOT-APPLICABLE')
  expect(t.beforeWorkspace('edit_file',{path:'src/file.txt'},true)).toEqual({text:'',blocked:false})
  expect(()=>t.beforeWorkspace('read_file',{path:'../project-b/foreign.txt'},false)).toThrow()
  expect(()=>t.beforeWorkspace('run_terminal',{cwd:path.join(f.other,'foreign.txt')},true)).toThrow()
  expect(()=>t.beforeWorkspace('read_file',{path:'.env'},false)).toThrow()
  expect(()=>t.beforeWorkspace('apply_patch',{edits:[{path:'src/file.txt'},{path:'../project-b/foreign.txt'}]},true)).toThrow()
})

test('old native history local-guidance marker remains conservative even when nothing loaded this turn',()=>{
  const f=fixture(),s=session('')
  s.messages=[{role:'assistant',localGuidance:true,text:'prior guidance'}]
  const t=turn(s,discoverGuidance(f.global,''))
  expect(t.prepare().contexts).toEqual([])
  expect(t.loadedNow).toBe(false)
  expect(t.provenance()).toEqual({skillUses:[],instructionUses:[],instructionIssues:[],localGuidance:true})
  const fresh=turn(session(''),discoverGuidance(f.global,''))
  expect(fresh.prepare().contexts).toEqual([])
  expect(fresh.provenance().localGuidance).toBe(false)
})

test('credentials redact from catalog metadata, loaded skill/resource/instruction text and public state; known local absolute paths suppressed in metadata',()=>{
  const f=fixture(),s=session(f.project),secret='SYNTHETIC_SECRET_DO_NOT_LEAK_1234'
  skill(f.project,'project','secure','BODY '+secret,'Guide '+secret+' path '+f.project+' and D:\\Private\\outside')
  put(f.project,'.agents/skills/secure/refs/text.md','RESOURCE '+secret)
  put(f.project,'AGENTS.md','ROOT '+secret)
  const frame=discoverGuidance(f.global,f.project)
  const v=JSON.stringify(view(s,frame,[secret]))
  expect(v).not.toContain(secret)
  expect(v).not.toContain(f.project)
  expect(v).toContain('[redacted]')
  expect(v).toContain('[本机路径]')
  setSkillSelected(s,frame.catalog,{id:'project:secure',selected:true})
  const t=turn(s,frame,[secret]),prepared=textOfContexts(t.prepare())
  expect(prepared).not.toContain(secret)
  expect(prepared).toContain('[redacted]')
  const list=t.list()
  expect(list).not.toContain(secret)
  expect(list).not.toContain(f.project)
  expect(list).not.toContain('D:\\\\Private\\\\outside')
  expect(list).toContain('[本机路径]')
  const read=t.resource('project:secure','refs/text.md')
  expect(read).not.toContain(secret)
  expect(read).toContain('[redacted]')
})

test('obvious private-key and live-token shaped synthetic references are refused before tool/model admission',()=>{
  const f=fixture(),s=session(f.project)
  // Deliberately fake markers, not real credentials.
  skill(f.project,'project','private-demo','-----BEGIN PRIVATE KEY-----\nSYNTHETIC-NOT-A-KEY\n-----END PRIVATE KEY-----')
  skill(f.global,'global','public-demo','Ordinary guidance')
  put(f.global,'public-demo/refs/example.md','sk-'+'A'.repeat(40))
  const t=turn(s,discoverGuidance(f.global,f.project))
  expect(()=>t.load('project:private-demo')).toThrow(/疑似包含私钥或凭证材料/)
  expect(t.provenance().skillUses).toEqual([])
  t.load('global:public-demo')
  expect(()=>t.resource('global:public-demo','refs/example.md')).toThrow(/疑似包含私钥或凭证材料/)
  expect(t.resourceReads.size).toBe(0)
  put(f.project,'AGENTS.md','-----BEGIN RSA PRIVATE KEY-----\nSYNTHETIC')
  expect(()=>turn(s,discoverGuidance(f.global,f.project)).prepare()).toThrow(/疑似包含私钥或凭证材料/)
})
test('cached incomplete root review never releases terminal or mutation and avoids repeatedly loading same issue',async()=>{
  const f=fixture(),s=session(f.project)
  const bad=path.join(f.project,'AGENTS.md')
  put(f.project,'AGENTS.md','a'.repeat(512*1024+1))
  const t=turn(s,discoverGuidance(f.global,f.project))
  const initial=textOfContexts(t.prepare())
  expect(initial).toContain('524289');expect(initial).toContain('524288')
  const used=t.usedBytes
  let approved=0
  const runWrite=async()=>{
    const args={path:'target.txt',content:'fixture-only'}
    const r=t.beforeWorkspace('write_file',args,true)
    if(r.blocked)return r
    const {execute}=await import('./tools.mjs')
    await execute(f.project,'write_file',args,async()=>{approved++;return true},new AbortController().signal,{checkpoint:()=>true})
    return r
  }
  const r1=await runWrite(),r2=await runWrite()
  expect(r1.incomplete).toBe(true);expect(r2.blocked).toBe(true);expect(r2.issueSummary).toContain('524289')
  expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true).blocked).toBe(true)
  expect(t.usedBytes).toBe(used);expect(approved).toBe(0);expect(fs.existsSync(path.join(f.project,'target.txt'))).toBe(false)
  // Once valid content is available, it must be delivered before consent.
  const rootBody='工作区规则。'.repeat(1800)+'完整末尾'
  fs.writeFileSync(bad,rootBody,'utf8')
  const restored=await runWrite()
  expect(restored.blocked).toBe(true);expect(restored.incomplete).toBeUndefined();expect(restored.text).toContain('完整末尾')
  expect(approved).toBe(0)
  expect((await runWrite()).blocked).toBe(false)
  expect(approved).toBe(1);expect(fs.readFileSync(path.join(f.project,'target.txt'),'utf8')).toBe('fixture-only')
})

test('non-truncated unreadable root or nested instruction remains incomplete until safely readable or removed',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md',Buffer.from([0xff,0x00]))
  const t=turn(s,discoverGuidance(f.global,f.project))
  t.prepare()
  for(let i=0;i<3;i++)expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true)).toMatchObject({blocked:true,incomplete:true})
  put(f.project,'AGENTS.md','ROOT')
  expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true)).toMatchObject({blocked:true})
  expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true)).toEqual({text:'',blocked:false})
  put(f.project,'nested/AGENTS.md',Buffer.from([0x41,0x00]))
  const target={path:'nested/file.txt'}
  expect(t.beforeWorkspace('write_file',target,true)).toMatchObject({blocked:true,incomplete:true})
  expect(t.beforeWorkspace('write_file',target,true)).toMatchObject({blocked:true,incomplete:true})
  fs.unlinkSync(path.join(f.project,'nested/AGENTS.md'))
  expect(t.beforeWorkspace('write_file',target,true)).toMatchObject({blocked:true})
  expect(t.beforeWorkspace('write_file',target,true)).toEqual({text:'',blocked:false})
})

test('multiple valid instruction files over total or encoded budget cannot release targeted tools via cached partial review',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','a'.repeat(30*1024))
  put(f.project,'nested/AGENTS.md','b'.repeat(40*1024))
  const t=turn(s,discoverGuidance(f.global,f.project));t.prepare()
  const target={path:'nested/create.txt'}
  const a=t.beforeWorkspace('write_file',target,true)
  expect(a).toMatchObject({blocked:true,incomplete:true})
  expect(a.issueSummary).toContain('65536');expect(a.issueSummary).toContain('40960')
  expect(a.text).not.toContain('a'.repeat(100));const used=t.usedBytes
  expect(t.beforeWorkspace('write_file',target,true)).toMatchObject({blocked:true,incomplete:true})
  expect(t.usedBytes).toBe(used)
  put(f.project,'nested/AGENTS.md','\\'.repeat(20*1024))
  const b=t.beforeWorkspace('write_file',target,true)
  expect(b.blocked).toBe(true);expect(b.incomplete).toBe(true);expect(b.issueSummary).toContain('不能在本轮剩余指导或模型上下文预算内完整分页装入')
  expect(t.beforeWorkspace('write_file',target,true)).toMatchObject({blocked:true,incomplete:true})
})

const guidanceJSON=text=>JSON.parse(text.split('\n')[1])
function pageNext(t,cursor){return guidanceJSON(t.tool('project_instructions',cursor).text)}
test('large root body loads in order, no write approval until every UTF-8 page is admitted',async()=>{
  const f=fixture(),s=session(f.project)
  const rootBody='a'.repeat(12*1024-1)+'边界🌏'+('规则内容。'.repeat(2200))+'实际文件尾'
  expect(Buffer.byteLength(rootBody)).toBeGreaterThan(32*1024)
  expect(Buffer.byteLength(rootBody)).toBeLessThan(48*1024)
  put(f.project,'AGENTS.md',rootBody)
  const t=turn(s,discoverGuidance(f.global,f.project))
  const initial=guidanceJSON(textOfContexts(t.prepare())),pending=initial.pages[0]
  expect(initial.entries).toEqual([]);expect(pending.relative).toBe('AGENTS.md');expect(pending.readPages).toBe(0)
  expect(t.provenance().instructionUses).toEqual([])
  const args={path:'output.txt',content:'fixture-output'}
  let approvals=0
  const maybeWrite=async()=>{
    const r=t.beforeWorkspace('write_file',args,true)
    if(!r.blocked){
      const {execute}=await import('./tools.mjs')
      await execute(f.project,'write_file',args,async()=>{approvals++;return true},new AbortController().signal,{checkpoint:()=>true})
    }
    return r
  }
  const firstCursor=pending.next
  const before=await maybeWrite();expect(before).toMatchObject({blocked:true,hasPages:true})
  const spent=t.usedBytes
  expect((await maybeWrite()).blocked).toBe(true);expect(t.usedBytes).toBe(spent)
  expect(()=>pageNext(t,{path:'.',cursor:'00000000-0000-4000-8000-000000000001'})).toThrow(/游标/)
  expect(()=>pageNext(t,{path:'not-the-scope',cursor:firstCursor.cursor})).toThrow(/游标/)
  expect(()=>t.tool('project_instructions',{...firstCursor,page:2})).toThrow(/仅接受/)
  const other=turn(s,discoverGuidance(f.global,f.project));other.prepare()
  expect(()=>pageNext(other,firstCursor)).toThrow(/游标/)
  let next=firstCursor,i=0,parts=[]
  while(next){
    const consumed=next,r=pageNext(t,next);i++;parts.push(r.text)
    expect(r.page).toBe(i);expect(r.pageCount).toBe(pending.pageCount)
    expect(Buffer.byteLength(JSON.stringify(r.text))-2).toBeLessThanOrEqual(12*1024)
    expect(()=>pageNext(t,consumed)).toThrow(/游标/)
    if(r.complete){expect(r.next).toBeNull();expect(t.provenance().instructionUses).toHaveLength(1)}
    else {
      expect(r.next.cursor).not.toBe(consumed.cursor);expect((await maybeWrite()).blocked).toBe(true)
      expect(t.provenance().instructionUses).toEqual([])
      expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true).blocked).toBe(true)
    }
    next=r.next
  }
  expect(parts.join('')).toBe(rootBody);expect(approvals).toBe(0);expect(fs.existsSync(path.join(f.project,'output.txt'))).toBe(false)
  expect((await maybeWrite()).blocked).toBe(false);expect(approvals).toBe(1)
  expect(fs.readFileSync(path.join(f.project,'output.txt'),'utf8')).toBe('fixture-output')
  expect(t.usedBytes).toBeLessThanOrEqual(L.bytes)
})

test('targeted layered guidance and paging proof invalidate after mutation, mtime change or compaction',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','ROOT-ONCE')
  const body='分层指令'.repeat(3000)+'NESTED-TAIL'
  put(f.project,'src/AGENTS.md',body);put(f.project,'sibling/AGENTS.md','SIBLING-SENTINEL')
  const t=turn(s,discoverGuidance(f.global,f.project))
  const start=textOfContexts(t.prepare());expect(start).toContain('ROOT-ONCE');expect(start).not.toContain('NESTED-TAIL')
  const target={path:'src/file.txt'},blocked=t.beforeWorkspace('write_file',target,true)
  expect(blocked.blocked).toBe(true);expect(blocked.text).not.toContain('ROOT-ONCE');expect(blocked.text).not.toContain('SIBLING-SENTINEL')
  const p=guidanceJSON(blocked.text).pages[0]
  expect(p.scope).toBe('src');expect(p.next.path).toBe('src')
  const result=pageNext(t,p.next)
  const file=path.join(f.project,'src/AGENTS.md')
  const originalStat=fs.statSync(file)
  fs.utimesSync(file,originalStat.atime,new Date(originalStat.mtimeMs+5000))
  expect(()=>pageNext(t,result.next)).toThrow(/身份|变化/)
  expect(t.beforeWorkspace('write_file',target,true).blocked).toBe(true)
  const after=guidanceJSON(t.tool('project_instructions',{path:'src'}).text).pages[0]
  expect(after.readPages).toBe(0);expect(after.next.cursor).not.toBe(p.next.cursor)
  const spend=t.usedBytes
  t.invalidateForCompaction()
  expect(t.usedBytes).toBe(spend);expect(t.provenance().instructionUses).toEqual([])
  expect(()=>pageNext(t,after.next)).toThrow(/游标/)
  expect(t.beforeWorkspace('write_file',target,true).blocked).toBe(true)
  // Completed bodies also lose authority after an identity change, even
  // when digest and byte size happen to remain identical.
  const fresh=turn(s,discoverGuidance(f.global,f.project));fresh.prepare()
  let next=guidanceJSON(fresh.beforeWorkspace('write_file',target,true).text).pages[0].next
  while(next)next=pageNext(fresh,next).next
  expect(fresh.beforeWorkspace('write_file',target,true).blocked).toBe(false)
  fs.renameSync(file,path.join(f.project,'src/old.txt'))
  fs.writeFileSync(file,body)
  expect(fresh.beforeWorkspace('write_file',target,true).blocked).toBe(true)
})

test('guidance refuses oversized or context-budget-impossible page sequences and credential fragments before releasing any page',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','a'.repeat(80*1024))
  const t=turn(s,discoverGuidance(f.global,f.project)),result=guidanceJSON(textOfContexts(t.prepare()))
  expect(result.pages).toBeUndefined();expect(result.entries).toEqual([])
  expect(result.issues[0].message).toContain('完整分页')
  expect(t.beforeWorkspace('run_terminal',{cwd:'.'},true)).toMatchObject({blocked:true,incomplete:true})
  put(f.project,'AGENTS.md','a'.repeat(46*1024))
  const small=turn(s,discoverGuidance(f.global,f.project));small.configurePageBudget(16*1024,2000)
  const smallResult=guidanceJSON(textOfContexts(small.prepare()))
  expect(smallResult.pages).toBeUndefined();expect(smallResult.issues[0].message).toContain('模型上下文')
  put(f.project,'AGENTS.md','a'.repeat(12*1024-2)+'sk-'+'Z'.repeat(40)+'\n'+'a'.repeat(32*1024))
  const sensitive=turn(s,discoverGuidance(f.global,f.project))
  expect(()=>sensitive.prepare()).toThrow(/疑似包含私钥或凭证材料/);expect(sensitive.pageStates.size).toBe(0)
})

test('approval drift aborts the actual write broker without any file mutation, and a new review requires a new approval',async()=>{
  const f=fixture(),s=session(f.project),t=turn(s,discoverGuidance(f.global,f.project))
  put(f.project,'AGENTS.md','RULE-A')
  t.prepare()
  const args={path:'approved.txt',content:'fixture-approved'},check=()=>t.stillReviewed('write_file',args)
  const {execute}=await import('./tools.mjs')
  expect(t.beforeWorkspace('write_file',args,true).blocked).toBe(false);expect(check()).toBe(true)
  let approvals=0,journal
  await expect(execute(f.project,'write_file',args,async()=>{
    approvals++;put(f.project,'AGENTS.md','RULE-B');return true
  },new AbortController().signal,{beforeEffects:check,checkpoint:receipt=>{journal=structuredClone(receipt);return true}})).rejects.toThrow(/项目说明已变化/)
  expect(approvals).toBe(1);expect(journal.state).toBe('conflict')
  expect(journal.files.every(f=>f.state==='not_applied')).toBe(true)
  expect(fs.existsSync(path.join(f.project,'approved.txt'))).toBe(false)
  const review=t.beforeWorkspace('write_file',args,true)
  expect(review.blocked).toBe(true);expect(review.text).toContain('RULE-B')
  expect(t.beforeWorkspace('write_file',args,true).blocked).toBe(false)
  await execute(f.project,'write_file',args,async()=>{approvals++;return true},new AbortController().signal,{beforeEffects:check,checkpoint:()=>true})
  expect(approvals).toBe(2);expect(fs.readFileSync(path.join(f.project,'approved.txt'),'utf8')).toBe('fixture-approved')
})

test('ordinary and managed terminal launch guards refuse changed guidance after approval without starting the command',async()=>{
  const f=fixture(),s=session(f.project),{execute}=await import('./tools.mjs'),{prepareTerminal}=await import('./terminal-runtime.mjs')
  const args={cwd:'.',command:"Set-Content -LiteralPath 'would-execute.txt' -Value 'fixture-only'",timeoutSeconds:10}
  put(f.project,'AGENTS.md','ORIGINAL')
  const normal=turn(s,discoverGuidance(f.global,f.project));normal.prepare()
  expect(normal.beforeWorkspace('run_terminal',args,true).blocked).toBe(false)
  let approvals=0
  const output=await execute(f.project,'run_terminal',args,async()=>{approvals++;put(f.project,'AGENTS.md','NEW-RULE');return true},new AbortController().signal,{beforeEffects:()=>normal.stillReviewed('run_terminal',args)})
  expect(output).toContain('项目说明已变化，未执行命令');expect(approvals).toBe(1)
  expect(fs.existsSync(path.join(f.project,'would-execute.txt'))).toBe(false)
  const managed=turn(s,discoverGuidance(f.global,f.project));managed.prepare()
  expect(managed.beforeWorkspace('run_terminal',args,true).blocked).toBe(false)
  const signal=new AbortController().signal,plan=await prepareTerminal(f.project,args,async()=>{approvals++;return true},signal)
  put(f.project,'AGENTS.md','CHANGED-AFTER-APPROVAL')
  let launches=0
  const result=await plan.run(signal,{beforeEffects:()=>managed.stillReviewed('run_terminal',args),onLaunched:()=>launches++})
  expect(result).toMatchObject({phase:'failed',treeSettled:true,launched:false,exitCode:null,reasonCode:'guidance-changed'})
  expect(launches).toBe(0);expect(approvals).toBe(2);expect(fs.existsSync(path.join(f.project,'would-execute.txt'))).toBe(false)
  await expect(plan.run(signal)).rejects.toThrow(/已消费/)
})

test('metadata-only catalog discovery never returns large body or physical fingerprint; budget includes discovery envelope',()=>{
  const f=fixture(),s=session(f.project)
  put(f.project,'AGENTS.md','a'.repeat(46*1024)+'TAIL')
  const frame=discoverGuidance(f.global,f.project)
  expect(frame.rootReview.deferred[0]).toMatchObject({relative:'AGENTS.md',scope:'.'})
  expect(frame.rootReview.deferred[0].text).toBeUndefined()
  expect(frame.rootReview.deferred[0].fingerprint).toBeUndefined()
  expect(frame.rootReview.deferred[0].digest).toBeUndefined()
  const t=turn(s,frame)
  // Large source fits the direct-file budget, but the page envelope must
  // not consume any of a simulated narrower total remaining allocation.
  t.pageBudget=47*1024
  const result=guidanceJSON(textOfContexts(t.prepare()))
  expect(result.pages).toBeUndefined();expect(result.issues[0].message).toContain('完整分页')
})
