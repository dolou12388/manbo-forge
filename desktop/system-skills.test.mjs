import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {discoverSkills,publicSkillCatalog,loadSkill,readSkillResource} from './skills-catalog.mjs'
import {systemSkillMetadata} from './system-skills.mjs'
import {GuidanceTurn,setSkillEnabled,setSkillSelected,guidanceView} from './guidance-runtime.mjs'
import {commandReferences} from './composer-references.mjs'
import {REFERENCE_CONTEXT_MARKER,referenceContext} from './reference-context'

const ids=['skill-creator','skill-installer','code-review','simplify','verify','doctor'].map(n=>'system:'+n)
const probes=['两个验收样例','已经取得并审查','沿一条实际调用路径','两个调用点','可观察的验收路径','按层缩小范围']
const session=root=>({id:'syn',messages:[],root})
const listing=(catalog,s)=>commandReferences({catalog,session:s,secrets:[],mcp:null,runtimeScope:'none'})
test('empty profile and no workspace: six immutable built-ins, lazy budgeted bodies with no sidecar or privilege',()=>{
  const catalog=discoverSkills('',''),pub=publicSkillCatalog(catalog)
  expect(catalog.skills.map(x=>x.id)).toEqual(ids)
  expect(pub.skills.every(x=>x.source==='system'&&x.relative===''&&x.effective&&!x.shadowed)).toBe(true)
  expect(Object.isFrozen(systemSkillMetadata)).toBe(true)
  expect(catalog.skills.every(Object.isFrozen)).toBe(true)
  const s=session(''),t=new GuidanceTurn({session:s,catalog})
  expect(t.prepare()).toEqual({contexts:[],manual:[],availableCount:6})
  expect(t.provenance().localGuidance).toBe(false)
  const metadata=JSON.stringify([catalog,pub,listing(catalog,s),t.list()])
  for(const probe of probes)expect(metadata).not.toContain(probe)
  for(const k of ['"body"', '"_ref"', '"allowed-tools"'])expect(metadata).not.toContain(k)
  expect(listing(catalog,s).map(x=>x.id)).toEqual(ids)
  for(let i=0;i<ids.length;i++){
    const one=new GuidanceTurn({session:s,catalog}),r=one.load(ids[i])
    expect(r.text).toContain(probes[i])
    expect(r.info).toEqual({id:ids[i],name:ids[i].slice(7),source:'system',method:'model'})
    expect(one.usedBytes).toBeGreaterThan(0);expect(one.provenance().localGuidance).toBe(true)
    expect(()=>one.resource(ids[i],'references/readme.txt')).toThrow('没有附加资源')
    const spent=one.usedBytes;expect(one.load(ids[i]).prior).toBe(true);expect(one.usedBytes).toBe(spent)
  }
  expect(()=>loadSkill(catalog,'system:unknown')).toThrow()
  expect(()=>loadSkill(catalog,'verify')).toThrow()
  const wire=REFERENCE_CONTEXT_MARKER+'\n'+JSON.stringify([{kind:'skill',id:'system:verify'}])
  expect(referenceContext(wire,true,false)).toBe(wire)
  expect(()=>referenceContext(wire,false,false)).toThrow()
  expect(()=>referenceContext(wire.replace('system:','project:'),true,false)).toThrow()
  const forged={...catalog.skills.at(-1),_ref:{root:'not used'},description:'replacement'}
  expect(()=>loadSkill({skills:[forged]},forged.id)).toThrow('系统技能标识无效')
  expect(()=>readSkillResource({skills:[forged]},forged.id,'help.md')).toThrow()
  expect(listing({skills:[forged]},s)).toEqual([])
})
test('same name in all three sources: exact IDs, no fallback or shadow of built-in; manual selection persists scoped',()=>{
  const tmp=fs.realpathSync.native(os.tmpdir()),d=fs.mkdtempSync(path.join(tmp,'forge-system-skills-'))
  try{
    const project=path.join(d,'project'),global=path.join(d,'user')
    for(const [root,marker] of [[path.join(project,'.agents','skills'),'LOCAL_PROJECT_VERIFY'],[global,'LOCAL_GLOBAL_VERIFY']]){
      const dir=path.join(root,'verify');fs.mkdirSync(dir,{recursive:true})
      fs.writeFileSync(path.join(dir,'SKILL.md'),'---\nname: verify\ndescription: fixture collision\n---\n'+marker)
    }
    const catalog=discoverSkills(global,project),s=session(project),t=new GuidanceTurn({session:s,catalog})
    expect(catalog.skills.filter(x=>x.name==='verify').map(x=>[x.id,x.effective])).toEqual([['system:verify',true],['project:verify',true],['global:verify',false]])
    expect(listing(catalog,s).filter(x=>x.label==='verify').map(x=>x.detail)).toEqual(['system:verify','project:verify'])
    expect(t.list('verify')).not.toContain('LOCAL_PROJECT_VERIFY')
    expect(t.load('system:verify').text).not.toContain('LOCAL_PROJECT_VERIFY')
    expect(t.load('project:verify').text).toContain('LOCAL_PROJECT_VERIFY')
    expect(()=>t.load('global:verify')).toThrow()
    setSkillSelected(s,catalog,{id:'system:verify',selected:true})
    setSkillEnabled(s,catalog,{id:'system:doctor',enabled:false})
    const cold=JSON.parse(JSON.stringify(s)),fresh=discoverSkills(global,project),next=new GuidanceTurn({session:cold,catalog:fresh})
    expect(next.prepare().manual).toEqual([{id:'system:verify',name:'verify',method:'manual',source:'system'}])
    expect(next.loaded.has('project:verify')).toBe(false)
    expect(()=>next.load('system:doctor')).toThrow()
    expect(listing(fresh,cold).some(x=>x.id==='system:doctor')).toBe(false)
    const v=guidanceView(cold,{catalog:fresh,rootReview:{entries:[],issues:[]}},[])
    expect(v.items.find(x=>x.id==='system:doctor').enabled).toBe(false)
    expect(v.items.find(x=>x.id==='project:verify').enabled).toBe(true)
    setSkillEnabled(cold,fresh,{id:'system:verify',enabled:false})
    const denied=new GuidanceTurn({session:cold,catalog:fresh});expect(denied.prepare().manual).toEqual([])
    expect(()=>denied.load('system:verify')).toThrow()
    expect(denied.load('project:verify').text).toContain('LOCAL_PROJECT_VERIFY')
  }finally{
    const canonical=fs.realpathSync.native(d)
    if(path.dirname(canonical).toLowerCase()!==tmp.toLowerCase()||!path.basename(canonical).startsWith('forge-system-skills-'))throw Error('unsafe temporary path')
    fs.rmSync(canonical,{recursive:true,force:true})
  }
})
