import fs from 'node:fs'
import path from 'node:path'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'
import {searchWorkspace} from './workspace-search.mjs'
import {applyFileChanges,readTextFile} from './file-changes.mjs'
import {runTerminal,terminalEnvironment} from './terminal-runtime.mjs'
import {gitInspect} from './git-inspect.mjs'

export const cleanEnv=terminalEnvironment
export const toolNames=['list_files','read_file','search_files','write_file','edit_file','apply_patch','git_diff','run_terminal']
export const mutatingTools=['write_file','edit_file','apply_patch','run_terminal']

export async function execute(workspace,name,args,ask,signal,hooks={}){
  signal.throwIfAborted()
  if(!args||typeof args!=='object'||Array.isArray(args))throw Error('工具参数无效')
  const root=workspaceRoot(workspace)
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
  if(name==='read_file')return readTextFile(root,args.path,args.startLine,args.endLine)
  if(name==='search_files')return searchWorkspace(root,args,signal)
  if(name==='git_diff')return gitInspect(root,args,signal)
  if(['write_file','edit_file','apply_patch'].includes(name)){
    const result=await applyFileChanges(root,name,args,ask,signal,hooks)
    return result.text
  }
  if(name==='run_terminal')return runTerminal(root,args,ask,signal,{onOutput:hooks.onOutput})
  throw Error('未知工具')
}
