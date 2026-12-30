import {permissionScope} from './permission-policy.mjs'

import {fullLocalPolicyVersion} from './full-local-policy.mjs'

// Only verified account/Key profiles can own persisted preferences.
// A preference is not a tool grant: a new canonical, active workspace scope
// still has to pass permissionScope and the existing approval classifier.
const ownerOk=db=>!!db?.key&&typeof db.profile==='string'&&/^(?:user-[1-9][0-9]*|key-[a-f0-9]{64})$/.test(db.profile)
// A new grant changes the scope of the owner’s consent. Never interpret the old
// persisted bare “full” as acceptance of these expanded development permissions.
export const fullPolicyVersion=fullLocalPolicyVersion
const fullSetting='full-v3'
const modeOk=v=>v==='default'||v==='full'
const activeOk=(db,s)=>ownerOk(db)&&!!s&&db.active===s.id&&Array.isArray(db.sessions)&&db.sessions.includes(s)&&!s.archived

export function permissionPreferences(db,s){
  const profile=ownerOk(db)?db.profile:''
  const defaults=db?.permissionDefaults
  const globalMode=profile&&defaults&&typeof defaults==='object'&&!Array.isArray(defaults)&&Object.hasOwn(defaults,profile)&&defaults[profile]===fullSetting?'full':'default'
  let overrideMode='inherit'
  if(activeOk(db,s)&&Object.hasOwn(s,'permissionOverride')){
    const saved=s.permissionOverride
    // A confirmed full-chat preference is bound to the original workspace.
    // Corrupt or mismatched overrides fail closed, not to a global full mode.
    const pendingRootless=saved?.pending===true&&!s.root&&!s.projectId&&saved.projectId===null&&saved.root===''
    overrideMode=saved?.mode==='full'&&saved.policyVersion===fullPolicyVersion&&saved.owner===profile&&(pendingRootless||(saved.pending!==true&&saved.projectId===s.projectId&&saved.root===s.root))?'full':'default'
  }
  if(!profile)return {globalMode:'default',overrideMode:'inherit',configuredMode:'default',source:'global'}
  return {globalMode,overrideMode,configuredMode:overrideMode==='inherit'?globalMode:overrideMode,source:overrideMode==='inherit'?'global':'session'}
}
export function setGlobalPermissionPreference(db,mode){
  if(!ownerOk(db)||!modeOk(mode))throw Error('权限配置无效或尚未登录')
  const defaults=db.permissionDefaults
  db.permissionDefaults={...(defaults&&typeof defaults==='object'&&!Array.isArray(defaults)?defaults:{}),[db.profile]:mode==='full'?fullSetting:mode}
}
export function setSessionPermissionPreference(db,s,mode){
  if(!activeOk(db,s)||!['default','full','inherit'].includes(mode))throw Error('会话权限配置无效')
  if(mode==='inherit'){delete s.permissionOverride;return}
  if(mode==='default'){s.permissionOverride={mode};return}
  if(s.recovery?.length)throw Error('完整访问需要未中断的会话')
  // A rootless conversation can select its own preference. It receives no
  // filesystem/terminal grant. Only a later explicit first workspace choice
  // in this same conversation can bind this pending configuration.
  if(!s.root&&!s.projectId){
    s.permissionOverride={mode,policyVersion:fullPolicyVersion,owner:db.profile,projectId:s.projectId||null,root:s.root||'',pending:true}
    return
  }
  const scope=permissionScope(db,s)
  if(!scope)throw Error('完整访问需要有效的项目工作区')
  s.permissionOverride={mode,policyVersion:fullPolicyVersion,owner:db.profile,projectId:scope.projectId,root:scope.root}
}
export function bindPendingPermissionPreference(db,s){
  const previous=s?.permissionOverride
  if(!activeOk(db,s)||previous?.mode!=='full'||previous.policyVersion!==fullPolicyVersion||previous.owner!==db.profile||previous.pending!==true||previous.projectId!==null||previous.root!==''||s.recovery?.length)return false
  const scope=permissionScope(db,s)
  if(!scope)return false
  s.permissionOverride={mode:'full',policyVersion:fullPolicyVersion,owner:db.profile,projectId:scope.projectId,root:scope.root}
  return true
}
export function configuredPermissionScope(db,s){
  if(!activeOk(db,s)||s.recovery?.length||permissionPreferences(db,s).configuredMode!=='full')return null
  const scope=permissionScope(db,s)
  return scope?Object.freeze({...scope,policyVersion:fullPolicyVersion}):null
}
