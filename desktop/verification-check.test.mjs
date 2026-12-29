import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {captureVerificationIntent,verificationExecutable} from './verification-intent.mjs'
import {prepareVerification,consumeVerification,verificationProof} from './verification-check.mjs'
import {runTerminal,terminalEnvironment} from './terminal-runtime.mjs'
import {permissionScope,permissionDecision} from './permission-policy.mjs'
const roots=[]
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'forge-verify-')));roots.push(root)
  const session={id:'s1',projectId:'p1',root},scope=permissionScope({profile:'user-10',active:'s1',projects:[{id:'p1',root}],sessions:[session]},session)
  const write=(n,b)=>fs.writeFileSync(path.join(root,n),b)
  write('sum.cjs','module.exports = (a,b) => a+b')
  write('check.cjs',"const assert=require('node:assert/strict');const sum=require('./sum.cjs');assert.equal(sum(2,3),5);assert.equal(sum(-2,7),5);console.log('SUM_OK')")
  const env=terminalEnvironment(),cmd='node.exe check.cjs',prompt='修复后运行项目中已有的 '+cmd+'，报告实际结果。'
  const intent=captureVerificationIntent(root,prompt)
  expect(scope).not.toBeNull();expect(intent).not.toBeNull()
  const plan=(i=intent,c=cmd)=>prepareVerification(i,root,root,c,env)
  return {root,scope,write,cmd,env,prompt,intent,plan}
}
afterEach(()=>{const dir=fs.realpathSync.native(os.tmpdir());for(const root of roots.splice(0)){if(path.dirname(root)!==dir||!path.basename(root).startsWith('forge-verify-'))throw Error('unexpected cleanup target');fs.rmSync(root,{recursive:true,force:true})}})
const policy=(f,info,grant=f.scope)=>permissionDecision({scope:f.scope,grant,info})
test('explicitly requested native read-only arithmetic check: corrected workspace module, one actual process and successful exit',async()=>{
  const f=fixture(),times=[]
  const result=await runTerminal(f.root,{command:f.cmd},async info=>{times.push(policy(f,info));expect(policy(f,info,null).auto).toBe(false);return times[0].auto},new AbortController().signal,{verificationIntent:()=>f.intent})
  expect(times).toEqual([{auto:true,reason:'本轮已指定的只读验证 · Node 快照执行'}]);expect(result).toContain('退出码 0\nSUM_OK')
  expect(f.plan()).toBeNull()
})
test('actual validation failure reports nonzero Node exit with no fake success',async()=>{
  const f=fixture();f.write('sum.cjs','module.exports = (a,b) => a-b')
  const r=await runTerminal(f.root,{command:f.cmd},async info=>policy(f,info).auto,new AbortController().signal,{verificationIntent:()=>f.intent})
  expect(r).toContain('退出码 1');expect(r).not.toContain('SUM_OK')
})
test('read-only document check uses captured UTF-8 including BOM, CRLF and SHA-256',async()=>{
  const f=fixture();f.write('report.md','\uFEFFkeep\r\n20 15 75% [1]\r\n')
  const digest=createHash('sha256').update('keep\r\n').digest('hex')
  f.write('check-doc.cjs',"const assert=require('node:assert/strict');const data=require('node:fs').readFileSync(__dirname+'/report.md','utf8');assert.ok(data.startsWith('\\uFEFF'));const lines=data.slice(1).split('\\r\\n');const changed=lines.splice(1,1)[0];const digest=require('node:crypto').createHash('sha256').update(lines.join('\\r\\n')).digest('hex');assert.equal(digest,'"+digest+"');assert.ok(changed && changed.length<=35);for(const token of ['20','15','75%','[1]'])assert.ok(changed.includes(token),'Missing '+token);console.log('DOC_OK')")
  const command='node.exe check-doc.cjs',i=captureVerificationIntent(f.root,'只改报告。改完运行 '+command+'。')
  const r=await runTerminal(f.root,{command},async info=>policy(f,info).auto,undefined,{verificationIntent:()=>i})
  expect(r).toContain('退出码 0\nDOC_OK');expect(fs.readFileSync(path.join(f.root,'report.md'),'utf8')).toBe('\uFEFFkeep\r\n20 15 75% [1]\r\n')
})
test('default, omitted or ambiguous user intent, extra arguments, unsupported JS and protected resources never get grants',()=>{
  const f=fixture()
  for(const t of ['文档里提到 '+f.cmd,'请不要执行 '+f.cmd,'Should I run '+f.cmd+'?','如果存在则运行 '+f.cmd,'请执行 node.exe check.cjs && node.exe check.cjs','运行 ../check.cjs','请执行 node.exe check.cjs --watch'])expect(captureVerificationIntent(f.root,t)).toBeNull()
  for(const t of [f.cmd+' --watch',f.cmd+'; echo 3','node check.cjs'])expect(f.plan(f.intent,t)).toBeNull()
  for(const code of ["require('node:fs').writeFileSync('result.txt','data')","const assert=require('node:assert/strict');assert.ok(process.cwd())","const assert=require('node:assert/strict');assert.ok(require('../outside.cjs')(1))","const assert=require('node:assert/strict');assert.ok(require('node:fs').readFileSync(__dirname+'/.env','utf8'))","const assert=require('node:assert/strict');assert.ok(fetch('https://example.invalid'))","const assert=require('node:assert/strict');assert.ok(require('local-package'))","const assert=require('node:assert/strict');assert.ok(require('node:fs').readFileSync(__dirname+'/secret.txt','utf8'))"]){
    f.write('check.cjs',code);const i=captureVerificationIntent(f.root,f.prompt);expect(f.plan(i)).toBeNull()
  }
  const fake={kind:'shell',cwd:f.root,timeoutSeconds:60,detail:f.cmd,[verificationProof]:{}}
  expect(policy(f,fake).auto).toBe(false)
})
test('never follow links or shadowed runtime, changed code, revoked permission or unverifiable dependencies',async()=>{
  const f=fixture()
  const old=f.plan();expect(old).not.toBeNull()
  f.write('sum.cjs','module.exports=(a,b)=>a*b')
  expect(consumeVerification(old)).toBeNull()
  const next=captureVerificationIntent(f.root,f.prompt)
  f.write('check.cjs',fs.readFileSync(path.join(f.root,'check.cjs'),'utf8')+'\n// edit')
  expect(f.plan(next)).toBeNull()
  const linkIntent=captureVerificationIntent(f.root,f.prompt)
  fs.linkSync(path.join(f.root,'sum.cjs'),path.join(f.root,'alias.cjs'));expect(f.plan(linkIntent)).toBeNull();fs.unlinkSync(path.join(f.root,'alias.cjs'))
  f.write('node.exe','not a runtime');expect(verificationExecutable(f.root,{Path:f.root+path.delimiter+f.env.Path})).toBeNull()
  let active=linkIntent
  await expect(runTerminal(f.root,{command:f.cmd},async info=>{expect(policy(f,info).auto).toBe(true);active=null;return true},undefined,{verificationIntent:()=>active})).rejects.toThrow(/未执行/)
})
test('runtime uses captured bytes even if local files subsequently change',async()=>{
  const f=fixture(),proof=f.plan(),run=consumeVerification(proof);expect(run).not.toBeNull()
  f.write('sum.cjs','module.exports=(a,b)=>a-b')
  const {spawnSync}=await import('node:child_process')
  const out=spawnSync(run.exe,['--input-type=commonjs','-'],{cwd:run.cwd,env:f.env,input:run.stdin,encoding:'utf8',windowsHide:true,timeout:10000})
  expect(out.status).toBe(0);expect(out.stdout.trim()).toBe('SUM_OK');expect(consumeVerification(proof)).toBeNull()
})
