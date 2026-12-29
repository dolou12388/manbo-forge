import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {draftPackage,importPackage,changeSkillFiles} from './skill-files.mjs'
import {discoverSkills,loadSkill,readSkillResource} from './skills-catalog.mjs'

const tmp=fs.realpathSync.native(os.tmpdir())
const draft={name:'sample-guide',description:'引用：说明 # 必须保留',body:'读取项目中的说明。'}
function fixture(fn){return async()=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(tmp,'forge-skill-install-')))
  try{
    const projectRoot=path.join(root,'project'),globalRoot=path.join(root,'global'),source=path.join(root,'in','sample-guide')
    fs.mkdirSync(projectRoot);fs.mkdirSync(source,{recursive:true})
    const expected=draftPackage(draft).files.get('SKILL.md')
    fs.writeFileSync(path.join(source,'SKILL.md'),expected)
    const ctx={identity:'acct-A:session-A',globalRoot,projectRoot,protectedRoots:[]}
    const flow=(v={})=>changeSkillFiles({mode:'install',scope:'project',context:()=>ctx,pick:async()=>source,confirm:async()=>true,...v})
    await fn({source,ctx,dest:path.join(projectRoot,'.agents','skills','sample-guide'),flow})
  }finally{
    if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('forge-skill-install-')||fs.lstatSync(root).isSymbolicLink()||fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase())throw Error('invalid fixture cleanup')
    fs.rmSync(root,{recursive:true,force:true})
  }
}}
test('draft becomes a real usable global skill without project; description round trips',fixture(async({ctx,flow})=>{
  ctx.projectRoot=''
  const result=await flow({mode:'create',scope:'global',draft,pick:()=>{throw Error('no picker')},confirm:async preview=>{
    expect(preview.scope).toBe('global');expect(preview.resources).toEqual([]);expect(preview.target).toBe(path.join(ctx.globalRoot,draft.name))
    expect(fs.existsSync(ctx.globalRoot)).toBe(false);return true
  }})
  const catalog=discoverSkills(ctx.globalRoot)
  expect(result.name).toBe(draft.name);expect(catalog.skills.find(x=>x.id==='global:'+draft.name)?.description).toBe(draft.description)
  expect(loadSkill(catalog,'global:'+draft.name)).toContain(draft.body)
}))
test('project import previews every resource then copies only verified exact bytes; loads by ID',fixture(async({source,ctx,flow,dest})=>{
  fs.mkdirSync(path.join(source,'references'));fs.writeFileSync(path.join(source,'references','example.txt'),'参考\r\n','utf8')
  await flow({confirm:async p=>{expect(p.name).toBe(draft.name);expect(p.resources).toEqual(['references/example.txt']);expect(fs.existsSync(dest)).toBe(false);return true}})
  expect(fs.readFileSync(path.join(dest,'SKILL.md'))).toEqual(fs.readFileSync(path.join(source,'SKILL.md')))
  const catalog=discoverSkills(ctx.globalRoot,ctx.projectRoot)
  expect(loadSkill(catalog,'project:sample-guide')).toContain(draft.body)
  expect(readSkillResource(catalog,'project:sample-guide','references/example.txt')).toContain('参考\r\n')
}))
test('cancel picker or confirmation produces no directory; scope mismatch is rejected',fixture(async({ctx,flow})=>{
  expect(await flow({pick:async()=>'',confirm:()=>{throw Error('no confirmation')}})).toEqual({canceled:true})
  expect(await flow({confirm:async()=>false})).toEqual({canceled:true})
  expect(fs.existsSync(path.join(ctx.projectRoot,'.agents'))).toBe(false)
  ctx.projectRoot='';await expect(flow()).rejects.toThrow(/项目/)
  await expect(flow({scope:'system'})).rejects.toThrow(/无效/)
}))
test('logout/owner swap during native dialog prevents global write',fixture(async({ctx,flow})=>{
  await expect(flow({mode:'create',draft,scope:'global',confirm:async()=>{ctx.identity='acct-B';return true}})).rejects.toThrow(/会话/)
  expect(fs.existsSync(ctx.globalRoot)).toBe(false)
}))
test('project rebound during approval does not install in old or new scope',fixture(async({ctx,flow,dest,source})=>{
  await expect(flow({confirm:async()=>{ctx.projectRoot=path.dirname(source);return true}})).rejects.toThrow(/目标目录/)
  expect(fs.existsSync(dest)).toBe(false);expect(fs.existsSync(path.join(ctx.projectRoot,'.agents'))).toBe(false)
}))
test('same path replaced during approval rejects the prior directory identity',fixture(async({ctx,flow,dest})=>{
  await expect(flow({confirm:async()=>{fs.renameSync(ctx.projectRoot,ctx.projectRoot+'-old');fs.mkdirSync(ctx.projectRoot);return true}})).rejects.toThrow(/目录已变化/)
  expect(fs.existsSync(dest)).toBe(false)
}))
test('source contents changed during confirmation must be previewed again',fixture(async({flow,source,dest})=>{
  await expect(flow({confirm:async()=>{fs.appendFileSync(path.join(source,'SKILL.md'),'new line');return true}})).rejects.toThrow(/来源已变更/)
  expect(fs.existsSync(dest)).toBe(false)
}))
test('existing destination including directory created while confirming is never overwritten',fixture(async({flow,dest})=>{
  await expect(flow({confirm:async()=>{fs.mkdirSync(dest,{recursive:true});return true}})).rejects.toThrow(/同名/)
  fs.writeFileSync(path.join(dest,'SKILL.md'),'keep');await expect(flow()).rejects.toThrow(/同名/)
  expect(fs.readFileSync(path.join(dest,'SKILL.md'),'utf8')).toBe('keep')
}))
test('full catalog cannot accept an undiscoverable install',fixture(async({flow,ctx,dest})=>{
  const base=path.join(ctx.projectRoot,'.agents','skills');fs.mkdirSync(base,{recursive:true})
  for(let i=0;i<64;i++)fs.mkdirSync(path.join(base,'skill-'+i))
  await expect(flow()).rejects.toThrow(/数量已达上限/);expect(fs.existsSync(dest)).toBe(false)
}))
test('invalid draft names, control bytes, empty or oversize bodies fail closed',()=>{
  for(const p of [{...draft,name:'foo\\bar'},{...draft,name:'con'},{...draft,description:'x\nscope: all'},{...draft,description:' '},{...draft,body:'   '},{...draft,body:'x\0b'},{...draft,body:'x'.repeat(100000)}])expect(()=>draftPackage(p)).toThrow()
})
for(const [name,invalid] of [
  ['script','install.ps1'],['credential','auth.json'],['dotenv','.env'],['binary','bundle.exe'],['actions','scripts/example.txt'],['invalid UTF8','broken.txt'],
  ['oversize','large.txt'],['oversized directory','many'],['hardlink','linked'],['junction','link-dir']
]){
  test('protected import rejection: '+name,fixture(async({flow,source,ctx,dest})=>{
    let confirmCount=0
    if(invalid==='many'){for(let i=0;i<41;i++)fs.writeFileSync(path.join(source,i+'.txt'),'x')}
    else if(invalid==='linked'){fs.writeFileSync(path.join(ctx.projectRoot,'secret.txt'),'x');fs.linkSync(path.join(ctx.projectRoot,'secret.txt'),path.join(source,'readme.txt'))}
    else if(invalid==='link-dir')fs.symlinkSync(ctx.projectRoot,path.join(source,'references'),'junction')
    else {
      const p=path.join(source,invalid);fs.mkdirSync(path.dirname(p),{recursive:true})
      fs.writeFileSync(p,invalid==='broken.txt'?Buffer.from([255,255]):invalid==='large.txt'?'x'.repeat(70*1024):'example')
    }
    await expect(flow({confirm:async()=>{confirmCount++;return true}})).rejects.toThrow()
    expect(confirmCount).toBe(0);expect(fs.existsSync(dest)).toBe(false)
  }))
}
test('only native-picked skill roots; wrong folder name, protected trees and symlink picker path rejected',fixture(async({ctx,source})=>{
  expect(()=>importPackage(source,[path.dirname(source)])).toThrow(/受保护/)
  fs.renameSync(source,path.join(path.dirname(source),'not-matching'))
  expect(()=>importPackage(path.join(path.dirname(source),'not-matching'))).toThrow(/名称/)
  fs.symlinkSync(path.join(path.dirname(source),'not-matching'),source,'junction')
  expect(()=>importPackage(source)).toThrow()
}))
