import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {discoverFileSkills as discoverSkills,publicSkillCatalog,loadSkill,readSkillResource,skillLimits} from './skills-catalog.mjs'

const tmp=fs.realpathSync.native(os.tmpdir())
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(tmp,'manbo-p5-skill-')))
  if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('manbo-p5-skill-'))
    throw Error('unexpected fixture path')
  return root
}
function clean(root){
  if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('manbo-p5-skill-')||
    fs.lstatSync(root).isSymbolicLink()||fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase())
    throw Error('refuse to clean outside generated fixture')
  fs.rmSync(root,{recursive:true,force:true})
}
function mkdir(p){fs.mkdirSync(p,{recursive:true});return fs.realpathSync.native(p)}
function write(root,relative,contents){
  const target=path.join(root,...relative.split('/'))
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.writeFileSync(target,contents)
  return target
}
const skill=(name,description='Helpful task guide.',body='# Instructions\n')=>
  '---\nname: '+name+'\ndescription: '+description+'\n---\n'+body
function context(root){
  return {global:mkdir(path.join(root,'Manbo Agent Skills')),project:mkdir(path.join(root,'Project A'))}
}
function projectSkill(ctx,name,text){return write(ctx.project,'.agents/skills/'+name+'/SKILL.md',text)}
function globalSkill(ctx,name,text){return write(ctx.global,name+'/SKILL.md',text)}
function byId(catalog,id){return catalog.skills.find(s=>s.id===id)}
function bodyOf(loaded){return loaded.slice(loaded.indexOf('\n')+1)}

test('discovery has deterministic source UID, project precedence, metadata-only public DTO and explicit load',()=>{
  const root=fixture()
  try{
    const ctx=context(root)
    globalSkill(ctx,'same',skill('same','Global description.','GLOBAL_BODY_PRIVATE\n'))
    projectSkill(ctx,'same',skill('same','Project description.','PROJECT_BODY_PRIVATE\n'))
    globalSkill(ctx,'keep-global',skill('keep-global','Valid global.'))
    projectSkill(ctx,'keep-global','---\nname: keep-global\ndescription: duplicate\ndescription: invalid\n---\nBODY')
    projectSkill(ctx,'independent',skill('independent','Project-only.'))
    write(ctx.project,'.claude/skills/private/SKILL.md',skill('private','Not a Manbo project source.'))
    write(ctx.project,'other/skills/hidden/SKILL.md',skill('hidden','Not a source.'))
    write(ctx.global,'same/references/example.txt','GLOBAL RESOURCE')
    write(ctx.project,'.agents/skills/same/references/example.txt','PROJECT RESOURCE')
    const catalog=discoverSkills(ctx.global,ctx.project)
    const dto=publicSkillCatalog(catalog)
    expect(dto.skills.map(x=>x.id)).toEqual(['project:independent','global:keep-global','project:same','global:same'])
    expect(byId(catalog,'project:same').effective).toBe(true)
    expect(byId(catalog,'global:same').effective).toBe(false)
    expect(byId(catalog,'global:same').shadowed).toBe(true)
    expect(byId(catalog,'global:keep-global').effective).toBe(true)
    expect(dto.issues).toContainEqual(expect.objectContaining({source:'project',name:'keep-global'}))
    const serialized=JSON.stringify(dto)
    for(const privateValue of [ctx.global,ctx.project,'GLOBAL_BODY_PRIVATE','PROJECT_BODY_PRIVATE','_ref','headerDigest','_projectRoot','GLOBAL RESOURCE','PROJECT RESOURCE'])
      expect(serialized).not.toContain(privateValue)
    expect(bodyOf(loadSkill(catalog,'project:same'))).toBe('PROJECT_BODY_PRIVATE\n')
    expect(bodyOf(readSkillResource(catalog,'project:same','references/example.txt'))).toBe('PROJECT RESOURCE')
    expect(()=>loadSkill(catalog,'global:same')).toThrow()
    expect(()=>readSkillResource(catalog,'global:same','references/example.txt')).toThrow()
    // Disabled is main's state; it must never implicitly activate a shadowed
    // global skill merely because the effective project skill was disabled.
    byId(catalog,'project:same').enabled=false
    expect(()=>loadSkill(catalog,'global:same')).toThrow()
    expect(byId(catalog,'global:same').effective).toBe(false)
    expect(bodyOf(loadSkill(catalog,'global:keep-global'))).toBe('# Instructions\n')
  }finally{clean(root)}
})

