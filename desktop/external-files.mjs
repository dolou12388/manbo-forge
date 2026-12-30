import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {collectProjectInstructions} from './project-instructions.mjs'
import path from 'node:path'
import {workspaceRoot,safePath} from './workspace-paths.mjs'

// Host-only, non-serializable capability for THIS operation's exact paths.
// It does not change the session's workspace root or authorize another tool.
const check=(ok,why)=>{if(!ok)throw Error(why)}
const key=p=>p.toLowerCase()
const approvals=new WeakMap(),terminalApprovals=new WeakMap()
const terminalDirectoryProof=Symbol('host checked external terminal directory')
export const absoluteFileName=p=>typeof p==='string'&&/^[a-z]:[\\/]/i.test(p)
const dirId=p=>{
  const st=fs.lstatSync(p,{bigint:true})
  check(st.isDirectory()&&!st.isSymbolicLink()&&st.ino,'目标目录不是可验证的本机目录')
  return [st.dev,st.ino,st.birthtimeNs].map(String).join(':')
}
const native=p=>{
  check(typeof p==='string'&&p.length<=4096&&absoluteFileName(p),'需要本机磁盘绝对路径')
  const n=p.replaceAll('/','\\')
  // Don't normalize away traversal, alternate streams, double separators or aliases.
  const drive=path.parse(n).root,tail=n.slice(drive.length)
  check(tail&&path.resolve(n).toLowerCase()===n.toLowerCase(),'目标不能是磁盘根目录或含路径跳转')
  return {drive,relative:tail,n}
}
function instructionSeal(owner,drive,relative){
  const proof=[]
  for(const [base,target] of [[owner,'.'],[drive,relative]]){
    const g=collectProjectInstructions(base,[target],{pageable:true})
    check(!g.invalidTarget&&!g.truncated&&!g.issues.length,'外部目标的适用项目说明无法验证')
    proof.push([...g.entries,...g.deferred].map(e=>[e.scope,e.fingerprint]))
  }
  return createHash('sha256').update(JSON.stringify(proof)).digest('hex')
}
export function excludesApplicationRoots(target,roots){
  if(!target)return true
  const overlaps=(a,b)=>{const rel=path.relative(a,b);return !rel||!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)}
  const p=path.resolve(target)
  return !roots.filter(Boolean).some(v=>{const literal=path.resolve(v);let physical;try{physical=fs.realpathSync.native(literal)}catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')return true}
    return [literal,...(physical?[physical]:[])].some(r=>overlaps(r,p)||overlaps(p,r))
  })
}
function parents(drive,absolute,includeLeaf){
  const end=includeLeaf?absolute:path.dirname(absolute),parts=path.relative(drive,end).split('\\').filter(Boolean)
  let p=drive;const result=[dirId(p)]
  for(const s of parts){p=path.join(p,s);result.push(dirId(p))}
  return result.join('|')
}
export function fileTargets(name,args){
  if(name==='run_terminal')return absoluteFileName(args?.cwd)?[args.cwd]:[]
  if(name==='apply_patch')return Array.isArray(args?.edits)?args.edits.map(e=>e?.path):[]
  if(['list_files','read_file','read_document','write_file','edit_file','search_files','project_instructions'].includes(name))return [args?.path??'.']
  return []
}
export function openFileAccess(workspace,names,alive,saved=undefined,scope=undefined){
  if(!names.some(absoluteFileName))return null
  check(typeof alive==='function'&&alive()===true,'工作区外文件需要当前会话已确认的完整访问权限')
  check(names.length<=128,'单次目标过多')
  const root=workspaceRoot(workspace),map=new Map(),rootProof=dirId(root)
  function assertLive(){
    check(alive()===true,'完整访问权限已失效；未继续访问外部文件')
    check(workspaceRoot(root)===root&&dirId(root)===rootProof,'会话工作区物理身份已变化')
  }
  function checkRow(row,opts){
    assertLive();check(alive(path.join(row.drive,row.relative))===true,'不能访问应用自身数据、运行时、技能或其上级目录')
    const t=safePath(row.drive,row.relative,opts)
    const ids=parents(row.drive,t.path,row.directory)
    check(ids===row.ids,'外部目标或父目录物理身份已变化，未继续操作')
    if(row.expected)check(row.expected.guidance===instructionSeal(root,row.drive,row.relative),'外部目标的适用说明已变化，未继续执行')
    return {...t,relative:row.local??t.path}
  }
  for(const name of names.filter(absoluteFileName)){
    assertLive();const {drive,relative,n}=native(name)
    check(alive(n)===true,'不能访问应用自身数据、运行时、技能或其上级目录')
    const t=safePath(drive,relative,{allowMissing:true})
    const local=path.relative(root,t.path)
    const inside=local&&!path.isAbsolute(local)&&local!=='..'&&!local.startsWith('..\\')
    const row={drive,relative,directory:!!t.stat?.isDirectory(),local:inside?local.split('\\').join('/'):null,ids:parents(drive,t.path,!!t.stat?.isDirectory())}
    if(saved&&!inside){
      row.expected=saved.get(key(t.path))
      check(row.expected?.parent===row.ids&&row.expected.guidance===instructionSeal(root,drive,relative),'外部变更的目录身份或适用项目说明与原收据不一致')
    }
    map.set(key(n),row);map.set(key(t.path),row)
  }
  const rowFor=name=>{
    const row=map.get(key(native(name).n));check(row,'该外部路径不属于本次工具请求');return row
  }
  return Object.freeze({root,assertLive,approval(info){
      if(scope&&info.kind==='shell'&&absoluteFileName(info.cwd)){
        const row=rowFor(info.cwd),check=()=>checkRow(row,{kind:'directory',allowMissing:false})
        const t=check(),proof=Object.freeze({})
        terminalApprovals.set(proof,{scope,check,cwd:t.path,command:info.detail,timeoutSeconds:info.timeoutSeconds})
        // A Symbol-keyed host capability survives the managed runner's object
        // spread but cannot appear in JSON/IPC sent by the model or renderer.
        info[terminalDirectoryProof]=proof
      }
      if(scope&&absoluteFileName(info.title)&&info.kind==='file'){
        const row=rowFor(info.title),target=checkRow(row,{kind:'file',allowMissing:true});
        if(!row.local&&info.create===!target.stat)approvals.set(info,{scope,check:()=>checkRow(row,{kind:'file',allowMissing:true}),seal:JSON.stringify(info)})
      }
      return info
    },resolve:(name,opts)=>checkRow(rowFor(name),opts),
    proof:name=>{const row=rowFor(name);checkRow(row,{allowMissing:true});return row.local?{}:{externalParent:row.ids,externalGuidance:instructionSeal(root,row.drive,row.relative)}},
    route:name=>{const row=rowFor(name),t=checkRow(row,{allowMissing:true});return {drive:row.local?root:row.drive,path:row.local||path.relative(row.drive,t.path).split('\\').join('/'),local:!!row.local}},
    validate:()=>{for(const row of new Set(map.values()))checkRow(row,{allowMissing:true})}})
}
export function receiptAccess(workspace,receipts,alive){
  const names=[],saved=new Map()
  for(const r of receipts)for(const f of r.files||[]){
    if(!absoluteFileName(f.path))continue
    check(typeof f.externalParent==='string'&&f.externalParent.length<=8192,'旧收据没有可验证的外部目标，不能恢复')
    const k=key(native(f.path).n)
    check(typeof f.externalGuidance==='string'&&/^[0-9a-f]{64}$/.test(f.externalGuidance),'外部变更的项目说明缺少可信收据')
    check(!saved.has(k)||saved.get(k).parent===f.externalParent&&saved.get(k).guidance===f.externalGuidance,'同一目标的外部收据身份不一致')
    if(!saved.has(k))names.push(f.path)
    saved.set(k,{parent:f.externalParent,guidance:f.externalGuidance})
  }
  return openFileAccess(workspace,names,alive,saved)
}

export function matchesExternalTerminalApproval(info,scope){
  const a=terminalApprovals.get(info?.[terminalDirectoryProof]);if(!a||!scope||a.scope.root!==scope.root||a.scope.profile!==scope.profile||a.scope.sessionId!==scope.sessionId||a.scope.projectId!==scope.projectId||a.cwd!==info.cwd||a.command!==info.detail||a.timeoutSeconds!==info.timeoutSeconds)return false
  try{return a.check().path===info.cwd}catch{return false}
}

export function matchesExternalFileApproval(info,scope){
  const a=approvals.get(info);if(!a||!scope||a.scope.root!==scope.root||a.scope.profile!==scope.profile||a.scope.sessionId!==scope.sessionId||a.scope.projectId!==scope.projectId||a.seal!==JSON.stringify(info))return false
  try{const t=a.check();return t.path===info.title&&info.create===!t.stat}catch{return false}
}
