// Targeted 0.30 verification through the tool broker and real Node.exe.
// Can be run via node --test or bundled with the same Bun/minification
// settings as the packaged main process before running node on the bundle.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execute,cleanEnv} from './tools.mjs'
import {captureVerificationIntent} from './verification-intent.mjs'
import {permissionScope,permissionDecision,manualTurnReason} from './permission-policy.mjs'

test('actual run_terminal entry, full grant check, checked snapshot and failure fallback',async()=>{
  const base=fs.realpathSync.native(os.tmpdir()),root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'forge-verify-entry-')))
  const put=(file,s)=>fs.writeFileSync(path.join(root,file),s)
  try{
    put('check.cjs',"const assert = require('node:assert/strict');const sum = require('./sum.cjs');assert.equal(sum(2,3),5);console.log('SUM_OK')")
    put('sum.cjs','module.exports=(a,b)=>a-b')
    const session={id:'s',projectId:'p',root},scope=permissionScope({profile:'user-a',active:'s',projects:[{id:'p',root}],sessions:[session]},session)
    const text='sum.cjs 应实现两数相加。请定位并修复错误，只改 sum.cjs，保留现有测试文件。改完运行 node.exe check.cjs，告诉我实际结果。'
    const command='node.exe check.cjs',env=cleanEnv()
    assert(!('NODE_OPTIONS' in env));assert(!('NODE_PATH' in env))
    const intent=captureVerificationIntent(root,text);assert(intent)
    put('sum.cjs','module.exports=(a,b)=>a+b')
    async function call(i,grant,deny=false){
      let policy,asks=0
      const result=await execute(root,'run_terminal',{command,timeoutSeconds:10},async info=>{
        asks++;policy=permissionDecision({scope,grant,info});return !deny&&policy.auto
      },new AbortController().signal,{beforeEffects:()=>true,verificationIntent:()=>i})
      assert.equal(asks,1);return {result,policy}
    }
    const a=await call(intent,scope)
    assert.equal(a.policy.auto,true);assert.match(a.result,/^退出码 0\r?\nSUM_OK/)
    const repeated=await call(intent,scope);assert(!repeated.policy.auto);assert.match(repeated.result,/用户拒绝/)
    const defaultMode=await call(captureVerificationIntent(root,text),null,true);assert(!defaultMode.policy.auto);assert.match(defaultMode.result,/用户拒绝/)
    assert(manualTurnReason({externalInput:true}));const outside=await call(null,scope,true);assert(!outside.policy.auto)
    const before=captureVerificationIntent(root,text);put('check.cjs',fs.readFileSync(path.join(root,'check.cjs'),'utf8')+'\n// changed')
    const changed=await call(before,scope,true);assert(!changed.policy.auto);assert.match(changed.result,/用户拒绝/)
  }finally{
    if(path.dirname(root)!==base||!path.basename(root).startsWith('forge-verify-entry-'))throw Error('unexpected cleanup target')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
