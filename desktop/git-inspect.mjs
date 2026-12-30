import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'
import {terminalEnvironment} from './terminal-runtime.mjs'

const statusBytes=512*1024
const diffBytes=96*1024
const maxPaths=80
const displayChars=24000
const timeoutMs=10000

const inside=(root,file)=>{
  const rel=path.relative(root,file)
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}

// Resolve Git only from configured absolute PATH directories, not from the
// workspace/current directory, and launch its canonical .exe without a shell.
export const privateGitRoot='D:\\App\\Manbo Forge Git\\2.56.1.2'
export function portableExecutable(dir){
  const exe=path.join(dir,'cmd','git.exe')
  if(fs.realpathSync.native(exe).toLowerCase()!==exe.toLowerCase()||
    createHash('sha256').update(fs.readFileSync(exe)).digest('hex')!=='eb67dcd0f977339831558d5cbd0e8896c3b3b78eef50f707df403830e2c6e696')throw Error('便携 Git 校验失败')
  return exe
}
export function gitExecutable(root){
  const env=terminalEnvironment()
  for(const raw of (env.Path||'').split(path.delimiter)){
    const dir=raw.replace(/^"|"$/g,'')
    if(!path.isAbsolute(dir))continue
    try{
      const candidate=path.join(dir,'git.exe')
      const file=fs.realpathSync.native(candidate)
      if(inside(root,file)||!fs.statSync(file).isFile())continue
      return file
    }catch{}
  }
  if(!inside(root,privateGitRoot))try{return portableExecutable(privateGitRoot)}catch{}
  throw Error('未找到可用的 Git，请在项目中重新启用协同')
}

export function gitEnv(){
  return {...terminalEnvironment(),
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_ATTR_NOSYSTEM:'1',
    GIT_CONFIG_COUNT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',
    GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'',GIT_PROTOCOL_FROM_USER:'0',GIT_PAGER:'cat',
  }
}
const safety=['--no-pager','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-c','core.preloadIndex=false','-c','color.ui=false','-c','core.quotepath=false','-c','diff.external=','-c','submodule.recurse=false','-c','fetch.recurseSubmodules=false']
const literal=p=>':(literal)'+p
// Exclude protected segments before status, not just when returning results.
// Replaced paths are still checked independently by the shared guard.
const protectedGlobs=['.git','.ssh','.gnupg','.aws','.azure','.kube','.npmrc','.pypirc','.netrc','.dockercfg','credentials','credentials.json','id_rsa','id_dsa','id_ecdsa','id_ed25519','.env*','.manbo','.manbo-*','*.pem','*.key','*.pfx','*.p12','*.ppk','*.kdbx']
const excludes=protectedGlobs.flatMap(p=>[':(exclude,glob,icase)**/'+p,':(exclude,glob,icase)**/'+p+'/**'])

