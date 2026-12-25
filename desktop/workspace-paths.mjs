import fs from 'node:fs'
import path from 'node:path'

const invalid=/[<>:"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u
const device=/^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i
const secretNames=/^(?:\.git|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.password-store|\.git-credentials|\.htpasswd|\.npmrc|\.pypirc|\.netrc|\.dockercfg|credentials(?:\.json)?|secrets\.(?:json|ya?ml)|token\.json|id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i
const secretSuffix=/\.(?:pem|key|pfx|p12|ppk|kdbx|tfstate|tfstate\.backup|jks|keystore)$/i

export function isProtectedSegment(name){
  return typeof name==='string' && (
    secretNames.test(name)|| /^\.env/i.test(name)|| secretSuffix.test(name)|| /^\.manbo(?:-|$)/i.test(name)
  )
}
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
function check(ok,msg){if(!ok)throw Error(msg)}
function checkSegment(segment){
  check(typeof segment==='string' && segment.length>0 && segment.length<=255 &&
    segment!=='.' && segment!=='..' && !/[. ]$/.test(segment) &&
    !invalid.test(segment) && !device.test(segment) && !isProtectedSegment(segment),
    '工作区相对路径无效或属于受保护路径')
}
function contained(root,absolute){
  const relative=path.relative(root,absolute)
  return !path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)
}
function canonicalEnvDir(value){
  if(!value)return ''
  try{return fs.realpathSync.native(value)}catch{return ''}
}
const roaming=canonicalEnvDir(process.env.APPDATA)
const local=canonicalEnvDir(process.env.LOCALAPPDATA)
function checkApplicationData(candidate){
  // Workspace selection of a parent such as AppData must not open access to
  // Manbo's own encrypted store or its local rollback backups. Other project
  // directories named "manbo agent" remain valid.
  if(roaming)check(!contained(path.join(roaming,'Manbo Agent'),candidate),'不允许访问应用加密数据目录')
  if(local&&contained(local,candidate)){
    const first=path.relative(local,candidate).split(path.sep)[0]
    check(!/^Manbo Agent Backup(?:s|[- ]|$)/i.test(first),'不允许访问应用数据备份目录')
  }
}
function safeStat(stat,kind='any'){
  check(stat && !stat.isSymbolicLink() &&
    (stat.isDirectory()||(stat.isFile()&&stat.nlink===1)), '不允许链接、硬链接或非普通文件')
  check(kind==='any'||(kind==='directory'&&stat.isDirectory())||(kind==='file'&&stat.isFile()), '工作区路径类型不匹配')
}

// The selected root must already have been canonicalized by the file picker.
// Reject redirected ancestors and re-check the root whenever a tool resolves
// a path. This is a checked local-file boundary, not OS-level sandboxing.
export function workspaceRoot(workspace){
  check(typeof workspace==='string'&&workspace.length>0,'请先选择工作区')
  check(process.platform==='win32' && /^[A-Za-z]:\\/.test(workspace) &&
    !workspace.includes('/') && !workspace.includes('\0') && samePath(path.resolve(workspace),workspace),
    '仅支持规范的 Windows 本机磁盘工作区路径')
  checkApplicationData(workspace)
  const parsed=path.parse(workspace)
  let current=parsed.root
  for(const segment of workspace.slice(parsed.root.length).split(path.sep).filter(Boolean)){
    checkSegment(segment)
    current=path.join(current,segment)
    const stat=fs.lstatSync(current)
    safeStat(stat,'directory')
    check(samePath(fs.realpathSync.native(current),current),'不允许重定向的工作区目录')
  }
  const stat=fs.lstatSync(workspace)
  safeStat(stat,'directory')
  const actual=fs.realpathSync.native(workspace)
  check(/^[A-Za-z]:\\/.test(actual) && samePath(actual,workspace),'工作区已变更或不是本机磁盘路径')
  return actual
}

/**
 * Resolve a single workspace-relative file/directory. Existing path segments
 * are inspected using lstat plus native realpath. allowMissing permits only
 * one absent leaf; the caller must revalidate immediately before any write.
 * \0, UNC, ADS, drive-relative paths, traversal, device names, link aliases
 * and sensitive names are rejected, including in intermediate segments.
 */
export function safePath(root,relative,{kind='any',allowMissing=false,allowRoot=false}={}){
  root=workspaceRoot(root)
  check(['file','directory','any'].includes(kind),'路径类型参数无效')
  check(typeof relative==='string'&&relative.length>0&&relative.length<=4096,'工作区相对路径无效')
  if(relative==='.'){
    check(allowRoot&&kind!=='file','不允许操作工作区根目录')
    return {path:root,relative:'.',stat:fs.lstatSync(root)}
  }
  check(!path.win32.isAbsolute(relative) && !/^[A-Za-z]:/.test(relative),'只允许工作区相对路径')
  const parts=relative.split(/[\\/]/)
  for(const segment of parts)checkSegment(segment)
  let current=root
  for(const [index,segment] of parts.entries()){
    const candidate=path.join(current,segment)
    check(contained(root,candidate),'路径超出工作区')
    checkApplicationData(candidate)
    const last=index===parts.length-1
    const stat=fs.lstatSync(candidate,{throwIfNoEntry:false})
    if(!stat){
      check(last&&allowMissing,'工作区路径不存在')
      return {path:candidate,relative:path.relative(root,candidate).split(path.sep).join('/'),stat:null}
    }
    safeStat(stat,last?kind:'directory')
    const actual=fs.realpathSync.native(candidate)
    check(contained(root,actual)&&samePath(actual,candidate),'不允许重定向路径')
    current=actual
    if(last)return {path:actual,relative:path.relative(root,actual).split(path.sep).join('/'),stat}
  }
  throw Error('无效路径')
}
