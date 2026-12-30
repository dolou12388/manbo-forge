import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'
import {searchWorkspace} from './workspace-search.mjs'

const tmp=fs.realpathSync.native(os.tmpdir())
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(tmp,'manbo-p4-search-')))
  if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('manbo-p4-search-'))
    throw Error('unexpected fixture path')
  return root
}
function clean(root){
  if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('manbo-p4-search-')||
    fs.lstatSync(root).isSymbolicLink()||fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase())
    throw Error('refuse to clean outside the generated fixture')
  fs.rmSync(root,{recursive:true,force:true})
}
function write(root,relative,text='needle\n'){
  const file=path.join(root,...relative.split('/'))
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,text)
  return file
}
const opts={mode:'text',query:'needle'}

test('Windows path guard accepts canonical normal files and exactly one missing leaf',()=>{
  const root=fixture()
  try{
    write(root,'Sub/Example.txt')
    expect(workspaceRoot(root)).toBe(root)
    expect(safePath(root,'.',{kind:'directory',allowRoot:true}).path).toBe(root)
    const actual=safePath(root,'sub\\EXAMPLE.TXT',{kind:'file'})
    expect(actual.relative.toLowerCase()).toBe('sub/example.txt')
    expect(actual.stat.nlink).toBe(1)
    expect(safePath(root,'Sub/created.txt',{kind:'file',allowMissing:true}).stat).toBeNull()
    expect(()=>safePath(root,'missing/file.txt',{allowMissing:true})).toThrow()
    expect(()=>safePath(root,'Sub',{kind:'file'})).toThrow()
    expect(()=>safePath(root,'.')).toThrow()
  }finally{clean(root)}
})
test('Windows path guard rejects traversal, UNC, ADS, protected names, device aliases and deceptive names',()=>{
  const root=fixture()
  try{
    write(root,'.gitignore','build/\n')
    expect(safePath(root,'.gitignore',{kind:'file'}).stat.isFile()).toBe(true)
    for(const p of ['../outside.txt','a/../../outside.txt','./file.txt','a//x','/absolute','\\\\host\\share\\x',
      'C:relative','C:\\file','normal.txt:stream','.git/config','.ssh/id','foo/.env.local','.npmrc',
      'x/foo.key','foo/credential.json/../x','CON','NUL.txt','COM¹.txt','LPT1 .txt','PRN.abc',
      'trailing.','trailing ','abc\u202e.txt','file\x00.txt','.manbo-stage-example']){
      expect(()=>safePath(root,p,{allowMissing:true})).toThrow()
    }
    expect(isProtectedSegment('.ENV-production')).toBe(true)
    expect(isProtectedSegment('.gitignore')).toBe(false)
  }finally{clean(root)}
})
test('actual NTFS junction and hard link cannot escape workspace file tools or search',async()=>{
  const root=fixture(),outside=fixture()
  const junction=path.join(root,'linked-dir'),hardlink=path.join(root,'linked-file.txt')
  try{
    const outsideFile=write(outside,'external.txt','outside needle\n')
    fs.symlinkSync(outside,junction,'junction')
    fs.linkSync(outsideFile,hardlink)
    expect(()=>workspaceRoot(junction)).toThrow()
    expect(()=>safePath(root,'linked-dir/external.txt')).toThrow()
    expect(()=>safePath(root,'linked-file.txt')).toThrow()
    write(root,'local.txt')
    const result=await searchWorkspace(root,opts)
    expect(result).toContain('local.txt:1:')
    expect(result).not.toContain('linked-dir/external.txt')
    expect(result).not.toContain('linked-file.txt:')
  }finally{
    if(fs.existsSync(junction))fs.unlinkSync(junction)
    if(fs.existsSync(hardlink))fs.unlinkSync(hardlink)
    clean(root);clean(outside)
  }
})
test('search respects ancestor and nested gitignore, negation, anchoring, globstars, classes and hard exclusions',async()=>{
  const root=fixture()
  try{
    write(root,'.gitignore',[
      '# comment','ignored/','*.tmp','!keep.tmp','/root-only.txt','private/**','logs/**/debug.log',
      '[ab].dat','\\#literal.txt','\\!bang.txt','node_modules/','!node_modules/visible.txt'
    ].join('\n'))
    write(root,'Good.txt','first line\nneedle found\nNEEDLE caps\n')
    for(const file of ['ignored/invisible.txt','skip.tmp','root-only.txt','private/a.txt','logs/debug.log',
      'logs/deep/debug.log','a.dat','b.dat','#literal.txt','!bang.txt','node_modules/visible.txt',
      '.git/protected','folder/.env.production','folder/secret.pem'])write(root,file)
    for(const file of ['keep.tmp','nested/root-only.txt','c.dat','logs/deep/release.log'])write(root,file)
    write(root,'nested/.gitignore','*.txt\n!root-only.txt\n!special.tmp\n')
    write(root,'nested/special.tmp')
    write(root,'nested/skip.txt')
    const found=await searchWorkspace(root,opts)
    for(const visible of ['Good.txt:2:','Good.txt:3:','keep.tmp:1:','nested/root-only.txt:1:',
      'c.dat:1:','logs/deep/release.log:1:','nested/special.tmp:1:'])expect(found).toContain(visible)
    for(const hidden of ['ignored/invisible.txt:','skip.tmp:','\nroot-only.txt:','private/a.txt:',
      'logs/debug.log:','logs/deep/debug.log:','a.dat:','b.dat:','#literal.txt:','!bang.txt:',
      'node_modules/visible.txt:','.git/protected:','.env.production:','secret.pem:','nested/skip.txt:'])expect(found).not.toContain(hidden)
    const scoped=await searchWorkspace(root,{...opts,path:'nested'})
    expect(scoped).toContain('nested/special.tmp:1:')
    expect(scoped).not.toContain('Good.txt:')
    const ignoredScope=await searchWorkspace(root,{...opts,path:'ignored'})
    expect(ignoredScope).toContain('指定范围被忽略')
    const hiddenFile=await searchWorkspace(root,{...opts,path:'root-only.txt'})
    expect(hiddenFile).toContain('指定范围被忽略')
  }finally{clean(root)}
})
test('name, full-text and regex mode: casing, line numbers, scope, strict UTF-8 and result cap',async()=>{
  const root=fixture()
  try{
    write(root,'Alpha.txt','prefix\nNeedle 001\nneedle 002\nneedle 003\n')
    write(root,'nested/Other.TXT','needle XYZ\n')
    write(root,'binary.txt',Buffer.from([0,110,101,101,100,108,101]))
    write(root,'invalid.txt',Buffer.from([0xff,0xfe,0x61]))
    write(root,'big.txt','needle'.repeat(50000))
    const name=await searchWorkspace(root,{mode:'name',query:'ALPHA'})
    expect(name).toContain('Alpha.txt')
    const caseName=await searchWorkspace(root,{mode:'name',query:'ALPHA',caseSensitive:true})
    expect(caseName).not.toContain('Alpha.txt')
    const text=await searchWorkspace(root,{...opts,caseSensitive:true})
    expect(text).not.toContain('Alpha.txt:2:')
    expect(text).toContain('Alpha.txt:3:')
    expect(text).not.toContain('binary.txt:')
    expect(text).not.toContain('invalid.txt:')
    expect(text).not.toContain('big.txt:')
    const regex=await searchWorkspace(root,{mode:'regex',query:'needle 00[12]$',path:'Alpha.txt'})
    expect(regex).toContain('Alpha.txt:2:')
    expect(regex).toContain('Alpha.txt:3:')
    expect(regex).not.toContain('Alpha.txt:4:')
    const cap=await searchWorkspace(root,{...opts,maxResults:2})
    expect(cap).toContain('搜索结果 2 条')
    expect(Buffer.byteLength(cap)).toBeLessThan(32*1024)
    await expect(searchWorkspace(root,{mode:'regex',query:'['})).rejects.toThrow()
    await expect(searchWorkspace(root,{...opts,maxResults:101})).rejects.toThrow()
  }finally{clean(root)}
})
test('leading global regex modifiers preserve case overrides and do not reinterpret literal searches',async()=>{
  const root=fixture()
  try{
    write(root,'compat.txt','Inspect\nPROJECT SKILL\nroutine\ninspect\nother\n(?i)inspect\n')
    const pattern='(?i)inspect|project skill|routine'
    const result=await searchWorkspace(root,{mode:'regex',query:pattern,caseSensitive:true})
    for(const n of [1,2,3,4,6])expect(result).toContain('compat.txt:'+n+':')
    expect(result).not.toContain('compat.txt:5:')
    const exact=await searchWorkspace(root,{mode:'regex',query:'(?im-s)(?-i)^inspect$'})
    expect(exact).toContain('compat.txt:4:');expect(exact).not.toContain('compat.txt:1:')
    const literal=await searchWorkspace(root,{mode:'text',query:'(?i)inspect'})
    expect(literal).toContain('compat.txt:6:');expect(literal).not.toContain('compat.txt:1:')
    for(const query of ['(?i)','(?x)inspect','(?i-i)inspect','(?i)['])await expect(searchWorkspace(root,{mode:'regex',query})).rejects.toThrow('正则表达式无效')
  }finally{clean(root)}
})
test('unsafe ignore file fails closed instead of searching an excluded subtree',async()=>{
  const root=fixture(),outside=fixture()
  try{
    write(root,'good.txt')
    write(root,'hidden/secret.txt')
    write(root,'malformed/secret.txt')
    write(root,'malformed/.gitignore','[[:alpha:]].txt\n')
    const external=write(outside,'outside.gitignore','secret.txt\n')
    fs.linkSync(external,path.join(root,'hidden','.gitignore'))
    const result=await searchWorkspace(root,opts)
    expect(result).toContain('good.txt:1:')
    expect(result).not.toContain('hidden/secret.txt:')
    expect(result).not.toContain('malformed/secret.txt:')
    expect(result).toContain('忽略规则不可安全读取的目录 2')
  }finally{clean(root);clean(outside)}
})
test('an already aborted search rejects before reading the workspace',async()=>{
  const root=fixture()
  try{
    const stopped=new AbortController();stopped.abort(Error('pre-aborted search'))
    await expect(searchWorkspace(root,opts,stopped.signal)).rejects.toThrow('pre-aborted search')
  }finally{clean(root)}
})

