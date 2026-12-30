import fs from 'node:fs'
import path from 'node:path'
import {absoluteFileName} from './external-files.mjs'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'
import {searchWorkspace} from './workspace-search.mjs'
import {applyFileChanges,readTextFile} from './file-changes.mjs'
import {runTerminal,terminalEnvironment} from './terminal-runtime.mjs'
import {gitInspect} from './git-inspect.mjs'

export const cleanEnv=terminalEnvironment
export const toolNames=['list_files','read_file','read_document','search_files','write_file','edit_file','apply_patch','git_diff','run_terminal']
export const mutatingTools=['write_file','edit_file','apply_patch','run_terminal']

// Derive only from host-owned tool state after its durable outcome.
export function workspaceFact(item,changes,terminalExit){
  if(item.name==='run_terminal'){
    if(item.status==='已移交后台')return 'detached'
    if(item.phase==='completed'&&item.status==='已完成')return 'commandOk'
    if(item.status==='未成功'&&(item.phase==='completed'||(item.phase==='failed'&&Number.isInteger(terminalExit)&&terminalExit!==0)))return 'commandFailed'
    return 'blocked'
  }
  if(!['write_file','edit_file','apply_patch'].includes(item.name))return
  if(item.phase!=='completed')return 'blocked'
  if(!item.changeId)return // identical content
  const change=changes?.find(c=>c.id===item.changeId)
  if(change?.state!=='applied'||!change.files?.length)return 'blocked'
  const docs=change.files.filter(f=>/\.(?:md|mdx|markdown|txt|rst|tex|adoc|bib)$/i.test(f.path)).length
  return docs===0?'other':docs===change.files.length?'document':'mixed'
}

export async function execute(workspace,name,args,ask,signal,hooks={}){
  signal.throwIfAborted()
  if(!args||typeof args!=='object'||Array.isArray(args))throw Error('工具参数无效')
  let root=workspaceRoot(workspace)
  const access=hooks.fileAccess
  if(access){access.validate();if(access.root!==root)throw Error('本次文件访问授权与当前工作区不匹配')}
  if(access&&absoluteFileName(args.path)&&['list_files','search_files'].includes(name)){
    const route=access.route(args.path);root=route.drive;args={...args,path:route.path}
  }
  if(name==='list_files'){
    const dir=safePath(root,args.path||'.',{kind:'directory',allowRoot:true})
    const results=[]
    // Bound directory scan and never present protected aliases or hardlinks.
    const handle=fs.opendirSync(dir.path)
    let count=0,truncated=false
    try{
      for(let entry;(entry=handle.readSync());){
        if(++count>2000||results.length>=250){truncated=true;break}
        if(isProtectedSegment(entry.name)||entry.name.toLowerCase()==='node_modules'||entry.isSymbolicLink())continue
        try{
          const rel=dir.relative==='.'?entry.name:dir.relative+'/'+entry.name
          const item=safePath(root,rel)
          results.push(item.relative.split('/').at(-1)+(item.stat.isDirectory()?'/':''))
        }catch{/* inaccessible or unsafe item omitted */}
      }
    }finally{handle.closeSync()}
    return (results.join('\n')||'(empty)')+(truncated?'\n[目录列表已截断]':'')
  }
  if(name==='read_file')return readTextFile(root,args.path,args.startLine,args.endLine,hooks.observedFiles,access)
  if(name==='read_document'){if(!hooks.readDocument)throw Error('本轮未授权工作区文档读取');return hooks.readDocument(args,signal,access)}
  if(name==='search_files'){const value=await searchWorkspace(root,args,signal,access?()=>access.validate():undefined);access?.validate();return value}
  if(name==='git_diff')return gitInspect(root,args,signal)
  if(['write_file','edit_file','apply_patch'].includes(name)){
    const result=await applyFileChanges(root,name,args,ask,signal,hooks)
    return result.text
  }
  if(name==='run_terminal')return runTerminal(root,args,ask,signal,{onOutput:hooks.onOutput,beforeEffects:hooks.beforeEffects,verificationIntent:hooks.verificationIntent,fileAccess:access,lifecycle:hooks.terminalLifecycle})
  throw Error('未知工具')
}