test('strict YAML handles common plain, quotes, multiline continuation, folded/literal and documented optional fields',()=>{
  const root=fixture()
  try{
    const {global}=context(root)
    write(global,'plain/SKILL.md','---\nname: plain\ndescription: Plain first\n  next line\n---\nBODY')
    write(global,'single/SKILL.md',"---\nname: 'single'\ndescription: 'It''s literal: # kept' # trailing comment\n---\nBODY")
    write(global,'double/SKILL.md','---\nname: "double"\ndescription: "Quoted: # literal \\u4e2d\\u6587" # outside\n---\nBODY')
    write(global,'folded/SKILL.md','---\nname: folded\ndescription: >-\n  First line\n  second line\n\n  Next paragraph\n---\nBODY')
    write(global,'literal/SKILL.md','---\nname: literal\ndescription: |-2\n  One line\n  Two lines\n---\nBODY')
    write(global,'quoted-multi/SKILL.md','---\nname: quoted-multi\ndescription: "Start\n  # inside quote\n  finish"\n---\nBODY')
    write(global,'optional/SKILL.md','---\nname: optional\ndescription: Optional metadata.\nlicense: MIT\ncompatibility: Windows\nmetadata:\n  author: example\n  version: "1.0"\nallowed-tools: Bash(git:*) Read\n---\nBODY')
    const catalog=discoverSkills(global,'')
    expect(catalog.issues).toEqual([])
    const expected={plain:'Plain first next line',single:"It's literal: # kept",double:'Quoted: # literal 中文',
      folded:'First line second line\nNext paragraph',literal:'One line\nTwo lines',
      'quoted-multi':'Start # inside quote finish',optional:'Optional metadata.'}
    for(const [name,description] of Object.entries(expected))expect(byId(catalog,'global:'+name)?.description).toBe(description)
    const pub=JSON.stringify(publicSkillCatalog(catalog))
    expect(pub).not.toContain('Bash(git:*)')
    expect(pub).not.toContain('author')
    expect(bodyOf(loadSkill(catalog,'global:optional'))).toBe('BODY')
  }finally{clean(root)}
})

test('BOM/CRLF discovery preserves exact body and resource text, and public DTO redacts local path mentions',()=>{
  const root=fixture()
  try{
    const ctx=context(root)
    const body='\r\n# Heading\r\n中文正文\r\n  spaces\r\n'
    const description='Use '+ctx.global+'\\references and https://example.invalid/path'
    globalSkill(ctx,'exact','\ufeff---\r\nname: exact\r\ndescription: '+description+'\r\n---\r\n'+body)
    write(ctx.global,'exact/references/note.txt','\ufeff原始资源\r\nNext\r\n')
    const catalog=discoverSkills(ctx.global,ctx.project)
    expect(catalog.issues).toEqual([])
    const pub=publicSkillCatalog(catalog)
    expect(pub.skills[0].description).not.toContain(ctx.global)
    expect(pub.skills[0].description).toContain('https://example.invalid/path')
    expect(byId(catalog,'global:exact').description).toBe(description)
    expect(bodyOf(loadSkill(catalog,'global:exact'))).toBe(body)
    expect(bodyOf(readSkillResource(catalog,'global:exact','references/note.txt'))).toBe('\ufeff原始资源\r\nNext\r\n')
  }finally{clean(root)}
})