function command(exe,root,args,signal,limit,probe=false){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason||Error('已取消'));return}
    let child,settled=false,bytes=0,parts=[],overflow=false,timer,stopped=''
    const finish=(err,value)=>{
      if(settled)return
      settled=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if(err)reject(err);else resolve(value)
    }
    const stop=reason=>{
      if(settled||stopped)return
      stopped=reason
      try{if(child?.exitCode===null&&child?.signalCode===null)child.kill()}catch{}
      finish(Error(reason))
    }
    const abort=()=>stop('已取消 Git 检查')
    // Only the root probe needs this fixed diagnostic. Do not expose or retain
    // arbitrary Git stderr (paths/config may be private). A broken repo, unsafe
    // ownership, missing executable, timeout and oversized output remain errors.
    let diagnostic=''
    try{child=spawn(exe,[...safety,'-C',root,...args],{cwd:root,env:probe?{...gitEnv(),LC_ALL:'C',LANGUAGE:'C'}:gitEnv(),windowsHide:true,stdio:['ignore','pipe',probe?'pipe':'ignore']})}
    catch{finish(Error('无法启动 Git'));return}
    if(probe)child.stderr.on('data',chunk=>{
      if(diagnostic!==null)diagnostic=diagnostic.length+chunk.length<=256?diagnostic+chunk.toString('latin1'):null
    })
    child.stdout.on('data',chunk=>{
      if(settled)return
      const remain=limit-bytes
      if(chunk.length>remain){
        if(remain>0)parts.push(chunk.subarray(0,remain))
        bytes=limit;overflow=true
        // Stop reading oversized metadata/output instead of allowing an
        // unbounded buffer. The caller never interprets partial status.
        try{if(child.exitCode===null&&child.signalCode===null)child.kill()}catch{}
        finish(null,{code:null,buffer:Buffer.concat(parts),overflow:true})
      }else{parts.push(chunk);bytes+=chunk.length}
    })
    child.once('error',()=>finish(Error('无法启动 Git')))
    child.once('close',code=>finish(null,{code,buffer:Buffer.concat(parts),overflow,noRepo:probe&&!bytes&&code===128&&diagnostic?.trimEnd()==='fatal: not a git repository (or any of the parent directories): .git'}))
    timer=setTimeout(()=>stop('Git 检查超时；请缩小目录范围'),timeoutMs)
    signal?.addEventListener('abort',abort,{once:true})
    if(signal?.aborted)abort()
  })
}
function utf8(buffer){
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer)}
  catch{throw Error('Git 返回无法安全解码的路径；请缩小范围')}
}
function safeRepoRelative(root,repo,raw,selection){
  if(!raw||path.isAbsolute(raw)||/[\x00-\x1f\x7f\\]/.test(raw))return null
  if(raw.split('/').some(s=>!s||s==='.'||s==='..'||isProtectedSegment(s)))return null
  const full=path.resolve(repo,...raw.split('/'))
  if(!inside(root,full)||!inside(selection.path,full))return null
  if(selection.stat?.isFile()&&full.toLowerCase()!==selection.path.toLowerCase())return null
  const relative=path.relative(root,full).split(path.sep).join('/')
  try{
    const result=safePath(root,relative,{kind:'file',allowMissing:true})
    if(result.stat&&!result.stat.isFile())return null
    return result
  }catch{return null}
}
function parseStatus(buffer,root,repo,selection){
  if(!buffer.length)return {items:[],excluded:0}
  const raw=utf8(buffer)
  if(!raw.endsWith('\0'))throw Error('Git 状态输出不完整，未展示部分结果')
  const entries=raw.slice(0,-1).split('\0')
  const items=[];let excluded=0
  for(let i=0;i<entries.length;i++){
    const entry=entries[i],status=entry.slice(0,2)
    if(!/^[ MADRCU?!T]{2}$/.test(status)||entry[2]!==' ')throw Error('Git 状态格式异常')
    // --no-renames is used; if Git still emits R/C entries, skip both paths.
    if(/[RC]/.test(status)){i++;excluded++;continue}
    const safe=safeRepoRelative(root,repo,entry.slice(3),selection)
    if(!safe){excluded++;continue}
    items.push({status,path:safe.relative})
  }
  return {items,excluded}
}
function truncateText(value,limit){return value.length<=limit?value:value.slice(0,limit)+'\n[输出已截断；请缩小范围]'}
function sanitizeDiff(buffer){
  // Diff data can contain invalid UTF-8/binary or ANSI control sequences.
  // Git normally labels binary changes; replace nonprinting controls.
  return buffer.toString('utf8').replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'�')
}

/** Read-only workspace-scoped Git status and tracked diff.
 * Untracked files are listed without reading their contents.
 * Paths blocked by the workspace guard, links, inaccessible/deleted-parent
 * paths, and submodules are omitted. No external diff/textconv, index refresh,
 * lazy fetch, shell invocation, or Git mutations.
 */
