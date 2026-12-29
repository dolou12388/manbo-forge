import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {gitInspect} from './git-inspect.mjs'
import {terminalEnvironment} from './terminal-runtime.mjs'

const dirs=[]
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const sig=()=>new AbortController().signal
function git(root,args){
  const out=spawnSync('git.exe',['-c','core.fsmonitor=false','-c','core.hooksPath=NUL','-c','user.name=P4 Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-C',root,...args],{
    encoding:'utf8',windowsHide:true,env:{...terminalEnvironment(),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'},stdio:['ignore','pipe','pipe']
  })
  if(out.status!==0)throw Error('fixture Git failed: '+args[0]+' '+out.stderr)
  return out.stdout
}
function fixture(){
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-p4-git-')))
  dirs.push(root)
  git(root,['init','--quiet'])
  fs.mkdirSync(path.join(root,'scope'))
  fs.mkdirSync(path.join(root,'outside'))
  for(const [name,content] of Object.entries({'scope/a.txt':'OLD-A\n','scope/.env':'SECRET-OLD\n','scope/links.txt':'LINK-OLD\n','outside/b.txt':'OUTSIDE-OLD\n'}))
    fs.writeFileSync(path.join(root,name),content)
  git(root,['add','.']);git(root,['commit','--no-verify','--quiet','-m','fixture'])
  return root
}
afterEach(()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  for(const root of dirs.splice(0)){
    if(path.dirname(root).toLowerCase()!==base.toLowerCase()||!path.basename(root).startsWith('manbo-p4-git-'))throw Error('test cleanup outside fixture')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
test('Git real repo: restrict parent-root paths, skip protected and hardlink paths, no index mutation',async()=>{
  const root=fixture(),scope=path.join(root,'scope')
  fs.writeFileSync(path.join(scope,'a.txt'),'NEW-A\n')
  fs.writeFileSync(path.join(scope,'.env'),'SECRET-NEW\n')
  fs.writeFileSync(path.join(root,'outside/b.txt'),'OUTSIDE-NEW\n')
  fs.writeFileSync(path.join(scope,'new.txt'),'UNTRACKED-CONTENT\n')
  fs.writeFileSync(path.join(scope,'links.txt'),'LINK-NEW\n')
  fs.linkSync(path.join(scope,'links.txt'),path.join(scope,'hard-alias.txt'))
  const before=hash(path.join(root,'.git','index'))
  const result=await gitInspect(scope,{},sig())
  expect(result).toContain('NEW-A');expect(result).toContain('OLD-A')
  expect(result).toContain('new.txt')
  expect(result).not.toContain('UNTRACKED-CONTENT')
  expect(result).not.toContain('SECRET-NEW')
  expect(result).not.toContain('.env')
  expect(result).not.toContain('LINK-NEW')
  expect(result).not.toContain('hard-alias.txt')
  expect(result).not.toContain('OUTSIDE-NEW')
  expect(result).not.toContain('outside/b.txt')
  expect(hash(path.join(root,'.git','index'))).toBe(before)
},10000)
test('Git staged and unstaged diffs separate, exact path, external diff disabled',async()=>{
  const root=fixture(),scope=path.join(root,'scope')
  fs.writeFileSync(path.join(scope,'a.txt'),'STAGED-TEXT\n')
  git(root,['add','scope/a.txt'])
  fs.writeFileSync(path.join(scope,'a.txt'),'WORKTREE-TEXT\n')
  fs.writeFileSync(path.join(root,'outside/b.txt'),'OUTSIDE-NEW\n')
  // Any accidental invocation is confined to a synthetic marker in this repo.
  git(root,['config','diff.external','cmd.exe /c echo UNSAFE-EXTERNAL-DIFF'])
  const before=hash(path.join(root,'.git','index'))
  const staged=await gitInspect(scope,{path:'a.txt',staged:true},sig())
  expect(staged).toContain('STAGED-TEXT');expect(staged).toContain('OLD-A')
  expect(staged).not.toContain('WORKTREE-TEXT')
  expect(staged).not.toContain('UNSAFE-EXTERNAL-DIFF')
  const unstaged=await gitInspect(root,{path:'scope/a.txt'},sig())
  expect(unstaged).toContain('WORKTREE-TEXT');expect(unstaged).toContain('STAGED-TEXT')
  expect(unstaged).not.toContain('OUTSIDE-NEW')
  expect(hash(path.join(root,'.git','index'))).toBe(before)
},10000)
test('Git guarded paths and cancellation fail closed',async()=>{
  const root=fixture()
  await expect(gitInspect(root,{path:'scope/.env'},sig())).rejects.toThrow()
  await expect(gitInspect(root,{path:'..'},sig())).rejects.toThrow()
  const controller=new AbortController();controller.abort()
  await expect(gitInspect(root,{},controller.signal)).rejects.toThrow()
},10000)


test('Git refuses configured external clean/process filters before status or diff',async()=>{
  const root=fixture(),scope=path.join(root,'scope')
  fs.writeFileSync(path.join(root,'.gitattributes'),'scope/a.txt filter=unsafe\n')
  git(root,['config','filter.unsafe.clean','cmd.exe /c echo UNSAFE-CLEAN > clean-marker.txt'])
  fs.writeFileSync(path.join(scope,'a.txt'),'CHANGED\n')
  const before=hash(path.join(root,'.git','index'))
  await expect(gitInspect(root,{},sig())).rejects.toThrow(/外部文件过滤器/)
  expect(fs.existsSync(path.join(root,'clean-marker.txt'))).toBe(false)
  expect(hash(path.join(root,'.git','index'))).toBe(before)
},10000)

test('real non-repository reports a typed host issue; other Git failures do not',async()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.mkdtempSync(path.join(base,'manbo-p4-git-'))
  dirs.push(root)
  const noRepo=await gitInspect(root,{},sig()).catch(e=>e)
  expect(noRepo).toBeInstanceOf(Error)
  expect(noRepo.code).toBe('FORGE_GIT_NO_REPOSITORY')
  git(root,['init','--quiet'])
  fs.writeFileSync(path.join(root,'.git','config'),'[invalid')
  const broken=await gitInspect(root,{},sig()).catch(e=>e)
  expect(broken).toBeInstanceOf(Error)
  expect(broken.code).not.toBe('FORGE_GIT_NO_REPOSITORY')
},10000)
