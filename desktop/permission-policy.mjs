import {fullLocalPolicyVersion,fullLocalCommandRisk} from './full-local-policy.mjs'
import {matchesExternalFileApproval,matchesExternalTerminalApproval} from './external-files.mjs'
import path from 'node:path'
import {localDevelopmentAction,developmentReason} from './development-permission.mjs'
import fs from 'node:fs'
import {matchesVerification} from './verification-check.mjs'
import {managedTerminalMaximum} from './terminal-turn-deadline.mjs'
import {workspaceRoot,safePath} from './workspace-paths.mjs'

const validId=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v)
const validProfile=v=>validId(v)&&!['none','legacy-key','key'].includes(v)
const validScope=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&validProfile(x.profile)&&validId(x.projectId)&&validId(x.sessionId)&&typeof x.root==='string'&&x.root.length>0
const equalPath=(a,b)=>typeof a==='string'&&typeof b==='string'&&a===b
const manual=reason=>({auto:false,reason})
const automatic=reason=>({auto:true,reason})
const forbidden=reason=>({auto:false,forbidden:true,reason})

function specificRoot(root){
  // A temporary project grant is not a grant over an entire drive or a
  // broad environment root, even if someone adds that location as a project.
  if(root.toLowerCase()===path.parse(root).root.toLowerCase())return false
  return !['USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','WINDIR','ProgramFiles','ProgramFiles(x86)','ProgramData']
    .some(k=>process.env[k]&&path.resolve(process.env[k]).toLowerCase()===root.toLowerCase())
}

/** Compute a temporary permission identity from the active profile and
 * current project/session. Returns null on missing/mismatched/unsafe scope.
 * This is not a grant; a separate explicit in-memory user action is required.
 */
export function permissionScope(db,session){
  if(!db||!session||session.pendingDirectory||session.archived===true||!validProfile(db.profile)||!validId(session.id)||!validId(session.projectId)||!Array.isArray(db.projects))return null
  if(db.active!==undefined&&db.active!==session.id)return null
  if(Array.isArray(db.sessions)){
    const matches=db.sessions.filter(s=>s?.id===session.id)
    if(matches.length!==1||matches[0].archived===true||matches[0].projectId!==session.projectId||!equalPath(matches[0].root,session.root))return null
  }
  const projects=db.projects.filter(p=>p?.id===session.projectId)
  if(projects.length!==1||projects[0].archived===true||(projects[0].profile!==undefined&&projects[0].profile!==db.profile))return null
  try{
    const root=workspaceRoot(session.root),projectRoot=workspaceRoot(projects[0].root)
    if(!equalPath(root,session.root)||!equalPath(projectRoot,projects[0].root)||!equalPath(root,projectRoot)||!specificRoot(root))return null
    return Object.freeze({profile:db.profile,projectId:session.projectId,sessionId:session.id,root})
  }catch{return null}
}
export function samePermissionScope(a,b){
  return validScope(a)&&validScope(b)&&a.profile===b.profile&&a.projectId===b.projectId&&a.sessionId===b.sessionId&&equalPath(a.root,b.root)
}

// Keep all existing per-turn exceptions to auto-approval. Report the
// concrete source rather than making the user guess which condition applied.
export function manualTurnReason(j,grant){
  // User-selected local attachment/reference/quoted message is data, not
  // authorization, but does not revoke a valid explicit full local grant.
  // Retrieved external data and secondary work still use separate checks.
  const localFull=grant?.policyVersion===fullLocalPolicyVersion
  if(j.recoveryRun)return '上次任务中断，恢复期间的写入和命令需要重新确认'
  if(!localFull&&(j.imageTurn||j.documentTurn))return '本轮含'+(j.imageTurn&&j.documentTurn?'图片和文档':j.imageTurn?'图片':'文档')+'，需要确认本次操作'
  if(!localFull&&j.referenceTurn)return '本轮引用了项目文件或目录，需要确认本次操作'
  if(!localFull&&j.replyTurn)return '本轮引用了历史消息，需要确认本次操作'
  if(j.externalInput)return '本轮已读取外部内容，需要确认本次操作'
  if(j.answer?.team||j.graphMode)return '本轮涉及协同任务，需要确认本次操作'
  if(j.answer?.autoLimit)return '本轮启用了自动子代理，需要确认本次操作'
  return ''
}

