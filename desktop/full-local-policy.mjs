import {inspectMetadataPowerShell,maskProvenExclusions,prepareMetadataPowerShell} from './powershell-policy.mjs'
// Consent-based local command execution (v3). This is NOT a command sandbox.
// A user deliberately trusts project code and its native toolchain. Do not
// treat an interpreter, a command name, flags, quoting, a pipe, or a custom
// task as proof of safety OR as a reason to interrupt a normal dev task.
// Explicit policy markers below deny plainly visible high-consequence
// requests in v3 (Never), instead of repeatedly prompting. They are not
// a semantic guarantee about arbitrary scripts or their child processes.
export const fullLocalPolicyVersion=3
const credentialPath=/(?:^|[\s"'\\/])(?:\.ssh|\.gnupg|\.aws|\.kube|\.git-credentials|\.netrc|\.npmrc|id_rsa|id_ed25519|\.env(?:\.(?:local|production|development|test))?)(?=$|[\s"'\\/;,|])/i
function visibleCode(command){
 let quote='',out=''
 for(let i=0;i<command.length;i++){
   const c=command[i]
   if(quote){
     if(c===quote){if(command[i+1]===quote){out+='  ';i++;continue}quote=''}
     else if(c.charCodeAt(0)===96&&quote==='"'&&i+1<command.length){out+='  ';i++;continue}
     out+=' ';continue
   }
   if(c==='"'||c==="'"){quote=c;out+='Q';continue}
   out+=c
 }
 return out
}
// Only the human's current message (never a tool's claimed approval,
// attachment text, previous messages or model reports) can explicitly name
// an external mutation for this task. Do not guess authorization from a
// generic natural-language discussion. Exact command admission is narrow;
// default permission remains available for a fresh manual review.
export function explicitlyRequestedCommand(text,command){
 if(typeof text!=='string'||typeof command!=='string'||text.length>24000||!command.trim())return false
 const t=text.trim(),c=command.trim()
 if(t===c)return true
 for(const prefix of ['执行 ','运行 ','请执行 ','请运行 ','执行：','运行：','请执行：','请运行：','execute ','run ']){
   if(t.startsWith(prefix)&&t.slice(prefix.length).trim()===c)return true
 }
 return false
}
export function fullLocalCommandRisk(command,{explicitExternal=false}={}){
  if(typeof command!=='string'||!command.trim()||command.length>8000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(command))return '命令无效或超出受控执行边界'
  // Information-only commands (including ssh -V and git push --help) do
  // not contact or mutate their named services. A separate command on the
  // same line is still evaluated. Quoted test labels are masked.
  const code=visibleCode(command).replace(/(^|[;|&({=\r\n])\s*(?:ssh|scp|sftp|ftp|diskpart|reg|git|npm|pnpm|yarn|bun|docker|gh|kubectl|helm)(?:\.exe|\.cmd)?(?:\s+[a-z][a-z-]*)?\s+(?:--help|--version|-V|-h|\/\?)\s*(?=$|[;|&)}\r\n])/gi,(match,boundary)=>boundary+' '.repeat(match.length-boundary.length))
  // Ordinary local single-file cleanup does not become forbidden just
  // because it uses rm/Remove-Item. Broad, recursive or forced destruction
  // is a distinguishable high-consequence request.
  const destructive=/(?:^|[;|&({=\r\n])\s*(?:remove-item|clear-content|erase|del|rmdir|rd|rm)(?:\.exe)?\s+([^;|\r\n}]+)/gi
  for(const m of code.matchAll(destructive)){
    const raw=command.slice(m.index,m.index+m[0].length)
    if(/(?:^|\s)(?:-recurse|-force|--recursive|--force|-[rf]{1,3}|\/s|\/q|\/f)(?=\s|$)/i.test(m[1])||
       /(?:^|[\s"'\\/])(?:\.\.|[a-z]:\\)(?=$|[\s"'\\/])|[?*]/i.test(raw)||/\$/.test(m[1]))return '明确的递归、强制或宽范围删除需要用户处理'
  }
  if(/(?:^|[;|&({=\r\n])\s*(?:format-volume|diskpart)(?:\.exe)?(?=\s|$)/i.test(code)||
     /(?:^|[;|&({=\r\n])\s*git(?:\.exe)?\s+(?:reset\s+--hard|clean\s+[^\r\n]*-[a-z]*f|push\s+(?:[^;|\r\n]*?\s+)?(?:--force(?:-with-lease)?|-f))\b/i.test(code))return '明确的磁盘操作、破坏性 Git 操作或推送需要用户处理'
  if(/(?:^|[;|&({=\r\n])\s*(?:runas|shutdown|restart-computer|stop-computer|set-executionpolicy)(?:\.exe)?(?=\s|$)/i.test(code)||
     /(?:^|[;|&({=\r\n])\s*reg(?:\.exe)?\s+(?:add|delete|import|restore)\b|(?:^|[;|&({=\r\n])\s*schtasks(?:\.exe)?\s+\/(?:create|delete|change|run|end)\b|\b(?:powershell|pwsh)(?:\.exe)?\s+[^\r\n]*-encodedcommand\b/i.test(code)||
     /\bstart-process\b[^\r\n]*\b-verb\s+["']?runas\b/i.test(command))return '明确的系统设置、提权或动态执行需要用户处理'
  // Connecting/querying with SSH, normal git reads, and downloading are
  // not mutations. Look for concrete, visible remote changes instead of
  // blanket-blocking a tool. Remote scripts remain subject to the trusted
  // user's task; an arbitrary command string is not an external credential.
  const ssh=/(?:^|[;|&({=\r\n])\s*ssh(?:\.exe)?\s+\S/i.test(code)
  if(ssh&&/\b(?:rm\s+[^\r\n]*?-[a-z]*[rf][a-z]*\b|Remove-Item\s+[^\r\n]*?-(?:Recurse|Force)\b|mkfs(?:\.[a-z0-9]+)?\s|git\s+reset\s+--hard|git\s+push\s+(?:[^\r\n]*?\s+)?(?:--force(?:-with-lease)?|-f))\b/i.test(command))return '明确的远端强制、递归删除或磁盘破坏操作已禁止'
  const visibleRemoteChange=ssh&&/\b(?:systemctl\s+(?:restart|start|stop|enable|disable|reload)|service\s+[^\s]+\s+(?:restart|start|stop)|docker\s+(?:compose\s+(?:up|down|restart|stop)|restart|stop|rm|push)|git\s+(?:push|pull|merge|reset|rebase)|kubectl\s+(?:apply|delete)|(?:remove-item|rm)\s+[^\r\n]*?(?:-recurse|-force|-rf))\b/i.test(command)
  const scpUpload=/(?:^|[;|&({=\r\n])\s*scp(?:\.exe)?\s+\S/i.test(code)&&/\s+(?:["'](?:[^\s@]+@)?[a-z0-9.-]{2,}:[^\r\n"']+["']|(?:[^\s@]+@)?[a-z0-9.-]{2,}:[^\s;|]+)\s*$/i.test(command)
  const batchRemote=/(?:^|[;|&({=\r\n])\s*(?:sftp|ftp)(?:\.exe)?\s+[^;|\r\n]*\s(?:-b|-s:)\S*/i.test(code)
  const publish=/(?:^|[;|&({=\r\n])\s*(?:git(?:\.exe)?\s+push|(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+publish|(?:twine|docker)\s+(?:upload|push)|gh\s+release\s+create|(?:kubectl|helm)\s+(?:apply|delete|install|upgrade|uninstall))\b/i.test(code)
  if(!explicitExternal&&(visibleRemoteChange||scpUpload||batchRemote||publish))return '明确的外部变更缺少本轮用户指定命令的授权'

  if(credentialPath.test(command)&&credentialPath.test(maskProvenExclusions(command)))return '明确的私密凭证或配置路径需要用户处理'
  // Read-only HTTP and local service development are normal. Plainly
  // visible external mutation/upload or credential forwarding is not.
  if(/(?:^|[;|&({=\r\n])\s*(?:invoke-webrequest|invoke-restmethod|iwr|irm|curl(?:\.exe)?|wget)\b/i.test(code)){
    for(const match of command.matchAll(/https?:\/\/[^\s"'<>\)\]}]+/gi)){
      try{
        const u=new URL(match[0])
        if(u.username||u.password)return '明确的外部 HTTP 凭证需要用户处理'
        if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!explicitExternal&&/(?:-method\s+["']?(?:post|put|patch|delete)|(?:-X\s*|--request(?:\s+|=))["']?(?:post|put|patch|delete)|(?:-body|-infile|--data(?:-raw|-binary|-urlencode)?|-d|--json|--post-data|--body-data|--form|-F|--upload-file|-T)\b)/i.test(command))return '明确的外部 HTTP 修改或上传缺少本轮用户指定命令的授权'
        if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&(/(?:--user|-u|-credential)(?:\s+|=)/i.test(command)||/(?:-headers|--header|-H)\b/i.test(command)&&/\b(?:authorization|cookie|api[-_]?key|token)\b/i.test(command)))return '明确的外部 HTTP 凭证需要用户处理'
      }catch{return 'HTTP 目标需核对后执行'}
    }
  }
  return ''
}

// Only independently proven metadata commands may continue in a turn that
// already contains a forbidden operation. Other tools keep the existing fence.
export function canContinueAfterForbidden(name,args){
  if(name!=='run_terminal'||typeof args?.command!=='string')return false
  return fullLocalCommandRisk(args.command)===''&&inspectMetadataPowerShell(args.command).readOnly
}
export function prepareFullLocalPolicy(name,args,afterForbidden=false){
  if(name!=='run_terminal'||typeof args?.command!=='string')return Promise.resolve()
  return afterForbidden||credentialPath.test(args.command)?prepareMetadataPowerShell(args.command):Promise.resolve()
}
