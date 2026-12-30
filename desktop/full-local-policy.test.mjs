import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {permissionScope,permissionDecision,manualTurnReason} from './permission-policy.mjs'
import {permissionPreferences,configuredPermissionScope,setGlobalPermissionPreference,setSessionPermissionPreference} from './permission-preferences.mjs'
import {openFileAccess} from './external-files.mjs'
import {explicitlyRequestedCommand,fullLocalCommandRisk} from './full-local-policy.mjs'
import {criticalKind,toolStatus} from './task-outcome.mjs'

const exact='python -B -X utf8 -m unittest discover -s tools\\protocol_lab\\tests -p "test_*.py"'
function fixture(fn){
 const base=fs.realpathSync.native(os.tmpdir()),dir=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'forge-full-v3-')))
 const root=path.join(dir,'project'),external=path.join(dir,'外部 测试')
 try{
  fs.mkdirSync(root);fs.mkdirSync(external)
  const s={id:'chat',root,projectId:'project'},db={profile:'user-440',key:'fixture',active:s.id,sessions:[s],projects:[{id:s.projectId,root}]}
  const scope=permissionScope(db,s),op=(command,cwd=root)=>({kind:'shell',detail:command,cwd,timeoutSeconds:1800,managedTerminal:true})
  setSessionPermissionPreference(db,s,'full');const grant=configuredPermissionScope(db,s)
  const decision=(info,g=grant)=>permissionDecision({grant:g,scope,info})
  return fn({scope,grant,db,s,root,external,op,decision})
 }finally{if(path.dirname(dir)!==base||!path.basename(dir).startsWith('forge-full-v3-'))throw Error('outside fixture');fs.rmSync(dir,{recursive:true,force:true})}
}
test('0.32.1 exact command reproduces old whitelist block; v3 grants arbitrary normal development commands, default manual',()=>fixture(({scope,grant,op,decision})=>{
 expect(grant.policyVersion).toBe(3)
 const old={...scope,policyVersion:2},same=op(exact)
 expect(decision(same,old)).toEqual({auto:false,reason:'此命令或参数未列入完整访问的自动执行范围，请核对工作目录和操作内容。'})
 for(const command of [exact,
  'python -B -X utf8 scripts\\combine.py --custom "中文 文件.txt"',
  'node.exe ".\\build custom.cjs" --profile=preview',
  'npm.cmd run team-specific-task -- --name "blue app"',
  '$result = Get-ChildItem -LiteralPath .; $result | Where-Object { $_.Extension -eq ".txt" } | Select-Object Name',
  'Get-Content -LiteralPath "中文 文件.txt" | Set-Content -LiteralPath "output.txt"',
  'Invoke-RestMethod -Method Get -Uri http://127.0.0.1:54321/health',
  'Get-Content -LiteralPath ../shared/README.md',
  '  go test ./... -run "TestFeature.*"\n  Write-Output "done"',
  'Write-Output "git push; rm is a test label"',
  'node.exe custom.cjs ssh',
  'python -c "print(\"Remove-Item\")"',
  'ssh -V; git status; git log -1',
  'ssh example.invalid "docker ps"',
  'ssh example.invalid "systemctl status demo"',
  'scp user@example.invalid:/public/build.zip .',
  'scp "user@example.invalid:/public/test file.txt" .',
  'schtasks /query',
  'reg query HKCU\\Software',
  'git push --help',
  'npm publish --help',
  'Remove-Item -LiteralPath "temporary-test-output.tmp"',
  'Invoke-RestMethod -Method Get -Uri https://example.invalid/public'
 ]){
   const r=decision(op(command));expect(r.auto,command).toBe(true);expect(r.reason).toBe('当前会话已确认的本机完整访问')
   expect(decision(op(command),null).auto).toBe(false)
   expect(decision(op(command),{...grant,sessionId:'other'}).auto).toBe(false)
 }
 // These are policy-only strings. No destructive, sensitive or remote
 // action is ever executed by a unit test.
 for(const command of ['Remove-Item -LiteralPath temp.txt -Recurse -Force','git reset --hard','git push origin main','git push origin main --force','npm publish','ssh example.invalid "systemctl restart demo"','scp .\\report.txt user@example.invalid:/public/report.txt','Invoke-RestMethod -Method Post -Uri https://example.invalid/api','Get-Content -LiteralPath .env','runas /user:Administrator cmd.exe','Write-Output ok; Remove-Item -LiteralPath temp.txt -Force','powershell.exe -EncodedCommand AAAA']){
   const blocked=decision(op(command));expect(blocked.auto,command).toBe(false);expect(blocked.forbidden,command).toBe(true)
   const def=decision(op(command),null);expect(def.auto).toBe(false);expect(def.forbidden).toBeUndefined()
 }
 for(const info of [{...same,timeoutSeconds:1801},{...same,cwd:scope.root+'\\..'},{...same,detail:''}])expect(decision(info).auto).toBe(false)
 expect(manualTurnReason({documentTurn:true,referenceTurn:true},grant)).toBe('')
 for(const j of [{recoveryRun:true},{externalInput:true},{graphMode:true},{answer:{team:true}},{answer:{autoLimit:1}}])expect(manualTurnReason(j,grant)).not.toBe('')
}))
test('explicit current user command distinguishes recognized remote change from ordinary reads; policy-only no network effects',()=>fixture(({scope,grant,op})=>{
 const cases=['git push origin main','ssh example.invalid "systemctl restart demo"','scp .\\report.txt user@example.invalid:/public/report.txt','Invoke-RestMethod -Method Post -Uri https://example.invalid/api -Body "test"']
 for(const command of cases){
   for(const text of [command,'执行 '+command,'请运行：'+command,'run '+command])expect(explicitlyRequestedCommand(text,command)).toBe(true)
   for(const text of ['不要运行 '+command,'检查一下 '+command,'以前曾执行 '+command,'参考资料：'+command,command+'; other'])expect(explicitlyRequestedCommand(text,command)).toBe(false)
   expect(permissionDecision({grant,scope,info:op(command)}).forbidden,command).toBe(true)
   expect(permissionDecision({grant,scope,info:op(command),explicitExternal:true}).auto,command).toBe(true)
   expect(permissionDecision({grant:null,scope,info:op(command),explicitExternal:true}).auto,command).toBe(false)
 }
 for(const c of ['git push origin main --force','git push origin main -f','ssh example.invalid "rm -rf tmp"','ssh example.invalid "git reset --hard"','Get-Content .env','Remove-Item test -Recurse','git --version; Remove-Item -LiteralPath "D:\\"','ssh -V; Remove-Item "test/*.tmp"','Invoke-RestMethod -Uri https://user:secret@example.invalid/a'])expect(fullLocalCommandRisk(c,{explicitExternal:true}),c).not.toBe('')
 const t={phase:'not_executed',decision:'not_granted',hostIssue:'fullLocalForbidden'}
 const status=toolStatus(t,{state:'rejected'});expect(status).toBe('未执行 · 完整访问策略禁止');expect(criticalKind(t,status)).toBe('未执行')
}))
test('v2 full persisted in profile or session is not v3 consent; root/scope/owner binding survives v3 save',()=>fixture(({db,s,root})=>{
 db.permissionDefaults={[db.profile]:'full-v2'}
 s.permissionOverride={mode:'full',policyVersion:2,owner:db.profile,projectId:s.projectId,root}
 expect(configuredPermissionScope(db,s)).toBeNull()
 delete s.permissionOverride;expect(permissionPreferences(db,s).configuredMode).toBe('default')
 setGlobalPermissionPreference(db,'full');expect(db.permissionDefaults[db.profile]).toBe('full-v3');expect(configuredPermissionScope(db,s).policyVersion).toBe(3)
 setSessionPermissionPreference(db,s,'full');db.profile='user-441';expect(configuredPermissionScope(db,s)).toBeNull()
}))
test('absolute terminal cwd needs an exact current host proof; serialized, altered or revoked proof fails',()=>fixture(({root,external,scope,grant,op,decision})=>{
 let live=true
 const access=openFileAccess(root,[external],()=>live,undefined,grant)
 const info=access.approval(op(exact,external))
 expect(decision(op(exact,external)).auto).toBe(false)
 expect(decision(info).auto).toBe(true)
 expect(decision({...info,managedTerminal:true}).auto).toBe(true)
 expect(decision(JSON.parse(JSON.stringify(info))).auto).toBe(false)
 expect(decision({...info,detail:'different command'}).auto).toBe(false)
 expect(decision({...info,timeoutSeconds:10}).auto).toBe(false)
 live=false;expect(decision(info).auto).toBe(false)
}))
test('normal text-file extension, authorization source, CI and executable source text need not be pre-registered, real boundaries remain',()=>fixture(({root,decision,grant})=>{
 const info={kind:'file',title:'new.fixture-extension',detail:'--- previous\n+++ next\n+#!/usr/bin/env node\n+hello',create:true,delete:false,transaction:{id:randomUUID(),index:1,total:1,undo:false}}
 expect(decision(info).auto).toBe(true)
 expect(decision(info,null).auto).toBe(false)
 fs.mkdirSync(path.join(root,'.github'));fs.mkdirSync(path.join(root,'.github','workflows'));fs.writeFileSync(path.join(root,'ordinary.txt'),'temporary fixture')
 for(const title of ['auth.ts','security-policy.json','.github/workflows/deploy.yml'])expect(decision({...info,title}).auto,title).toBe(true)
 expect(decision({...info,title:'credentials.json'}).forbidden).toBe(true)
 expect(decision({...info,title:'AGENTS.md'}).forbidden).toBe(true)
 const deletion={...info,title:'ordinary.txt',create:false,delete:true}
 expect(decision(deletion).auto).toBe(true)
 expect(decision(deletion,null).auto).toBe(false)
 expect(decision({...deletion,transaction:{...deletion.transaction,total:2}}).forbidden).toBe(true)
 expect(decision({...info,transaction:{...info.transaction,undo:true}}).forbidden).toBe(true)
}))