test('duplicate/malformed/unsafe YAML, invalid folder or name, oversized metadata and lower-case main filename fail closed',()=>{
  const root=fixture()
  try{
    const {global}=context(root)
    const invalid={
      'duplicate-name':'---\nname: duplicate-name\nname: duplicate-name\ndescription: x\n---\n',
      'duplicate-description':'---\nname: duplicate-description\ndescription: x\ndescription: y\n---\n',
      'mismatch':skill('other','description'),
      'UpperCase':skill('UpperCase','description'),
      'double--dash':skill('double--dash','description'),
      'anchor':'---\nname: anchor\ndescription: &anchor value\n---\n',
      'alias':'---\nname: alias\ndescription: *anchor\n---\n',
      'tag':'---\nname: tag\ndescription: !!js/function x\n---\n',
      'collection':'---\nname: collection\ndescription: [one, two]\n---\n',
      'mapping':'---\nname: mapping\ndescription:\n  nested: value\n---\n',
      'bad-meta':'---\nname: bad-meta\ndescription: x\nmetadata:\n  author: a\n  author: b\n---\n',
      'bad-meta-merge':'---\nname: bad-meta-merge\ndescription: x\nmetadata:\n  <<: *a\n---\n',
      'bad-meta-tree':'---\nname: bad-meta-tree\ndescription: x\nmetadata:\n  nested:\n    child: y\n---\n',
      'quote-extra':'---\nname: quote-extra\ndescription: "ok" # comment\n  malformed\n---\n',
      'quote-open':'---\nname: quote-open\ndescription: "unterminated\n---\n',
      'no-header':'name: no-header\ndescription: text\n',
      'no-end':'---\nname: no-end\ndescription: text\n',
      'long-desc':skill('long-desc','x'.repeat(1025)),
      'header-limit':'---\nname: header-limit\ndescription: x\n#'+ 'x'.repeat(skillLimits.headerBytes)+'\n---\n',
      'file-limit':skill('file-limit','x','x'.repeat(skillLimits.skillBytes)),
      'bad-compat':'---\nname: bad-compat\ndescription: ok\ncompatibility: '+ 'x'.repeat(501)+'\n---\n'
    }
    for(const [name,text] of Object.entries(invalid))write(global,name+'/SKILL.md',text)
    const invalidUtf=Buffer.concat([Buffer.from('---\nname: invalid-utf\ndescription: '),Buffer.from([0xff]),Buffer.from('\n---\n')])
    write(global,'invalid-utf/SKILL.md',invalidUtf)
    const fakeDelimiter=Buffer.concat([Buffer.from([0xad,0xad,0xad]),Buffer.from('\nname: fake-delimiter\ndescription: x\n---\n')])
    write(global,'fake-delimiter/SKILL.md',fakeDelimiter)
    write(global,'wrong-main/skill.md',skill('wrong-main','description'))
    write(global,'valid/SKILL.md',skill('valid','safe description'))
    const catalog=discoverSkills(global,'')
    expect(catalog.skills.map(x=>x.id)).toEqual(['global:valid'])
    expect(catalog.issues.length).toBe(Object.keys(invalid).length+3)
    const pub=JSON.stringify(publicSkillCatalog(catalog))
    expect(pub).not.toContain(global)
    expect(pub).not.toContain('!!js/function')
    expect(pub).not.toContain('unterminated')
  }finally{clean(root)}
})

test('discovery does not create absent trees and never decodes/retains body during metadata discovery',()=>{
  const root=fixture()
  try{
    const missingGlobal=path.join(root,'Absent Skills')
    const project=mkdir(path.join(root,'Project'))
    const noSkills=discoverSkills(missingGlobal,project)
    expect(noSkills.skills).toEqual([])
    expect(noSkills.issues).toEqual([])
    expect(fs.existsSync(missingGlobal)).toBe(false)
    expect(fs.existsSync(path.join(project,'.agents'))).toBe(false)
    const global=mkdir(path.join(root,'Skills'))
    const bytes=Buffer.concat([Buffer.from('---\nname: progressive\ndescription: Header only.\n---\n'),Buffer.from([0xff,0xfe,0x00])])
    write(global,'progressive/SKILL.md',bytes)
    const catalog=discoverSkills(global,project)
    expect(catalog.skills.map(x=>x.id)).toEqual(['global:progressive'])
    expect(catalog.issues).toEqual([])
    expect(()=>loadSkill(catalog,'global:progressive')).toThrow()
  }finally{clean(root)}
})