// Referencing a local file, an image, or a quoted message by itself does not
// withdraw the owner's grant for bounded project inspection. Never use the
// text of an attachment/reference/quoted message as user authority.
export function attachmentInspection(j,info,grant){
  if(grant?.policyVersion!==2||j.scheduleRun||j.recoveryRun||j.externalInput||j.graphMode||j.answer?.team||j.answer?.autoLimit||!(j.imageTurn||j.documentTurn||j.referenceTurn||j.replyTurn))return false
  return info?.kind==='shell'&&['directory','read'].includes(localDevelopmentAction(info.detail,info.cwd))
}

// Only the file broker can reach this classifier. It verifies the actual
// target again at commit, including each member of a multi-file patch.
const sensitive=/(?:^|[._-])(?:secrets?|credentials?|passwords?|tokens?|auth|security|permissions?|policy|keyring|private[-_]?key|deploy|publish|release|autostart|startup|hooks?)(?:$|[._-])/i
const protectedDirs=/^(?:node_modules|vendor|system32|certs|pipelines|workflows|ci|cd|infra|terraform|k8s|helm|installer)$/i
const ordinary=/\.(?:txt|md|markdown|rst|adoc|csv|tsv|css|scss|sass|less|ts|tsx|jsx|js|mjs|cjs|vue|svelte|html?|java|kt|go|rs|c|h|cc|cpp|hpp|cs|py|rb|php|swift|scala|jsonc?|json5|ya?ml|toml|ini|xml|sql|graphql|svg|lock|properties|gradle|mod|sum|gitattributes|gitignore|editorconfig)$/i
const protectedPart=part=>part.startsWith('.')||protectedDirs.test(part)||sensitive.test(part)
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function classifyFile(info,scope,fullLocal=false){
  if(info.create!==true&&info.create!==false)return manual('文件操作缺少明确创建/修改类型')
  if(info.transaction?.undo!==false||typeof info.delete!=='boolean'||(!fullLocal&&info.delete))return manual('删除或撤销必须逐项确认')
  const t=info.transaction
  if(!t||typeof t!=='object'||typeof t.id!=='string'||!uuid.test(t.id)||!Number.isInteger(t.index)||!Number.isInteger(t.total)||t.total<1||t.total>8||t.index<1||t.index>t.total)
    return manual('缺少经变更事务生成的审批元数据')
  if(fullLocal&&info.delete&&(t.total!==1||info.create))return forbidden('批量删除或不明确的删除操作已禁止')
  if(typeof info.title!=='string'||typeof info.detail!=='string'||!info.detail||Buffer.byteLength(info.detail)>256*1024)
    return manual('缺少完整文件路径和差异信息')
  let target
  try{target=safePath(scope.root,info.title,{kind:'file',allowMissing:info.create})}
  catch{return manual('文件不在当前项目安全路径范围，或存在链接、受保护路径')}
  if(target.relative!==info.title||(info.create&&target.stat!==null)||(!info.create&&!target.stat?.isFile()))
    return manual('文件路径或创建/修改状态已变化')
  const parts=target.relative.split('/'),name=parts.at(-1),dirs=parts.slice(0,-1)
  // safePath already rejects sensitive names, aliases, links and protected
  // app data. A source file named auth.ts or deploy.yml is not a credential.
  if(fullLocal){
    if(/^(?:AGENTS|CLAUDE)\.md$/i.test(name))return forbidden('修改项目指导文件需要用户明确处理')
    return automatic('完整访问 · 已核对本机文件变更')
  }
  if(dirs.some(protectedPart)||sensitive.test(name)||/^(?:AGENTS|CLAUDE)\.md$/i.test(name)||
    (name.startsWith('.')&&!/^\.(?:gitignore|editorconfig|prettierrc|eslintrc)$/.test(name)))
    return manual('隐藏目录、授权、部署或敏感路径需要确认')
  if(/^[-+][ \t]*(?:\uFEFF)?#!/m.test(info.detail))return manual('含直接执行入口的脚本需要确认')
  if(ordinary.test(name)||/^(?:README|LICENSE|Makefile|Dockerfile|Gemfile|\.prettierrc|\.eslintrc)$/i.test(name))
    return automatic('项目内的常规文件或配置变更')
  return manual('此文件类型需要确认')
}

// Match entire commands, never a prefix. Running project code is an explicit
// capability of full mode, not a guarantee that a test or dependency is safe.
function projectTask(cwd,task){
  try{
    const manifest=safePath(cwd,'package.json',{kind:'file'})
    if(manifest.stat.size>512*1024)return false
    const scripts=JSON.parse(fs.readFileSync(manifest.path,'utf8')).scripts
    if(!scripts||typeof scripts[task]!=='string')return false
    return ['pre'+task,task,'post'+task].every(key=>{
      const cmd=scripts[key]
      if(cmd===undefined)return true
      if(typeof cmd!=='string'||cmd.length>2048||!/^[a-zA-Z0-9_./= -]+$/.test(cmd)||cmd.includes('..')||
        /(?:^|[ /._-])(?:publish|deploy|release|delete|remove|clean|upload|push|secret|token|password|credential|auth|env)(?:$|[ /._-])/i.test(cmd))return false
      if(/^node (?:\.\/)?[a-z0-9_-][a-z0-9_./-]*\.[cm]?js$/i.test(cmd)){
        const file=cmd.slice(5).replace(/^\.\//,'')
        if(file.split('/').some(protectedPart))return false
        return !!safePath(cwd,file,{kind:'file'}).stat
      }
      return /^(?:node --test|vitest(?: run)?|jest|mocha|tsc|eslint|vite build|next build|vue-tsc|prettier --check|webpack|rollup|tsup)(?: (?:--?(?:run|noEmit|build|coverage|silent|runInBand|watch=false)|\.|src|tests?))*$/.test(cmd)
    })
  }catch{return false}
}

function routineCommand(command,cwd){
  if(command.length>2048||/[\r\n]/.test(command))return false
  const task=/^(?:npm|pnpm|yarn|bun)(?:\.cmd)? (?:run )?(test|build|lint|check|typecheck)$/.exec(command)
  if(task)return projectTask(cwd,task[1])
  // Local registry installs only. No paths, URLs, arbitrary options or hooks.
  if(/^(?:npm(?:\.cmd)? (?:install|i)|pnpm(?:\.cmd)? (?:add|install)|bun (?:add|install)) --ignore-scripts(?: (?:-D|--save-dev))?(?: (?:[a-z0-9][a-z0-9._-]*)(?:@[0-9]+(?:\.[0-9]+){0,2})?)*$/.test(command)){
    return !command.includes('..')&&!!safePath(cwd,'package.json',{kind:'file'}).stat
  }
  if(/^(?:node --test|python(?:3)? -m (?:pytest|unittest)|pytest|cargo (?:build|test|check)|go (?:test|build) \.\/\.\.\.|dotnet (?:build|test)|bun test|tsc --noEmit)$/.test(command))return true
  const folder=/^(?:mkdir|New-Item -ItemType Directory -Path) (?:'([a-z0-9_ \u3400-\u9fff-]+)'|([a-z0-9_\u3400-\u9fff-]+))$/i.exec(command)
  if(folder){
    const name=folder[1]||folder[2]
    return !name.startsWith('-')&&!protectedPart(name)&&!safePath(cwd,name,{kind:'directory',allowMissing:true}).stat
  }
  // Finite progress commands, including simple foreground/background timers.
  const literal=/^(?:Start-Sleep -Seconds [1-9]\d{0,3}|Write-Output '[A-Za-z0-9\u3400-\u9fff _.,!?+-]{0,256}')$/i
  if(command.split(/; */).every(x=>literal.test(x)))return true
  return /^1\.\.[1-9]\d{0,2} \| ForEach-Object \{ Start-Sleep -Seconds [1-9]\d{0,2}; Write-Output \$_ \}$/i.test(command)
}

function classifyShell(info,scope,expanded=false,fullLocal=false,explicitExternal=false){
  if(typeof info.detail!=='string'||typeof info.cwd!=='string'||!Number.isInteger(info.timeoutSeconds)||info.timeoutSeconds<1||info.timeoutSeconds>(info.managedTerminal===true?managedTerminalMaximum:120))
    return manual('命令缺少完整内容、工作目录或有效超时')
  try{
    if(!path.isAbsolute(info.cwd)||path.resolve(info.cwd)!==info.cwd)return manual('命令工作目录不是规范磁盘路径')
    if(fullLocal&&matchesExternalTerminalApproval(info,scope)){
      // The non-serializable host proof already rechecked physical identity
      // and the live scope. No arbitrary model-supplied cwd is trusted.
    }else{
    const relative=path.relative(scope.root,info.cwd).split(path.sep).join('/')||'.'
    const current=safePath(scope.root,relative,{kind:'directory',allowRoot:true})
    if(current.path!==info.cwd)return manual('命令工作目录已变化')
    }
  }catch{return manual('命令工作目录越界、受保护或经过链接')}
  if(fullLocal){const risk=fullLocalCommandRisk(info.detail,{explicitExternal});return risk?forbidden(risk):automatic('当前会话已确认的本机完整访问')}
  if(info.detail!==info.detail.trim())return manual('命令包含额外空白或换行，必须确认')
  if(expanded){const action=localDevelopmentAction(info.detail,info.cwd,{projectTask});if(action)return automatic(developmentReason(action))}
  if(matchesVerification(info,scope))return automatic('本轮已指定的只读验证 · Node 快照执行')
  if(/^Get-Location$/i.test(info.detail))return automatic('查询当前工作目录')
  try{if(routineCommand(info.detail,info.cwd))return automatic('已授权的常规项目命令')}catch{}
  if(/^node(?:\.exe)? (?:check|verify|test)(?:[-_][a-z0-9]+){0,4}\.cjs$/i.test(info.detail))return manual('此脚本不在本轮已核对的前台只读验证范围内，请确认本次执行。')
  if(/[|]/.test(info.detail))return manual('命令含管道符，完整访问无法确认每一步的影响。请核对管道两端的命令和输出去向。')
  if(/[;\r\n]/.test(info.detail))return manual('命令包含分隔符或换行，请逐条核对执行内容。此次批准仅适用于这次调用。')
  if(/[$`]/.test(info.detail))return manual('命令含变量或转义符，请核对实际展开的内容和目标路径。')
  return manual('此命令或参数未列入完整访问的自动执行范围，请核对工作目录和操作内容。')
}

/** Decide whether an approval prepared and revalidated by the main broker
 * can use an explicit, memory-only grant. Default always requires approval.
 * This is a UI approval policy, not an operating system sandbox.
 */
export function permissionDecision({grant,scope,info,localOnly,explicitExternal=false}={}){
  if(localOnly)return manual('本机用户发起的撤销始终需要确认')
  if(!grant||!scope||!samePermissionScope(grant,scope))return manual('默认权限或临时授权与当前账号、项目、会话或根目录不一致')
  try{if(!equalPath(workspaceRoot(scope.root),scope.root)||!specificRoot(scope.root))return manual('项目根目录已变化或范围过宽')}
  catch{return manual('项目根目录无法安全确认')}
  if(info?.kind==='file'&&(grant.policyVersion===2||grant.policyVersion===fullLocalPolicyVersion)&&matchesExternalFileApproval(info,scope)){
    const parts=info.title.slice(3).split(/[\\/]/),name=parts.pop()
    const v3=grant.policyVersion===fullLocalPolicyVersion,t=info.transaction
    if(v3&&/^(?:AGENTS|CLAUDE)\.md$/i.test(name))return forbidden('修改项目指导文件需要用户明确处理')
    if(v3&&typeof info.create==='boolean'&&typeof info.delete==='boolean'&&t?.undo===false&&(!info.delete||(!info.create&&t.total===1)))return automatic('本会话完整访问 · 已核对外部文件和变更范围')
    if(!v3&&info.create!==undefined&&info.delete===false&&!info.transaction?.undo&&ordinary.test(name)&&!protectedPart(name)&&!parts.some(protectedPart)&&!/^(AGENTS|CLAUDE)\.md$/i.test(name)&&!/^[-+][ \t]*(?:\uFEFF)?#!/m.test(info.detail))return automatic('本会话完整访问 · 已核对外部文件和变更范围')
  }
  if(info?.kind==='file'){
    const localFull=grant.policyVersion===fullLocalPolicyVersion,r=classifyFile(info,scope,localFull)
    return localFull&&!r.auto&&!r.forbidden?forbidden(r.reason):r
  }
  if(info?.kind==='shell'){
    const localFull=grant.policyVersion===fullLocalPolicyVersion
    const r=classifyShell(info,scope,grant.policyVersion===2,localFull,explicitExternal)
    return localFull&&!r.auto&&!r.forbidden?forbidden(r.reason):r
  }
  return manual('该审批类型必须由用户确认')
}
