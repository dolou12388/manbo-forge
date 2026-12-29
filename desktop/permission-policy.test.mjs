import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {permissionScope,samePermissionScope,permissionDecision} from './permission-policy.mjs'

const dirs=[]
function rootFixture(){
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-permission-')))
  dirs.push(root);return root
}
afterEach(()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  for(const root of dirs.splice(0)){
    if(path.dirname(root).toLowerCase()!==base.toLowerCase()||!path.basename(root).startsWith('manbo-permission-'))throw Error('cleanup outside fixture')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
function fixture(){
  const root=rootFixture()
  const session={id:'session-a',projectId:'project-a',root}
  const db={profile:'user-101',active:session.id,sessions:[session],projects:[{id:'project-a',root}]}
  fs.mkdirSync(path.join(root,'src'));fs.mkdirSync(path.join(root,'config'));fs.mkdirSync(path.join(root,'scripts'));fs.mkdirSync(path.join(root,'.github'));fs.mkdirSync(path.join(root,'.github','workflows'))
  fs.writeFileSync(path.join(root,'notes.txt'),'original')
  fs.writeFileSync(path.join(root,'src','example.ts'),'const original=1')
  const scope=permissionScope(db,session);if(!scope)throw Error('fixture scope unavailable')
  return {root,session,db,scope,grant:{...scope}}
}
function file(title,extra={}){
  return {kind:'file',title,detail:'--- previous\n+++ next\n-old\n+new',create:false,delete:false,transaction:{id:randomUUID(),index:1,total:1,undo:false},...extra}
}
function shell(root,detail,extra={}){
  return {kind:'shell',title:'Windows PowerShell',detail,cwd:root,timeoutSeconds:60,risk:'fixture',...extra}
}
const decide=(f,info,extra={})=>permissionDecision({grant:f.grant,scope:f.scope,info,...extra})
const isManual=(f,info,extra={})=>expect(decide(f,info,extra).auto).toBe(false)

test('scope is canonical active profile/project/session only; mismatches return null',()=>{
  const f=fixture()
  expect(f.scope).toEqual({profile:'user-101',projectId:'project-a',sessionId:'session-a',root:f.root})
  expect(samePermissionScope(f.grant,f.scope)).toBe(true)
  expect(permissionScope({...f.db,profile:'none'},f.session)).toBeNull()
  expect(permissionScope({...f.db,active:'other-session'},f.session)).toBeNull()
  expect(permissionScope({...f.db,projects:[]},f.session)).toBeNull()
  expect(permissionScope({...f.db,projects:[...f.db.projects,...f.db.projects]},f.session)).toBeNull()
  expect(permissionScope({...f.db,projects:[{id:'project-a',root:f.root,profile:'user-other'}]},f.session)).toBeNull()
  expect(permissionScope({...f.db,sessions:[]},f.session)).toBeNull()
  expect(permissionScope(f.db,{...f.session,projectId:'wrong'})).toBeNull()
  expect(permissionScope(f.db,{...f.session,root:''})).toBeNull()
  expect(permissionScope(f.db,{...f.session,archived:true})).toBeNull()
  expect(permissionScope({...f.db,sessions:[{...f.session,archived:true}]},f.session)).toBeNull()
  expect(permissionScope({...f.db,projects:[{...f.db.projects[0],archived:true}]},f.session)).toBeNull()
  const other=rootFixture()
  expect(permissionScope({...f.db,projects:[{id:'project-a',root:other}]},f.session)).toBeNull()
  expect(permissionScope({...f.db,projects:[{id:'project-a',root:path.parse(f.root).root}],active:'b',sessions:[{id:'b',projectId:'project-a',root:path.parse(f.root).root}]},{id:'b',projectId:'project-a',root:path.parse(f.root).root})).toBeNull()
})
test('default never auto, explicit full scope must match every identity; local undo manual',()=>{
  const f=fixture(),info=file('notes.txt')
  isManual(f,info,{grant:null})
  isManual(f,info,{scope:null})
  for(const mismatch of [
    {profile:'user-202'},{projectId:'project-b'},{sessionId:'session-b'},{root:rootFixture()},
    {root:''},{root:f.root+'\\..'},
  ]){const grant={...f.grant,...mismatch};expect(samePermissionScope(grant,f.scope)).toBe(false);isManual(f,info,{grant})}
  isManual(f,info,{localOnly:true})
  isManual(f,{kind:'unknown'})
  expect(decide(f,info).auto).toBe(true)
})
test('ordinary exact project-relative existing/create source and text approvals auto; status and metadata must agree',()=>{
  const f=fixture()
  expect(decide(f,file('notes.txt')).auto).toBe(true)
  expect(decide(f,file('src/example.ts')).auto).toBe(true)
  expect(decide(f,file('src/new.ts',{create:true})).auto).toBe(true)
  expect(decide(f,file('new.md',{create:true})).auto).toBe(true)
  isManual(f,file('notes.txt',{create:true}))
  isManual(f,file('missing.txt'))
  isManual(f,file('missing-parent/new.txt',{create:true}))
  isManual(f,file('notes.txt',{transaction:null}))
  isManual(f,file('notes.txt',{transaction:{id:'fake',index:1,total:1,undo:false}}))
  isManual(f,file('notes.txt',{transaction:{id:randomUUID(),index:2,total:1,undo:false}}))
  isManual(f,file('notes.txt',{transaction:{id:randomUUID(),index:1,total:9,undo:false}}))
  isManual(f,file('notes.txt',{transaction:{id:randomUUID(),index:1,total:1,undo:true}}))
  isManual(f,file('notes.txt',{delete:true}))
  isManual(f,file('notes.txt',{delete:undefined}))
  isManual(f,file('notes.txt',{create:undefined}))
  isManual(f,file('notes.txt',{detail:''}))
})
test('full access includes project root code, dependency metadata and regular config',()=>{
  const f=fixture()
  for(const name of ['package.json','test.cjs','config/intent.txt','scripts/run.js','src/config.json','fixture.yaml','unclassified.js','package-lock.json','bun.lock','requirements.txt','CMakeLists.txt','src/setup.ts','src/manifest.md','.gitignore']){
    const op=file(name,{create:true})
    expect(decide(f,op).auto).toBe(true)
    isManual(f,op,{grant:null})
  }
})
test('credential, CI, policy, executable and protected paths still require confirmation',()=>{
  const f=fixture()
  for(const name of [
    '.env','.github/workflows/test.yml','src/admin.ps1','src/main.kts','src/security-policy.ts','src/secret.txt',
    'fixture.exe','credentials.json','certificate.pem','AGENTS.md','.npmrc','deploy.js','auth.json',
    '../outside.txt','C:\\outside.txt','notes.txt:stream','\\\\server\\share\\escape.txt','CON.txt','notes.txt.',
  ])isManual(f,file(name,{create:true}))
  isManual(f,file('src/example.ts',{detail:'--- previous\n+++ next\n+#!/usr/bin/env node\n+console.log("x")'}))
})
test('path junction and hardlink cannot enter auto file or shell policy',()=>{
  const f=fixture(),outside=rootFixture()
  fs.writeFileSync(path.join(outside,'outside.txt'),'outside')
  fs.symlinkSync(outside,path.join(f.root,'junction'),'junction')
  fs.linkSync(path.join(f.root,'notes.txt'),path.join(f.root,'alias.txt'))
  isManual(f,file('alias.txt'))
  isManual(f,file('junction/outside.txt'))
  isManual(f,file('junction/new.txt',{create:true}))
  isManual(f,shell(path.join(f.root,'junction'),'Get-Location'))
  const junction=path.join(f.root,'junction')
  const session={id:'j',projectId:'p',root:junction}
  expect(permissionScope({profile:'user-101',active:'j',sessions:[session],projects:[{id:'p',root:junction}]},session)).toBeNull()
  fs.unlinkSync(junction)
})
test('strict harmless terminal grammar and valid cwd accepted; everything else manual',()=>{
  const f=fixture()
  for(const command of ['Get-Location','get-location',"Write-Output 'hello 123'","Write-Output '你好 123'","Write-Output ''"])
    expect(decide(f,shell(f.root,command)).auto).toBe(true)
  expect(decide(f,shell(f.root,'npm test | Out-File report.txt')).reason).toContain('管道')
  expect(decide(f,shell(f.root,'npm test; npm run build')).reason).toContain('分隔符')
  expect(decide(f,shell(f.root,'Write-Output $env:KEY')).reason).toContain('变量')
  expect(decide(f,shell(path.join(f.root,'src'),'Get-Location')).auto).toBe(true)
  for(const command of [
    'pwd','Get-Location -Verbose','Get-Location;whoami','Get-Location | Out-File bad.txt','Get-Location > bad.txt',
    'Get-Location\n','Get-Location\r\nWrite-Output bad',' Get-Location','Get-Location ',
    "Write-Output 'safe'; Remove-Item -Recurse .","Write-Output 'a|b'","Write-Output 'a;b'","Write-Output '$env:HOME'",
    'Write-Output "$env:PATH"',"Write-Output '$(Get-Content .env)'","Write-Output 'x"+String.fromCharCode(96)+"ny'","Write-Output 'abc''def'",
    "Write-Output 'abc’def'","Write-Output 'abcʼdef'","Write-Output 'a&b'","Write-Output 'a>b'","Write-Output 'a*b'",
    "Write-Output 'a' + 'b'","Write-Output ('x')",'Get-Content -LiteralPath .env','Get-ChildItem -LiteralPath .',
    'Invoke-WebRequest https://example.invalid','git status','powershell.exe -Command Get-Location','& Get-Location',
    'Remove-Item x','Set-Content x y','cd ..',
  ])isManual(f,shell(f.root,command))
  for(const cwd of [rootFixture(),path.join(f.root,'missing'),f.root+'\\src\\..','..','C:\\','\\\\server\\share'])isManual(f,shell(cwd,'Get-Location'))
  isManual(f,shell(f.root,'Get-Location',{timeoutSeconds:0}))
  isManual(f,shell(f.root,'Get-Location',{timeoutSeconds:999}))
  isManual(f,shell(f.root,'Get-Location'),{localOnly:true})
})
test('grant cannot survive deleted project root',()=>{
  const f=fixture()
  const other=rootFixture()
  const relocated=path.join(other,'relocated')
  fs.renameSync(f.root,relocated)
  dirs.splice(dirs.indexOf(f.root),1)
  isManual(f,file('notes.txt'))
  expect(permissionScope(f.db,f.session)).toBeNull()
})

test('foreground and managed development commands use identical grants, timeouts and safety checks',()=>{
  const f=fixture()
  const manifest=path.join(f.root,'package.json')
  fs.writeFileSync(manifest,JSON.stringify({scripts:{test:'node test.cjs',build:'vite build'}}))
  fs.writeFileSync(path.join(f.root,'test.cjs'),'console.log(42)')
  for(const cmd of ['npm.cmd test','npm run build','mkdir docs','New-Item -ItemType Directory -Path docs','npm install --ignore-scripts lodash','Start-Sleep -Seconds 1; Write-Output \'done\'','cargo test','go test ./...']){
    for(const managedTerminal of [true,false]){
      const op=shell(f.root,cmd,{managedTerminal,timeoutSeconds:managedTerminal?130:60})
      expect(decide(f,op).auto).toBe(true)
      isManual(f,op,{grant:null})
    }
  }
  for(const cmd of ['npm publish','npm install -g lodash','npm install --ignore-scripts ../bad','npm install --ignore-scripts https://example.invalid','npm run deploy','npm test; rm x','npm test | echo hello','npm test > out','npm test\nwhoami','mkdir ../oops','mkdir .ssh','mkdir -Force','git push','Write-Output $env:KEY'])isManual(f,shell(f.root,cmd,{managedTerminal:true}))
  isManual(f,shell(f.root,'npm test',{managedTerminal:true,timeoutSeconds:1801}))
  for(const scripts of [{test:'npm publish'},{pretest:'rm x',test:'node test.cjs'},{test:'node test.cjs && echo secret'},{test:'node ../test.cjs'},{test:'node deploy.js'},{test:'node missing.js'},{test:'node test.cjs',posttest:'git push'}]){
    fs.writeFileSync(manifest,JSON.stringify({scripts}))
    isManual(f,shell(f.root,'npm test'))
  }
})