test('NTFS directory junctions and hardlinks in skill discovery/resource reads fail closed',()=>{
  const root=fixture(),outside=fixture()
  const links=[]
  try{
    const ctx=context(root)
    mkdir(path.join(outside,'linked-skill'))
    write(outside,'linked-skill/SKILL.md',skill('link-dir','Outside skill.'))
    const junction=path.join(ctx.global,'link-dir')
    fs.symlinkSync(path.join(outside,'linked-skill'),junction,'junction');links.push(junction)
    const hardSource=write(outside,'SKILL.md',skill('hard-file','Outside.'))
    mkdir(path.join(ctx.global,'hard-file'))
    const hard=path.join(ctx.global,'hard-file','SKILL.md')
    fs.linkSync(hardSource,hard);links.push(hard)
    globalSkill(ctx,'normal',skill('normal','Normal secure.'))
    const resourceSource=write(outside,'resource.txt','OUTSIDE_PRIVATE')
    const resourceDir=mkdir(path.join(ctx.global,'normal','references'))
    const resourceJunction=path.join(resourceDir,'external')
    fs.symlinkSync(outside,resourceJunction,'junction');links.push(resourceJunction)
    const resourceHard=path.join(resourceDir,'hard.txt')
    fs.linkSync(resourceSource,resourceHard);links.push(resourceHard)
    write(ctx.global,'normal/references/ok.txt','SAFE_RESOURCE')
    const catalog=discoverSkills(ctx.global,ctx.project)
    expect(catalog.skills.map(x=>x.id)).toEqual(['global:normal'])
    expect(catalog.issues).toContainEqual(expect.objectContaining({name:'link-dir'}))
    expect(catalog.issues).toContainEqual(expect.objectContaining({name:'hard-file'}))
    expect(bodyOf(readSkillResource(catalog,'global:normal','references/ok.txt'))).toBe('SAFE_RESOURCE')
    expect(()=>readSkillResource(catalog,'global:normal','references/external/resource.txt')).toThrow()
    expect(()=>readSkillResource(catalog,'global:normal','references/hard.txt')).toThrow()
    expect(JSON.stringify(publicSkillCatalog(catalog))).not.toContain(outside)
  }finally{
    for(const link of links)if(fs.existsSync(link))fs.unlinkSync(link)
    clean(root);clean(outside)
  }
})

test('resource confinement, protected paths, binary and length limits; exact selected project root isolation',()=>{
  const root=fixture()
  try{
    const ctx=context(root)
    const projectB=mkdir(path.join(root,'Project B'))
    projectSkill(ctx,'same',skill('same','A only.','A BODY\n'))
    write(projectB,'.agents/skills/same/SKILL.md',skill('same','B only.','B BODY\n'))
    write(ctx.project,'.agents/skills/same/references/ok.txt','A RESOURCE')
    write(projectB,'.agents/skills/same/references/ok.txt','B RESOURCE')
    write(ctx.project,'.agents/skills/same/references/.env.local','SHOULD_NOT_READ')
    write(ctx.project,'.agents/skills/same/references/credentials.json','SHOULD_NOT_READ')
    write(ctx.project,'.agents/skills/same/references/api-key.txt','SHOULD_NOT_READ')
    write(ctx.project,'.agents/skills/same/references/big.txt','x'.repeat(skillLimits.resourceBytes+1))
    write(ctx.project,'.agents/skills/same/references/binary.txt',Buffer.from([1,0,2]))
    write(ctx.project,'.agents/skills/other/SKILL.md',skill('other','Other.'))
    write(ctx.project,'.agents/skills/other/private.txt','OTHER_SKILL_PRIVATE')
    const a=discoverSkills(ctx.global,ctx.project),b=discoverSkills(ctx.global,projectB)
    expect(a._projectRoot).toBe(ctx.project)
    expect(b._projectRoot).toBe(projectB)
    expect(bodyOf(loadSkill(a,'project:same'))).toBe('A BODY\n')
    expect(bodyOf(loadSkill(b,'project:same'))).toBe('B BODY\n')
    expect(bodyOf(readSkillResource(a,'project:same','references\\ok.txt'))).toBe('A RESOURCE')
    expect(bodyOf(readSkillResource(b,'project:same','references/ok.txt'))).toBe('B RESOURCE')
    for(const bad of ['../other/private.txt','references/../../other/private.txt','/absolute','D:\\absolute.txt',
      '\\\\host\\share\\secret.txt','references/ok.txt:ads','references/.env.local','references/credentials.json','references/api-key.txt',
      'references/big.txt','references/binary.txt','SKILL.md','.','references//ok.txt'])
      expect(()=>readSkillResource(a,'project:same',bad)).toThrow()
    expect(()=>loadSkill(b,'project:other')).toThrow()
    expect(()=>readSkillResource(b,'project:other','private.txt')).toThrow()
  }finally{clean(root)}
})