export async function gitInspect(workspace,args={},signal){
  signal?.throwIfAborted()
  if(!args||typeof args!=='object'||(args.staged!==undefined&&typeof args.staged!=='boolean'))throw Error('Git 参数无效')
  const root=workspaceRoot(workspace)
  const selection=safePath(root,args.path??'.',{kind:'any',allowRoot:true,allowMissing:true})
  const selectedPath=selection.relative==='.'?'.':selection.relative
  const exe=gitExecutable(root)
  const top=await command(exe,root,['rev-parse','--show-toplevel'],signal,8192,true)
  if(top.noRepo)throw Object.assign(Error('当前工作区不在 Git 仓库内，无法取得 Git 差异'),{code:'FORGE_GIT_NO_REPOSITORY'})
  if(top.code!==0||top.overflow)throw Error('当前工作区不在可用的 Git 仓库中')
  const topRaw=utf8(top.buffer).trimEnd()
  let repo
  try{repo=fs.realpathSync.native(topRaw)}
  catch{throw Error('无法验证 Git 仓库根目录')}
  if(!inside(repo,root))throw Error('Git 仓库根目录与工作区不匹配')
  // Git can run user-defined clean/process/smudge commands while calculating
  // worktree diffs, even without external diff/textconv. Fail closed rather
  // than execute repo-controlled transformations or return a misleading diff.
  const filters=await command(exe,root,['config','--includes','--name-only','--get-regexp','^filter\\..*\\.(clean|smudge|process)$'],signal,8192)
  if(filters.overflow||filters.code===0)throw Error('仓库配置了外部文件过滤器；为保证只读安全，本工具不运行该仓库的 Git 状态或差异')
  if(filters.code!==1)throw Error('无法安全检查 Git 过滤器配置，未执行状态或差异')
  const state=await command(exe,root,['status','--porcelain=v1','-z','--untracked-files=all','--no-renames','--ignore-submodules=all','--',literal(selectedPath),...excludes],signal,statusBytes)
  if(state.overflow)throw Error('Git 状态超过读取上限；请指定更小的路径范围')
  if(state.code!==0)throw Error('Git 状态读取失败（未修改仓库）')
  const {items,excluded}=parseStatus(state.buffer,root,repo,selection)
  const shown=items.slice(0,maxPaths)
  const header=['Git 只读检查 · '+(args.staged?'暂存区差异':'工作区未暂存差异'),
    '范围: '+selectedPath,
    '状态（左列暂存区 / 右列工作区；?? 未跟踪）',
    ...(shown.length?shown.map(item=>item.status+' '+item.path):['（无可显示变更）'])]
  if(excluded)header.push('已省略 '+excluded+' 项受保护、链接、不可安全访问或不在范围内的路径。')
  if(items.length>shown.length)header.push('仅显示前 '+shown.length+' 项；请缩小范围查看其余路径。')
  const candidates=shown.filter(item=>item.status!=='??'&&item.status!=='!!'&&(args.staged?item.status[0]!==' ':item.status[1]!==' '))
  if(!candidates.length)return truncateText(header.join('\n')+'\n\n无可显示的所选 Git 差异（未跟踪文件只列名称）。',displayChars)
  // Check each path again immediately before asking Git to read it. No
  // arbitrary pathspec from model, no external diff drivers or textconv.
  const verified=[];let argumentChars=0
  for(const item of candidates){
    try{
      safePath(root,item.path,{kind:'file',allowMissing:true})
      const spec=literal(item.path)
      argumentChars+=spec.length+4
      if(argumentChars>15000){header.push('差异路径参数超过安全上限；请缩小范围。');break}
      verified.push(spec)
    }catch{}
  }
  if(!verified.length)return truncateText(header.join('\n')+'\n\n路径已变更，未读取差异。',displayChars)
  const diffArgs=['diff','--no-ext-diff','--no-textconv','--no-color','--no-renames','--ignore-submodules=all','--unified=3']
  if(args.staged)diffArgs.push('--cached')
  diffArgs.push('--',...verified)
  const patch=await command(exe,root,diffArgs,signal,diffBytes)
  if(!patch.overflow&&patch.code!==0)throw Error('Git 差异读取失败（未修改仓库）')
  let detail=sanitizeDiff(patch.buffer)
  if(patch.overflow)detail+='\n[Git 差异超过读取上限，已截断]'
  return truncateText(header.join('\n')+'\n\n差异:\n'+(detail||'（无文本差异）'),displayChars)
}
