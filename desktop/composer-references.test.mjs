import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {ComposerReferences,referenceScope,referencePayload,checkReferenceSend,commandReferences,REFERENCE_LIMITS as L} from './composer-references.mjs'
import {keyProfile} from './runtime-state.mjs'
import {discoverSkills} from './skills-catalog.mjs'
import {GuidanceTurn,skillPrefs} from './guidance-runtime.mjs'
import {referenceContext,REFERENCE_CONTEXT_MARKER as MARKER} from './reference-context'
const tmp=fs.realpathSync.native(os.tmpdir())
function fixture(){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(tmp,'manbo-ref-test-')))
  const root=path.join(base,'project'),outside=path.join(base,'outside'),global=path.join(base,'skills')
  for(const x of [root,outside,global])fs.mkdirSync(x)
  const key='fixture-project-reference-credential',profile=keyProfile(key),s={id:randomUUID(),projectId:randomUUID(),root,model:'fixture-model',messages:[],recovery:[],archived:false}
  const db={key,profile,active:s.id,sessions:[s],projects:[{id:s.projectId,root,archived:false}],mcpServers:[]}
  return {base,root,outside,global,key,db,s,refs:new ComposerReferences(),secrets:[key,'sk-another-synthetic-secret'],scope:()=>referenceScope(db,s,true)}
}
function clean(x){
  if(path.dirname(x.base).toLowerCase()!==tmp.toLowerCase()||!path.basename(x.base).startsWith('manbo-ref-test-')||fs.lstatSync(x.base).isSymbolicLink()||fs.realpathSync.native(x.base).toLowerCase()!==x.base.toLowerCase())throw Error('unsafe fixture cleanup')
  // Unlink the generated junction before removing only this generated fixture.
  const junction=path.join(x.root,'linked-dir')
  if(fs.existsSync(junction)&&fs.lstatSync(junction).isSymbolicLink())fs.unlinkSync(junction)
  fs.rmSync(x.base,{recursive:true,force:true})
}
function write(root,rel,body='PRIVATE_FILE_PAYLOAD'){
  const target=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body);return target
}
const options=(x,more={})=>({session:x.s,secrets:x.secrets,current:x.scope,...more})
const query=(x,q='',extra={},more={})=>x.refs.query(x.scope(),{requestId:randomUUID(),kind:'workspace',query:q,...extra},options(x,more))
const resolve=(x,tokens,more={})=>x.refs.resolve(x.scope(),tokens,options(x,more))
const rels=result=>result.items.map(x=>x.detail)
const model=result=>JSON.parse(result.context.slice(MARKER.length+1))
test('workspace empty browse, explicit folder query and bounded name search; no file contents/credentials/links/ignored paths',async()=>{
  const x=fixture()
  try{
    write(x.root,'main.ts')
    write(x.root,'src/nested/component.ts')
    write(x.root,'src/sibling.ts')
    write(x.root,'src/.gitignore','hidden*\n')
    write(x.root,'src/hidden.txt')
    write(x.root,'.gitignore','ignored/\n')
    for(const p of ['ignored/secret.ts','node_modules/package.ts','.git/config','src/.env.local','src/credentials.txt','src/key.pem','src/'+x.key+'.txt'])write(x.root,p)
    const outside=write(x.outside,'external.ts','outside private')
    fs.symlinkSync(x.outside,path.join(x.root,'linked-dir'),'junction')
    fs.linkSync(outside,path.join(x.root,'hardlink.ts'))
    const roots=await query(x)
    expect(rels(roots)).toContain('src');expect(rels(roots)).toContain('main.ts');expect(rels(roots)).not.toContain('src/sibling.ts')
    expect(rels(roots)).not.toContain('linked-dir');expect(rels(roots)).not.toContain('hardlink.ts');expect(rels(roots)).not.toContain('ignored')
    const folder=roots.items.find(row=>row.detail==='src')
    expect(folder.kind).toBe('folder')
    const children=await query(x,'',{parentToken:folder.token})
    expect(rels(children)).toContain('src/nested');expect(rels(children)).toContain('src/sibling.ts');expect(rels(children)).not.toContain('src/nested/component.ts')
    const matched=await query(x,'.ts')
    expect(rels(matched)).toEqual(expect.arrayContaining(['main.ts','src/nested/component.ts','src/sibling.ts']))
    for(const forbidden of ['linked-dir','hardlink.ts','external.ts','ignored/secret','node_modules','hidden.txt','.env','credentials.txt','key.pem',x.key,'PRIVATE_FILE_PAYLOAD',x.root])expect(JSON.stringify(matched)).not.toContain(forbidden)
    const file=matched.items.find(row=>row.detail==='src/nested/component.ts')
    const turn=resolve(x,[folder.token,file.token])
    expect(model(turn)).toEqual([{kind:'folder',path:'src'},{kind:'file',path:'src/nested/component.ts'}])
    expect(turn.views).toEqual([{kind:'folder',label:'src',detail:'src'},{kind:'file',label:'component.ts',detail:'src/nested/component.ts'}])
    expect(JSON.stringify(turn)).not.toContain('PRIVATE_FILE_PAYLOAD')
  }finally{clean(x)}
})
test('opaque tokens are scope-bound, retained across filters, expire, consume, and revalidate current paths and ignore rules',async()=>{
  const x=fixture()
  try{
    write(x.root,'src/one.txt')
    const a=(await query(x,'one')).items[0]
    expect(a).toBeDefined();expect((await query(x,'one')).items[0].token).toBe(a.token)
    await query(x,'no-match')
    expect(model(resolve(x,[a.token]))).toEqual([{kind:'file',path:'src/one.txt'}])
    expect(()=>resolve(x,[randomUUID()])).toThrow()
    expect(()=>resolve(x,[a.token],{now:Date.now()+L.tokenMs+1})).toThrow()
    const original=x.db.active
    x.db.active='other';expect(x.scope()).toBeNull()
    x.refs.reconcile(x.scope())
    x.db.active=original;expect(()=>resolve(x,[a.token])).toThrow()
    const b=(await query(x,'one')).items[0]
    write(x.root,'.gitignore','src/\n')
    expect(()=>resolve(x,[b.token])).toThrow()
    write(x.root,'.gitignore','')
    fs.renameSync(path.join(x.root,'src','one.txt'),path.join(x.root,'src','old.txt'))
    write(x.root,'src/one.txt','another inode')
    expect(()=>resolve(x,[b.token])).toThrow()
    const c=(await query(x,'one')).items[0]
    expect(model(resolve(x,[c.token]))[0].path).toBe('src/one.txt')
    x.refs.consume([c.token]);expect(()=>resolve(x,[c.token])).toThrow()
  }finally{clean(x)}
})
test('scope rejects stale account, project archive/ownership, root changes, duplicate and recovered sessions; rootless only commands',async()=>{
  const x=fixture()
  try{
    expect(x.scope().root).toBe(x.root)
    const original=x.db.profile;x.db.profile=keyProfile('another synthetic key');expect(x.scope()).toBeNull();x.db.profile=original
    x.db.projects[0].archived=true;expect(x.scope()).toBeNull();x.db.projects[0].archived=false
    x.db.projects[0].root=x.outside;expect(x.scope()).toBeNull();x.db.projects[0].root=x.root
    x.s.recovery=[{id:'x'}];expect(x.scope()).toBeNull();x.s.recovery=[]
    x.db.sessions.push({...x.s});expect(x.scope()).toBeNull();x.db.sessions.pop()
    expect(referenceScope(x.db,x.s,false)).toBeNull()
    const prior=x.scope().key;x.s.model='different-model';expect(x.scope().key).not.toBe(prior)
    x.s.projectId=null;x.s.root='';expect(x.scope().root).toBe('')
    expect(await query(x,'anything')).toMatchObject({items:[],truncated:false})
    x.s.archived=true;expect(x.scope()).toBeNull()
  }finally{clean(x)}
})
test('slash command metadata only and exact currently-enabled Skill/MCP revalidation and manual skill body preparation',async()=>{
  const x=fixture()
  try{
    const header=(name,body)=>'---\nname: '+name+'\ndescription: test '+name+'\n---\n'+body
    write(x.global,'example/SKILL.md',header('example','GLOBAL_SHADOWED_PAYLOAD'))
    const projectFile=write(x.root,'.agents/skills/example/SKILL.md',header('example','PROJECT_SELECTED_SKILL_BODY'))
    write(x.root,'.agents/skills/disabled/SKILL.md',header('disabled','DISABLED_SKILL_BODY'))
    write(x.global,'another/SKILL.md',header('another','SECOND_BODY'))
    x.s.skillPrefs={root:x.root,selected:[],disabled:['project:disabled']}
    const c={id:randomUUID(),owner:x.db.profile,root:x.root,name:'fixture-service',token:'SYNTHETIC_MCP_TOKEN',url:'https://example.invalid/'}
    x.db.mcpServers=[c]
    const mcp={scope:'exact-scope',links:new Map([[c.id,{config:c,tools:[{name:'read',description:'UNTRUSTED_MCP_SCHEMA_BODY'},{name:'off'}],enabled:new Set(['read'])}]])}
    const commands=()=>commandReferences({catalog:discoverSkills(x.global,x.root),session:x.s,mcp,db:x.db,runtimeScope:'exact-scope',secrets:[...x.secrets,c.token]})
    const rows=await query(x,'',{kind:'commands'},{commands})
    expect(rows.items.map(r=>r.detail)).toEqual(expect.arrayContaining(['project:example','global:another','fixture-service']))
    for(const bad of ['GLOBAL_SHADOWED_PAYLOAD','PROJECT_SELECTED_SKILL_BODY','DISABLED_SKILL_BODY','SECOND_BODY','UNTRUSTED_MCP_SCHEMA_BODY','SYNTHETIC_MCP_TOKEN','example.invalid','global:example','project:disabled','"off"',x.root])expect(JSON.stringify(rows)).not.toContain(bad)
    const skill=rows.items.find(r=>r.detail==='project:example'),mc=rows.items.find(r=>r.kind==='mcp')
    const turn=resolve(x,[skill.token,mc.token],{commands})
    expect(model(turn)).toEqual([{kind:'skill',id:'project:example'},{kind:'mcp',server:c.id,tool:'read'}])
    expect(turn.skills).toEqual(['project:example'])
    const guideSession={...x.s,skillPrefs:{...skillPrefs(x.s),selected:[...new Set([...skillPrefs(x.s).selected,...turn.skills])]}}
    const guidance=new GuidanceTurn({session:guideSession,catalog:discoverSkills(x.global,x.root),secrets:x.secrets})
    const prepared=guidance.prepare()
    expect(prepared.contexts.some(c=>c.text.includes('PROJECT_SELECTED_SKILL_BODY'))).toBe(true)
    expect(prepared.manual).toEqual([expect.objectContaining({id:'project:example',method:'manual'})])
    mcp.links.get(c.id).enabled.delete('read')
    expect(()=>resolve(x,[mc.token],{commands})).toThrow()
    fs.writeFileSync(projectFile,header('example','NEW REVISED SKILL BODY IS DIFFERENT AND LONGER'))
    expect(()=>resolve(x,[skill.token],{commands})).toThrow()
    const fresh=(await query(x,'example',{kind:'commands'},{commands})).items[0]
    x.s.skillPrefs.selected=['global:a','global:b','global:c']
    expect(()=>resolve(x,[fresh.token],{commands})).toThrow('最多 3')
    x.s.skillPrefs.selected=[];x.s.skillPrefs.disabled.push('project:example')
    expect(()=>resolve(x,[fresh.token],{commands})).toThrow()
  }finally{clean(x)}
})
test('stale async queries are cancelled on new request or scope switch; selected token remains after ordinary cancel',async()=>{
  const x=fixture()
  try{
    for(let i=0;i<85;i++)write(x.root,'files/file-'+i+'.txt')
    const roots=await query(x),folder=roots.items.find(r=>r.kind==='folder')
    const id=randomUUID(),p=x.refs.query(x.scope(),{requestId:id,kind:'workspace',query:'file'},options(x))
    // Search yields at a bounded interval; a second request supersedes it.
    const latest=query(x,'never-match');await expect(p).rejects.toThrow();expect((await latest).items).toEqual([])
    expect(model(resolve(x,[folder.token]))).toEqual([{kind:'folder',path:'files'}])
    const id2=randomUUID(),pending=x.refs.query(x.scope(),{requestId:id2,kind:'workspace',query:'file'},options(x))
    x.refs.cancel(x.scope(),{requestId:id2});await expect(pending).rejects.toThrow()
    expect(model(resolve(x,[folder.token]))).toEqual([{kind:'folder',path:'files'}])
    const many=await query(x,'file')
    expect(many.items.length).toBe(L.items);expect(many.truncated).toBe(true)
    const switched=query(x,'file');x.db.active='other';x.refs.reconcile(x.scope());await expect(switched).rejects.toThrow()
  }finally{clean(x)}
})
test('bounded strict renderer shape and worker-only context validation',()=>{
  const id=randomUUID()
  expect(referencePayload({text:'read',referenceTokens:[id]})).toEqual({value:{text:'read'},tokens:[id]})
  for(const wrong of ['src/a',null,[id,id],[...Array(9)].map(()=>randomUUID()),[{path:'a'}]])expect(()=>referencePayload({text:'read',referenceTokens:wrong})).toThrow()
  expect(()=>checkReferenceSend('autoSend','task',[id])).toThrow('关闭子代理')
  expect(()=>checkReferenceSend('teamSend','task',[id])).toThrow()
  expect(()=>checkReferenceSend('send',' /gitHub test',[id])).toThrow('搜索命令')
  expect(()=>checkReferenceSend('send','normal',[id])).not.toThrow()
  const wire=MARKER+'\n'+JSON.stringify([{kind:'file',path:'src/a.ts'},{kind:'skill',id:'global:example'},{kind:'mcp',server:id,tool:'read'}])
  expect(referenceContext(wire,true,true)).toBe(wire)
  expect(referenceContext(undefined,false,false)).toBe('')
  expect(()=>referenceContext(wire,false,true)).toThrow()
  expect(()=>referenceContext(wire,true,false)).toThrow()
  for(const invalid of [{kind:'file',path:'../escape'}, {kind:'file',path:'D:\\private'}, {kind:'folder',path:'.git'}, {kind:'file',path:'x/.env'}, {kind:'file',path:'x',text:'injected'}, {kind:'mcp',server:'https://private',tool:'read'}, {kind:'skill',id:'project:bad',extra:true}]){
    expect(()=>referenceContext(MARKER+'\n'+JSON.stringify([invalid]),true,true)).toThrow()
  }
  expect(()=>referenceContext(MARKER+'\n'+JSON.stringify([{kind:'file',path:'x'},{kind:'file',path:'x'}]),true,true)).toThrow()
  expect(()=>referenceContext(MARKER+'\n'+JSON.stringify([{kind:'skill',id:'project:abc'}]),true,false)).toThrow()
})

test('format references carry a checked project path, never file content or a preview grant',async()=>{
  const x=fixture()
  try{
    for(const ext of 'html htm md txt log js json yaml xml toml pdf docx pptx xlsx csv tsv png jpg jpeg webp gif bmp avif svg mmd mp3 mp4 zip 7z rar psd ai sqlite bin'.split(' ')){
      const name='matrix772.'+ext
      write(x.root,name)
      const row=(await query(x,name)).items.find(item=>item.detail===name)
      expect(row?.kind).toBe('file')
      const turn=resolve(x,[row.token])
      expect(model(turn)).toEqual([{kind:'file',path:name}])
      expect(JSON.stringify(turn)).not.toContain('PRIVATE_FILE_PAYLOAD')
    }
  }finally{clean(x)}
},30000)
