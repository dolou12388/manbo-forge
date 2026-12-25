import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {permissionPreferences,setGlobalPermissionPreference,setSessionPermissionPreference,configuredPermissionScope,bindPendingPermissionPreference} from './permission-preferences.mjs'
import {permissionDecision} from './permission-policy.mjs'
const roots=[]
function setup(){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'manbo-perm-prefs-')));roots.push(root)
 const a={id:'s-a',projectId:'p-a',root},b={id:'s-b',projectId:'p-a',root},c={id:'rootless',projectId:null,root:''}
 return {a,b,c,db:{key:'fixture',profile:'user-1',active:a.id,sessions:[a,b,c],projects:[{id:'p-a',root}]}}
}
afterEach(()=>{for(const r of roots.splice(0)){if(!path.basename(r).startsWith('manbo-perm-prefs-')||path.dirname(r)!==fs.realpathSync.native(os.tmpdir()))throw Error('fixture boundary');fs.rmdirSync(r)}})
test('legacy and unset settings default; global inherits across conversations and restart',()=>{
 const {a,b,db}=setup()
 expect(permissionPreferences(db,a)).toEqual({globalMode:'default',overrideMode:'inherit',configuredMode:'default',source:'global'})
 expect(configuredPermissionScope(db,a)).toBeNull()
 setGlobalPermissionPreference(db,'full')
 expect(configuredPermissionScope(db,a)?.sessionId).toBe(a.id)
 db.active=b.id
 expect(configuredPermissionScope(db,b)?.sessionId).toBe(b.id)
 const reopened=JSON.parse(JSON.stringify(db))
 expect(configuredPermissionScope(reopened,reopened.sessions[1])?.sessionId).toBe(b.id)
})
test('chat override wins; changing global never rewrites override; inherit returns to global',()=>{
 const {a,b,db}=setup()
 setGlobalPermissionPreference(db,'full')
 setSessionPermissionPreference(db,a,'default')
 expect(configuredPermissionScope(db,a)).toBeNull()
 db.active=b.id
 expect(configuredPermissionScope(db,b)?.sessionId).toBe(b.id)
 setSessionPermissionPreference(db,b,'full')
 setGlobalPermissionPreference(db,'default')
 expect(configuredPermissionScope(db,b)?.sessionId).toBe(b.id)
 db.active=a.id;expect(permissionPreferences(db,a).overrideMode).toBe('default')
 setGlobalPermissionPreference(db,'full')
 setSessionPermissionPreference(db,a,'inherit')
 expect(configuredPermissionScope(db,a)?.sessionId).toBe(a.id)
})
test('rootless/recovery/changed project/scope and cross profile fail closed; classifier unchanged',()=>{
 const {a,b,c,db}=setup()
 setGlobalPermissionPreference(db,'full')
 setSessionPermissionPreference(db,a,'full')
 expect(permissionDecision({grant:configuredPermissionScope(db,a),scope:configuredPermissionScope(db,a),info:{kind:'mcp'}}).auto).toBe(false)
 expect(permissionDecision({grant:configuredPermissionScope(db,a),scope:configuredPermissionScope(db,a),info:{kind:'browser'}}).auto).toBe(false)
 a.recovery=['turn'];expect(configuredPermissionScope(db,a)).toBeNull();delete a.recovery
 a.projectId='invalid';expect(configuredPermissionScope(db,a)).toBeNull();a.projectId='p-a'
 db.active=c.id;expect(configuredPermissionScope(db,c)).toBeNull();setSessionPermissionPreference(db,c,'full');expect(permissionPreferences(db,c).configuredMode).toBe('full');expect(configuredPermissionScope(db,c)).toBeNull()
 db.active=b.id;db.profile='user-2'
 expect(permissionPreferences(db,b).globalMode).toBe('default')
 expect(configuredPermissionScope(db,b)).toBeNull()
 db.key='';expect(()=>setGlobalPermissionPreference(db,'full')).toThrow()
})
test('corrupt overrides and forged inactive sessions never broaden permission',()=>{
 const {a,b,db}=setup()
 setGlobalPermissionPreference(db,'full')
 a.permissionOverride={mode:'full',projectId:'elsewhere',root:a.root}
 expect(configuredPermissionScope(db,a)).toBeNull()
 expect(()=>setSessionPermissionPreference(db,b,'full')).toThrow()
 expect(()=>setSessionPermissionPreference(db,a,'unsafe')).toThrow()
 expect(()=>setGlobalPermissionPreference(db,'unsafe')).toThrow()
})

test('independent chat can confirm full preference without any project grant; bind only its first explicitly chosen workspace',()=>{
 const {a,b,c,db}=setup()
 db.active=c.id;setSessionPermissionPreference(db,c,'full')
 expect(c.permissionOverride.pending).toBe(true)
 expect(permissionPreferences(db,c).overrideMode).toBe('full')
 expect(configuredPermissionScope(db,c)).toBeNull()
 expect(bindPendingPermissionPreference(db,c)).toBe(false)
 c.projectId=a.projectId;c.root=a.root
 // Without explicit binding, even an assigned root does not silently authorize.
 expect(configuredPermissionScope(db,c)).toBeNull()
 expect(bindPendingPermissionPreference(db,c)).toBe(true)
 expect(configuredPermissionScope(db,c)?.sessionId).toBe(c.id)
 expect(c.permissionOverride.pending).toBeUndefined()
 c.projectId='changed';expect(bindPendingPermissionPreference(db,c)).toBe(false)
 expect(configuredPermissionScope(db,c)).toBeNull()
 db.active=b.id;expect(permissionPreferences(db,b).configuredMode).toBe('default')
})