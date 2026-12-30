import {test,expect} from 'bun:test'
import {mkdtempSync,mkdirSync,writeFileSync,realpathSync,rmSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {permissionScope,permissionDecision,attachmentInspection} from './permission-policy.mjs'
import {permissionPreferences,setSessionPermissionPreference,setGlobalPermissionPreference,configuredPermissionScope,bindPendingPermissionPreference} from './permission-preferences.mjs'
function fixture(fn){
 const base=realpathSync.native(os.tmpdir()),root=realpathSync.native(mkdtempSync(path.join(base,'forge-local-development-')))
 try{
  mkdirSync(path.join(root,'tests'))
  for(const file of ['README.md','verify.cjs','tests/app.test.cjs','tests/test_local.py'])writeFileSync(path.join(root,file),'fixture')
  writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{'our-offline-gate':'node verify.cjs','publish':'node verify.cjs','sensitive':'npm publish'}}))
  const s={id:'session-a',projectId:'project-a',root},db={active:s.id,profile:'user-331',key:'offline-fixture',sessions:[s],projects:[{id:s.projectId,root}]}
  const info=detail=>({kind:'shell',detail,cwd:root,timeoutSeconds:3}),scope=permissionScope(db,s)
  return fn({root,db,s,info,scope})
 }finally{if(path.dirname(root)!==base||!path.basename(root).startsWith('forge-local-development-'))throw Error('unexpected fixture path');rmSync(root,{recursive:true,force:true})}
}
test('legacy consent and foreign/global overrides cannot silently enable expanded permissions',()=>fixture(({db,s})=>{
 db.permissionDefaults={[db.profile]:'full'};expect(configuredPermissionScope(db,s)).toBeNull()
 s.permissionOverride={mode:'full',projectId:s.projectId,root:s.root};expect(configuredPermissionScope(db,s)).toBeNull()
 setGlobalPermissionPreference(db,'full');expect(configuredPermissionScope(db,s)).toBeNull()
 delete s.permissionOverride;expect(configuredPermissionScope(db,s).policyVersion).toBe(3)
 setSessionPermissionPreference(db,s,'full');db.profile='user-88';expect(configuredPermissionScope(db,s)).toBeNull()
 s.permissionOverride={mode:'full',pending:true,root:'',projectId:null};expect(bindPendingPermissionPreference(db,s)).toBe(false)
 expect(permissionPreferences(db,s).configuredMode).toBe('default')
}))
test('legacy v2 command classifier supports project-defined names, compound steps, selected tests and loopback health; default and legacy do not',()=>fixture(({root,db,s,scope,info})=>{
 setSessionPermissionPreference(db,s,'full');const grant={...scope,policyVersion:2}
 for(const cmd of ['Get-Content -LiteralPath README.md -TotalCount 2','Get-Content -LiteralPath README.md | Select-Object -First 1','pwd','node.exe --version','go version','node --check verify.cjs','node --test tests/app.test.cjs','python -m pytest tests/test_local.py -q','npm.cmd run our-offline-gate','node --check verify.cjs; npm.cmd run our-offline-gate','Invoke-WebRequest -UseBasicParsing -Method Head -MaximumRedirection 0 -TimeoutSec 3 -Uri http://127.0.0.1:31234/health']){
  const action=info(cmd);expect(permissionDecision({grant,scope,info:action}).auto,cmd).toBe(true)
  for(const g of [scope,null,{...grant,sessionId:'other'}])expect(permissionDecision({grant:g,scope,info:action}).auto,cmd).toBe(false)
 }
 for(const cmd of ['npm.cmd run sensitive','npm.cmd run publish','node --test ../other.cjs','node --check missing.js','Get-Content -LiteralPath .env','Get-Content -LiteralPath ../other/README.md','Get-Content -LiteralPath README.md | Out-File leak.txt','npm.cmd run our-offline-gate; Remove-Item note.txt','npm.cmd run our-offline-gate;','node --check verify.cjs > changed','Invoke-WebRequest https://example.invalid','Invoke-WebRequest -UseBasicParsing -Method Head -MaximumRedirection 4 -TimeoutSec 3 -Uri http://127.0.0.1:31234/health']){
  expect(permissionDecision({grant,scope,info:info(cmd)}).auto,cmd).toBe(false)
 }
 expect(attachmentInspection({imageTurn:true},info('Get-Content -LiteralPath README.md'),grant)).toBe(true)
 expect(attachmentInspection({referenceTurn:true},info('node --test tests/app.test.cjs'),grant)).toBe(false)
 expect(attachmentInspection({replyTurn:true,externalInput:true},info('pwd'),grant)).toBe(false)
}))
