import path from 'node:path'
import {workspaceRoot,safePath} from './workspace-paths.mjs'

const validId=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v)
const validProfile=v=>validId(v)&&!['none','legacy-key','key'].includes(v)
const validScope=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&validProfile(x.profile)&&validId(x.projectId)&&validId(x.sessionId)&&typeof x.root==='string'&&x.root.length>0
const equalPath=(a,b)=>typeof a==='string'&&typeof b==='string'&&a===b
const manual=reason=>({auto:false,reason})
const automatic=reason=>({auto:true,reason})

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
  if(!db||!session||session.archived===true||!validProfile(db.profile)||!validId(session.id)||!validId(session.projectId)||!Array.isArray(db.projects))return null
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

const docExt=new Set(['.txt','.md','.markdown','.rst','.adoc','.csv','.tsv','.css','.scss','.sass','.less'])
const sourceExt=new Set(['.ts','.tsx','.jsx','.js','.mjs','.cjs','.vue','.svelte','.html','.htm','.java','.kt','.go','.rs','.c','.h','.cc','.cpp','.hpp','.cs','.py','.rb','.php','.swift','.scala'])
const sourceDirs=new Set(['src','source','sources','app','lib','components','pages','views','test','tests','__tests__','include','public','server','client','frontend','backend','packages','modules','domain','features'])
// Deliberately conservative. Full mode saves routine approvals, not execution,
// configuration, release, security-policy, or dependency-management decisions.
const riskyDirs=new Set(['scripts','script','bin','sbin','tools','ci','cd','deploy','deployment','install','installer','packaging','infra','terraform','k8s','helm','system','system32','config','configs','configuration','migrations','hooks','node_modules','vendor','build','dist','target','out','release','releases','certs','secrets','credentials','docker','compose','workflows','pipelines'])
const specialFiles=/^(?:package(?:-lock)?|pnpm-lock|yarn|bun|cargo|go|makefile|dockerfile|containerfile|cmakelists|requirements(?:[._-].*)?|pipfile|pyproject|gemfile|rakefile|procfile|gradlew|mvnw|composer|podfile|vagrantfile)(?:$|[._-])/i
const riskyName=/(?:^|[._-])(?:config|configuration|settings|setup|bootstrap|entrypoint|startup|autostart|launcher|launch|build|deploy|deployment|publish|install|installer|update|upgrade|release|manifest|lock|ci|cd|pipeline|workflow|permission|permissions|policy|security|auth|credential|credentials|secret|secrets|token|registry|daemon|hook|hooks|script|scripts|runner)(?:$|[._-])/i
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function classifyFile(info,scope){
  if(info.create!==true&&info.create!==false)return manual('文件操作缺少明确创建/修改类型')
  if(info.delete!==false||info.transaction?.undo!==false)return manual('删除或撤销必须逐项确认')
  const t=info.transaction
  if(!t||typeof t!=='object'||typeof t.id!=='string'||!uuid.test(t.id)||!Number.isInteger(t.index)||!Number.isInteger(t.total)||t.total<1||t.total>8||t.index<1||t.index>t.total)
    return manual('缺少经变更事务生成的审批元数据')
  if(typeof info.title!=='string'||typeof info.detail!=='string'||!info.detail||Buffer.byteLength(info.detail)>256*1024)
    return manual('缺少完整文件路径和差异信息')
  let target
  try{target=safePath(scope.root,info.title,{kind:'file',allowMissing:info.create})}
  catch{return manual('文件不在当前项目安全路径范围，或存在链接、受保护路径')}
  if(target.relative!==info.title||(info.create&&target.stat!==null)||(!info.create&&!target.stat?.isFile()))
    return manual('文件路径或创建/修改状态已变化')
  const parts=target.relative.split('/'),name=parts.at(-1),dirs=parts.slice(0,-1)
  if(parts.some(p=>p.startsWith('.'))||dirs.some(p=>riskyDirs.has(p.toLowerCase())||riskyName.test(p))||specialFiles.test(name)||riskyName.test(name))
    return manual('隐藏、配置、构建、依赖、部署或安全敏感路径需要确认')
  // A shebang marks even a normal source extension as an execution-sensitive
  // script. Diff contains exact planned data supplied by the broker.
  if(/^[-+][ \t]*(?:\uFEFF)?#!/m.test(info.detail))return manual('可执行脚本需要确认')
  const ext=path.extname(name).toLowerCase()
  if(docExt.has(ext))return automatic('当前项目的普通文本或样式文件')
  if(sourceExt.has(ext)&&dirs.some(p=>sourceDirs.has(p.toLowerCase())))
    return automatic('当前项目的普通源代码文件（不自动执行）')
  return manual('该文件类型或位置不在自动批准的普通文本/源代码范围')
}

function classifyShell(info,scope){
  if(typeof info.detail!=='string'||typeof info.cwd!=='string'||!Number.isInteger(info.timeoutSeconds)||info.timeoutSeconds<1||info.timeoutSeconds>120)
    return manual('命令缺少完整内容、工作目录或有效超时')
  try{
    if(!path.isAbsolute(info.cwd)||path.resolve(info.cwd)!==info.cwd)return manual('命令工作目录不是规范项目内路径')
    const relative=path.relative(scope.root,info.cwd).split(path.sep).join('/')||'.'
    const current=safePath(scope.root,relative,{kind:'directory',allowRoot:true})
    if(current.path!==info.cwd)return manual('命令工作目录已变化')
  }catch{return manual('命令工作目录越界、受保护或经过链接')}
  // Exact grammar only. No aliases, switches, interpolation, quotes escapes,
  // metacharacters, command lists, executable paths, file reads, or pipelines.
  // File inspection is already available via scoped read/search tools.
  if(info.detail!==info.detail.trim())return manual('命令包含额外空白或换行，必须确认')
  if(/^Get-Location$/i.test(info.detail))return automatic('当前项目内查询命令工作目录')
  if(/^Write-Output '[A-Za-z0-9\u3400-\u4DBF\u4E00-\u9FFF _.,!?+-]{0,256}'$/i.test(info.detail))return automatic('仅输出无扩展或求值的简单字面文本')
  return manual('命令不在无副作用的严格字面白名单；其他终端操作逐项确认')
}

/** Decide whether an approval prepared and revalidated by the main broker
 * can use an explicit, memory-only grant. Default always requires approval.
 * This is a UI approval policy, not an operating system sandbox.
 */
export function permissionDecision({grant,scope,info,localOnly}={}){
  if(localOnly)return manual('本机用户发起的撤销始终需要确认')
  if(!grant||!scope||!samePermissionScope(grant,scope))return manual('默认权限或临时授权与当前账号、项目、会话或根目录不一致')
  try{if(!equalPath(workspaceRoot(scope.root),scope.root)||!specificRoot(scope.root))return manual('项目根目录已变化或范围过宽')}
  catch{return manual('项目根目录无法安全确认')}
  if(info?.kind==='file')return classifyFile(info,scope)
  if(info?.kind==='shell')return classifyShell(info,scope)
  return manual('该审批类型必须由用户确认')
}