test('frozen catalog rejects changed SKILL body, metadata, replaced file/directory, and stale resource activation',()=>{
  const root=fixture()
  try{
    const ctx=context(root)
    const file=globalSkill(ctx,'stale',skill('stale','Original description.','original body\n'))
    write(ctx.global,'stale/references/note.txt','note')
    const first=discoverSkills(ctx.global,ctx.project)
    expect(bodyOf(loadSkill(first,'global:stale'))).toBe('original body\n')
    fs.writeFileSync(file,skill('stale','Original description.','longer body changed\n'))
    expect(()=>loadSkill(first,'global:stale')).toThrow()
    expect(()=>readSkillResource(first,'global:stale','references/note.txt')).toThrow()
    const second=discoverSkills(ctx.global,ctx.project)
    expect(bodyOf(loadSkill(second,'global:stale'))).toBe('longer body changed\n')
    // Replace SKILL.md by renaming an independent file: same metadata and
    // content still have a different file identity.
    const replacement=path.join(path.dirname(file),'replacement.md')
    fs.writeFileSync(replacement,skill('stale','Original description.','longer body changed\n'))
    fs.renameSync(replacement,file)
    expect(()=>loadSkill(second,'global:stale')).toThrow()
    const third=discoverSkills(ctx.global,ctx.project)
    expect(bodyOf(loadSkill(third,'global:stale'))).toBe('longer body changed\n')
    fs.writeFileSync(file,skill('stale','Changed metadata.','longer body changed\n'))
    expect(()=>readSkillResource(third,'global:stale','references/note.txt')).toThrow()
    const fourth=discoverSkills(ctx.global,ctx.project)
    const archived=path.join(ctx.global,'old-stale-backup')
    fs.renameSync(path.join(ctx.global,'stale'),archived)
    globalSkill(ctx,'stale',skill('stale','Changed metadata.','longer body changed\n'))
    expect(()=>loadSkill(fourth,'global:stale')).toThrow()
  }finally{clean(root)}
})

test('project skills junction is not traversed; valid global remains effective',()=>{
  const root=fixture(),outside=fixture()
  let junction
  try{
    const ctx=context(root)
    globalSkill(ctx,'fallback',skill('fallback','Global valid.'))
    write(outside,'fallback/SKILL.md',skill('fallback','Outside unauthorized.'))
    mkdir(path.join(ctx.project,'.agents'))
    junction=path.join(ctx.project,'.agents','skills')
    fs.symlinkSync(outside,junction,'junction')
    const catalog=discoverSkills(ctx.global,ctx.project)
    expect(catalog.skills.map(x=>x.id)).toEqual(['global:fallback'])
    expect(catalog.skills[0].effective).toBe(true)
    expect(catalog.issues).toContainEqual(expect.objectContaining({source:'project'}))
  }finally{
    if(junction&&fs.existsSync(junction))fs.unlinkSync(junction)
    clean(root);clean(outside)
  }
})

test('bounded source entry scan and accepted skill count, stable sorted selection',()=>{
  const root=fixture()
  try{
    const ctx=context(root)
    for(let i=0;i<skillLimits.skillsPerSource+2;i++){
      const name='skill-'+String(i).padStart(3,'0')
      globalSkill(ctx,name,skill(name,'Bounded fixture.'))
    }
    const limited=discoverSkills(ctx.global,ctx.project)
    expect(limited.skills.length).toBe(skillLimits.skillsPerSource)
    expect(limited.skills.at(-1).name).toBe('skill-'+String(skillLimits.skillsPerSource-1).padStart(3,'0'))
    expect(limited.issues.some(x=>x.message.includes('数量超过'))).toBe(true)
    const excessive=mkdir(path.join(root,'Excessive Skills'))
    for(let i=0;i<=skillLimits.entriesPerSource;i++)fs.mkdirSync(path.join(excessive,'entry-'+i))
    const overflow=discoverSkills(excessive,ctx.project)
    expect(overflow.skills).toEqual([])
    expect(overflow.issues.some(x=>x.message.includes('条目超过'))).toBe(true)
  }finally{clean(root)}
},15000)
