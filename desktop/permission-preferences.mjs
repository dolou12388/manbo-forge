import {permissionScope} from './permission-policy.mjs'

// Only verified account/Key profiles can own persisted preferences.
// A preference is not a tool grant: a new canonical, active workspace scope
// still has to pass permissionScope and the existing approval classifier.
const ownerOk=db=>!!db?.key&&typeof db.profile==='string'&&/^(?:user-[1-9][0-9]*|key-[a-f0-9]{64})$/.test(db.profile)
const modeOk=v=>v==='default'||v==='full'
const activeOk=(db,s)=>ownerOk(db)&&!!s&&db.active===s.id&&Array.isArray(db.sessions)&&db.sessions.includes(s)&&!s.archived

export function permissionPreferences(db,s){
  const profile=ownerOk(db)?db.profile:''
  const defaults=db?.permissionDefaults
  const globalMode=profile&&defaults&&typeof defaults==='object'&&!Array.isArray(defaults)&&Object.hasOwn(defaults,profile)&&defaults[profile]==='full'?'full':'default'
  let overrideMode='inherit'
  if(activeOk(db,s)&&Object.hasOwn(s,'permissionOverride')){
    const saved=s.permissionOverride
    // A confirmed full-chat preference is bound to the original workspace.
    // Corrupt or mismatched overrides fail closed, not to a global full mode.
    overrideMode=saved?.mode==='full'&&saved.projectId===s.projectId&&saved.root===s.root?'full':'default'
  }
  if(!profile)return {globalMode:'default',overrideMode:'inherit',configuredMode:'default',source:'global'}
  return {globalMode,overrideMode,configuredMode:overrideMode==='inherit'?globalMode:overrideMode,source:overrideMode==='inherit'?'global':'session'}
}
export function setGlobalPermissionPreference(db,mode){
  if(!ownerOk(db)||!modeOk(mode))throw Error('权限配置无效或尚未登录')
  const defaults=db.permissionDefaults
  db.permissionDefaults={...(defaults&&typeof defaults==='object'&&!Array.isArray(defaults)?defaults:{}),[db.profile]:mode}
}
export function setSessionPermissionPreference(db,s,mode){
  if(!activeOk(db,s)||!['default','full','inherit'].includes(mode))throw Error('会话权限配置无效')
  if(mode==='inherit'){delete s.permissionOverride;return}
  if(mode==='default'){s.permissionOverride={mode};return}
  const scope=permissionScope(db,s)
  if(!scope||s.recovery?.length)throw Error('完整访问需要有效、未中断的项目会话')
  s.permissionOverride={mode,projectId:scope.projectId,root:scope.root}
}
export function configuredPermissionScope(db,s){
  if(!activeOk(db,s)||s.recovery?.length||permissionPreferences(db,s).configuredMode!=='full')return null
  return permissionScope(db,s)
}
