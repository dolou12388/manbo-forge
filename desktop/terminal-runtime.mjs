import path from 'node:path'
import {prepareVerification,consumeVerification,verificationProof} from './verification-check.mjs'
import {lstatSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {absoluteFileName} from './external-files.mjs'
import {workspaceRoot,safePath} from './workspace-paths.mjs'
import {runContainedTerminal} from './terminal-job.mjs'

import {managedTerminalMaximum} from './terminal-turn-deadline.mjs'
const maxCommand=8000
export const terminalOutputLimit=16000
const defaultTimeout=60
const maxTimeout=120
const system=()=>path.join(process.env.SystemRoot||process.env.WINDIR||'C:\\Windows','System32')
const allowedEnv=['SystemRoot','WINDIR','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','Path','PATHEXT','ProgramFiles','ProgramFiles(x86)','ProgramData','ComSpec','HOMEDRIVE','HOMEPATH']

// Explicit allowlist, no Manbo key, refresh credential, or arbitrary environment variables.
export function terminalEnvironment(){
  const env={}
  for(const name of allowedEnv){
    const value=process.env[name]??Object.entries(process.env).find(([k])=>k.toLowerCase()===name.toLowerCase())?.[1]
    if(value!==undefined)env[name]=value
  }
  return env
}

function riskDescription(command){
  const risks=[]
  if(/\b(remove-item|clear-content|format-volume|diskpart|robocopy|erase|del|rmdir|rd|rm|git\s+(reset|clean|checkout|restore|push))\b/i.test(command))risks.push('可能删除、覆盖文件或改变 Git 状态')
  if(/\b(invoke-webrequest|invoke-restmethod|irm|iwr|curl(?:\.exe)?|wget|ssh|scp|ftp|npm\s+install|pip\s+install|winget)\b/i.test(command))risks.push('可能进行网络通信或安装')
  if(/\b(start-process|stop-process|taskkill|schtasks|reg(?:\.exe)?|regedit|set-executionpolicy|invoke-expression|iex|runas)\b/i.test(command))risks.push('可能启动/停止进程或修改系统配置')
  const caution='以当前 Windows 用户权限执行，不是操作系统沙箱；命令可能访问工作区外文件或网络。停止/超时不会自动撤销已发生的副作用。'
  return risks.length?'风险提示：'+risks.join('；')+'。'+caution:caution
}

function validate(args,limit=maxTimeout){
  if(!args||typeof args.command!=='string'||!args.command.trim()||args.command.length>maxCommand||/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(args.command))throw Error('命令为空、过长或包含不允许的控制字符')
  const timeoutSeconds=args.timeoutSeconds??defaultTimeout
  if(!Number.isInteger(timeoutSeconds)||timeoutSeconds<1||timeoutSeconds>limit)throw Error('超时时间必须为 1–'+limit+' 秒的整数')
  const cwd=args.cwd??'.'
  if(typeof cwd!=='string'||!cwd)throw Error('工作目录必须是有效相对路径或经完整访问授权的本机绝对路径')
  return {command:args.command,cwd,timeoutSeconds}
}

function terminalDirectory(root,cwd,options){
  if(!absoluteFileName(cwd))return safePath(root,cwd,{kind:'directory',allowRoot:true})
  if(!options?.fileAccess)throw Error('绝对工作目录必须经当前完整访问授权')
  return options.fileAccess.resolve(cwd,{kind:'directory',allowRoot:true})
}
function approvalEnvelope(info,options){
  return options?.fileAccess?options.fileAccess.approval(info):info
}

function executeApproved(cwd,command,timeoutSeconds,signal,onOutput,check=null,lifecycle={}){
  return new Promise(resolve=>{
    let child,output='',reason='',settled=false,outputTimer,timeout,killTimer,finalTimer,killer
    let truncated=false
    const send=()=>{
      clearTimeout(outputTimer);outputTimer=undefined
      if(onOutput)try{onOutput((truncated?'[较早输出已截断]\n':'')+output)}catch{/* UI callback must not terminate an approved command */}
    }
    const append=chunk=>{
      const next=output+chunk
      if(next.length>terminalOutputLimit)truncated=true
      output=next.slice(-terminalOutputLimit)
      if(!outputTimer)outputTimer=setTimeout(send,100)
    }
    const finish=(prefix,exitCode=null)=>{
      if(settled)return
      settled=true
      clearTimeout(timeout);clearTimeout(killTimer);clearTimeout(finalTimer)
      signal?.removeEventListener('abort',abort)
      send()
      try{lifecycle.onSettled?.({exitCode,uncertain:reason!==''||exitCode===null})}catch{/* observer cannot change tool execution */}
      resolve(prefix+'\n'+(truncated?'[较早输出已截断]\n':'')+output)
    }
    const live=()=>child&&child.pid&&child.exitCode===null&&child.signalCode===null
    const killExact=()=>{
      if(live())try{child.kill()}catch{}
    }
    const stopTree=()=>{
      if(settled)return
      // Only target the live process we actually spawned; do not target a stale PID.
      if(!live())return
      if(killer)return
      try{
        killer=spawn(path.join(system(),'taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',env:terminalEnvironment()})
        killer.once('error',killExact)
        killer.once('close',()=>{clearTimeout(killTimer);killExact()})
        killTimer=setTimeout(()=>{try{killer.kill()}catch{};killExact()},3500)
      }catch{killExact()}
    }
    const stoppedPrefix=()=>reason+'；已尝试终止当前命令及其进程树，结果未知，请核对副作用。无法保证脱离进程树的程序已停止。'
    const stop=why=>{
      if(settled||reason)return
      reason=why
      stopTree()
      finalTimer=setTimeout(()=>{
        killExact()
        // A detached process can retain a redirected pipe. Bound the wait.
        child?.stdout?.destroy();child?.stderr?.destroy()
        finish(stoppedPrefix())
      },5000)
    }
    const abort=()=>stop('已终止')
    if(signal?.aborted){finish('已终止；命令未启动');return}
    const script='[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference="Stop";\r\n'+command
    try{
      if(check){
        child=spawn(check.exe,['--max-old-space-size=64','--input-type=commonjs','-'],{cwd:check.cwd,env:terminalEnvironment(),windowsHide:true,stdio:['pipe','pipe','pipe']})
        child.stdin.on('error',()=>{});child.stdin.end(check.stdin)
      }else child=spawn(path.join(system(),'WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
        cwd,env:terminalEnvironment(),windowsHide:true,stdio:['ignore','pipe','pipe']
      })
    }catch{finish('启动失败；命令未启动');return}
    child.once('spawn',()=>{if(reason)stopTree();else try{lifecycle.onLaunched?.({pid:child.pid})}catch{/* observer only */}})
    for(const stream of [child.stdout,child.stderr])stream?.setEncoding('utf8').on('data',append)
    child.once('error',()=>finish(reason?stoppedPrefix():'启动失败；命令未确认启动'))
    child.once('close',(code,terminationSignal)=>finish(reason?stoppedPrefix():code===null?'已终止；系统中止命令，结果未知，请核对副作用。':'退出码 '+code,reason?null:code))
    timeout=setTimeout(()=>stop('已超时'),timeoutSeconds*1000)
    signal?.addEventListener('abort',abort,{once:true})
    if(signal?.aborted)abort()
  })
}

/** Execute one exact, explicitly approved Windows PowerShell command.
 * onOutput receives the current bounded rolling text (not a delta), at most
 * 10 callbacks/second plus the final update. stdout/stderr are combined.
 */
export async function runTerminal(workspace,args,ask,signal,options={}){
  signal?.throwIfAborted()
  const {command,cwd,timeoutSeconds}=validate(args)
  const root=workspaceRoot(workspace)
  const selected=terminalDirectory(root,cwd,options)
  // NTFS file IDs can exceed Number.MAX_SAFE_INTEGER. Compare full IDs
  // on both sides of the approval and fail closed on unsupported filesystems.
  const before=lstatSync(selected.path,{bigint:true})
  if(!before.ino)throw Error('无法核对工作目录标识，未执行命令')
  if(!before.isDirectory())throw Error('工作目录必须是目录')
  const intent=options.verificationIntent?.(),proof=prepareVerification(intent,root,selected.path,command,terminalEnvironment())
  if(!await ask(approvalEnvelope({kind:'shell',title:proof?'Node · 只读验证':'Windows PowerShell',detail:command,cwd:selected.path,timeoutSeconds,risk:proof?'读取已核对的项目输入，不写入文件。':riskDescription(command),...(proof?{[verificationProof]:proof}:{})},options)))return '用户拒绝，未执行。请勿重试。'
  if(signal?.aborted)return '已终止；命令未启动'
  const currentRoot=workspaceRoot(workspace)
  const current=terminalDirectory(currentRoot,cwd,options)
  // Re-check the path and identity after approval. Directory inode/device
  // checks are best effort on Windows and cannot eliminate OS-level races.
  const after=lstatSync(current.path,{bigint:true})
  if(!after.isDirectory()||currentRoot.toLowerCase()!==root.toLowerCase()||current.path.toLowerCase()!==selected.path.toLowerCase()||after.dev!==before.dev||after.ino!==before.ino||after.birthtimeNs!==before.birthtimeNs)throw Error('审批期间工作目录已变更，未执行命令')
  if(options.beforeEffects&&options.beforeEffects({commit:true})!==true)return '项目说明已变化，未执行命令；请重新审查说明和审批。'
  const check=proof&&options.verificationIntent?.()===intent?consumeVerification(proof):null
  if(proof&&!check)throw Error('验证脚本、输入、运行时或授权已变更，命令未执行。')
  return executeApproved(current.path,command,timeoutSeconds,signal,options.onOutput,check,options.lifecycle)
}

/** Prepare exactly one approved command, without executing until the host
 * commits its launch intent. The returned capability is one-shot, even after
 * a failed launch, and retains the original command/timeout/path identity.
 */
export async function prepareTerminal(workspace,args,ask,signal,prepareOptions={}){
  signal?.throwIfAborted()
  const {command,cwd,timeoutSeconds}=validate(args,managedTerminalMaximum)
  const root=workspaceRoot(workspace)
  const selected=terminalDirectory(root,cwd,prepareOptions)
  const before=lstatSync(selected.path,{bigint:true})
  if(!before.ino||!before.isDirectory())throw Error('无法核对工作目录标识，未执行命令')
  const risk=riskDescription(command)+' 仅管理本命令受控进程树，不支持交互式输入；外部服务或任务计划程序产生的副作用无法撤销。'
  if(!await ask(approvalEnvelope({kind:'shell',title:'Windows PowerShell',detail:command,cwd:selected.path,timeoutSeconds,risk},prepareOptions)))return null
  let used=false
  return {async run(signal,options={}){
    if(used)throw Error('已消费的命令审批，不会重新提交')
    used=true
    if(signal?.aborted)return {phase:'cancelled',treeSettled:true,launched:false,exitCode:null,output:'',truncated:false,detail:'已终止；命令未启动'}
    const admit=(commit=false)=>{
      const pathRejected={reasonCode:'path-changed',detail:'审批期间工作目录已变更，未执行命令'}
      try{
        const currentRoot=workspaceRoot(workspace)
        const current=terminalDirectory(currentRoot,cwd,prepareOptions)
        const after=lstatSync(current.path,{bigint:true})
        if(!after.isDirectory()||currentRoot.toLowerCase()!==root.toLowerCase()||current.path.toLowerCase()!==selected.path.toLowerCase()||after.dev!==before.dev||after.ino!==before.ino||after.birthtimeNs!==before.birthtimeNs)return pathRejected
      }catch{return pathRejected}
      if(options.beforeEffects){
        let check
        try{check=options.beforeEffects({commit})}catch{}
        if(check!==true)return check?.reasonCode==='scope-changed'?check:{reasonCode:'guidance-changed',detail:'项目说明已变化，未执行命令；请重新审查说明和审批。'}
      }
      return true
    }
    const admitted=admit()
    if(admitted!==true)return {phase:'failed',treeSettled:true,launched:false,exitCode:null,output:'',truncated:false,...admitted}
    // READY may arrive long after the first check. Re-check the exact same
    // authority and directory just before submitting any command bytes.
    return runContainedTerminal(selected.path,command,timeoutSeconds,signal,{beforeSubmit:()=>admit(true),onOutput:options.onOutput,onLaunched:options.onLaunched,env:terminalEnvironment()})
  }}
}