// Time-budget and in-flight cancellation assertions live in
// workspace-search.integration.mjs, executed by the desktop's Electron/V8.
// A JavaScriptCore (Bun) regexp may optimize nested repetition and finish
// normally; a correct fast no-match must not fail a watchdog test.

test('application data and rollback backup paths are blocked via synthetic APPDATA roots',()=>{
  const root=fixture()
  try{
    const roaming=path.join(root,'Roaming'),local=path.join(root,'Local')
    fs.mkdirSync(path.join(roaming,'Manbo Agent'),{recursive:true})
    fs.mkdirSync(path.join(local,'Manbo Agent Backup-123'),{recursive:true})
    const moduleUrl=new URL('./workspace-paths.mjs',import.meta.url).href
    const script=`
      const assert=(await import('node:assert/strict')).default
      const path=(await import('node:path')).default
      const {workspaceRoot,safePath}=await import(${JSON.stringify(moduleUrl)})
      const roaming=process.env.APPDATA,local=process.env.LOCALAPPDATA
      assert.throws(()=>safePath(roaming,'Manbo Agent/sessions.dat',{allowMissing:true}))
      assert.throws(()=>workspaceRoot(path.join(roaming,'Manbo Agent')))
      assert.throws(()=>safePath(local,'Manbo Agent Backup-123/sessions.dat',{allowMissing:true}))
      assert.throws(()=>workspaceRoot(path.join(local,'Manbo Agent Backup-123')))
    `
    const env={}
    for(const name of ['SystemRoot','WINDIR','Path','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH'])if(process.env[name])env[name]=process.env[name]
    Object.assign(env,{APPDATA:roaming,LOCALAPPDATA:local})
    const result=spawnSync(process.execPath,['-e',script],{cwd:root,env,encoding:'utf8',timeout:10000,windowsHide:true})
    expect(result.status).toBe(0)
    expect(result.error).toBeUndefined()
  }finally{clean(root)}
})
