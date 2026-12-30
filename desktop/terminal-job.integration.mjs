import {test,afterEach} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {terminalControlFilter} from './terminal-job.mjs'
import {prepareTerminal,terminalOutputLimit} from './terminal-runtime.mjs'
import {discoverGuidance,GuidanceTurn} from './guidance-runtime.mjs'
const fixtures=[],active=new Set()
const wait=ms=>new Promise(r=>setTimeout(r,ms))
function fixture(){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'manbo-p743-job-')))
  fixtures.push(root);return root
}
async function until(fn,ms=45000){const at=Date.now()+ms;while(Date.now()<at){if(fn())return;await wait(40)}throw Error('fixture timed out')}
function pidExists(pid){try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
function readPid(root,file){try{const n=Number(fs.readFileSync(path.join(root,file),'utf8').trim());return Number.isInteger(n)&&n>0?n:0}catch(e){if(e.code==='ENOENT'||e.code==='EBUSY')return 0;throw e}}
async function start(root,args,options={}){
  const ctrl=new AbortController(), prepared=await prepareTerminal(root,args,async()=>true,ctrl.signal)
  const entry={ctrl,promise:prepared.run(ctrl.signal,options)}
  active.add(entry);entry.promise.then(()=>active.delete(entry),()=>active.delete(entry));return entry
}
// Real Windows/C# helper, with a test-only, isolated preparation delay or
// failure inserted in a copy. No product delay config or fake control record.
async function transformedTerminalFixture(root,transform){
  const dir=path.dirname(fileURLToPath(import.meta.url)),out=path.join(root,'fixture-runtime')
  fs.mkdirSync(out)
  const source=fs.readFileSync(path.join(dir,'terminal-job.mjs'),'utf8').replaceAll('\r\n','\n')
  const helper=path.join(out,'terminal-job.mjs')
  const remap=(text,redirect={})=>text.replace(/from '\.\/([^']+)'/g,(_,name)=>'from '+JSON.stringify(pathToFileURL(redirect[name]||path.join(dir,name)).href))
  fs.writeFileSync(helper,remap(transform(source)))
  const runtime=path.join(out,'terminal-runtime.mjs')
  fs.writeFileSync(runtime,remap(fs.readFileSync(path.join(dir,'terminal-runtime.mjs'),'utf8'),{'terminal-job.mjs':helper}))
  return (await import(pathToFileURL(runtime).href)).prepareTerminal
}
function preparationFixture(root,preparation){
  assert(['Start-Sleep -Seconds 34','Start-Sleep -Seconds 3',"throw 'synthetic initialization failure'"].includes(preparation))
  return transformedTerminalFixture(root,source=>{
    const marker='try {\n Add-Type -Language CSharp'
    assert.equal(source.split(marker).length,2)
    return source.replace(marker,'try {\n '+preparation+'\n Add-Type -Language CSharp')
  })
}
function launchNotificationFixture(root,placement){
  assert(['before','after'].includes(placement))
  return transformedTerminalFixture(root,source=>{
    const marker='launched=true;Record("STARTED "+p.pid);'
    assert.equal(source.split(marker).length,2)
    return source.replace(marker,placement==='before'?'launched=true;Thread.Sleep(9000);Record("STARTED "+p.pid);':marker+'Thread.Sleep(1200);')
  })
}
afterEach(async()=>{
  const pending=[...active];for(const p of pending)p.ctrl.abort();await Promise.allSettled(pending.map(p=>p.promise))
  for(const dir of fixtures.splice(0)){
    assert.equal(path.dirname(dir).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase())
    assert(path.basename(dir).startsWith('manbo-p743-job-'))
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100})
  }
})
test('one-shot approval, original PID, exact cwd, nonzero exit, bounded merged output and credential environment',{timeout:90000},async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  const secret='MANBO_P743_SECRET_SENTINEL';process.env[secret]='MUST-NOT-LEAK'
  const command="Add-Content 'once.txt' $PID; Write-Output ('x'*25000); Write-Output 'RESULT'; if ($env:MANBO_P743_SECRET_SENTINEL) { Write-Output $env:MANBO_P743_SECRET_SENTINEL }; exit 7"
  let approval,pid
  try{
    const p=await prepareTerminal(root,{command,cwd:'sub',timeoutSeconds:60},async a=>{approval=a;return true})
    assert.equal(approval.detail,command);assert.equal(approval.cwd,sub);assert.equal(approval.timeoutSeconds,60)
    const r=await p.run(undefined,{onLaunched:e=>{pid=e.pid}})
    assert.equal(r.phase,'failed');assert.equal(r.exitCode,7);assert.equal(r.treeSettled,true);assert.equal(r.launched,true)
    assert.equal(readPid(sub,'once.txt'),pid);assert(r.output.includes('RESULT'));assert(!r.output.includes('MUST-NOT-LEAK'))
    assert(r.truncated&&r.output.length<=terminalOutputLimit)
    await assert.rejects(p.run(),/不会重新提交/)
    assert.equal(fs.readFileSync(path.join(sub,'once.txt'),'utf8').trim().split(/\r?\n/).length,1)
  }finally{delete process.env[secret]}
})
test('slow native initialization sends the approved command only after helper READY; runtime begins at actual launch',{timeout:125000},async()=>{
  const root=fixture(),pids=[],command="Add-Content 'once.txt' $PID; [Console]::Error.WriteLine('MANBO_JOB READY'); Write-Output 'RESULT'; exit 7"
  const prepare=await preparationFixture(root,'Start-Sleep -Seconds 34')
  let approvals=0
  const p=await prepare(root,{command,timeoutSeconds:8},async a=>{approvals++;assert.equal(a.detail,command);assert.equal(a.timeoutSeconds,8);return true})
  const at=performance.now(),r=await p.run(undefined,{onLaunched:e=>pids.push(e.pid)})
  assert(performance.now()-at>=34000,'native setup was actually delayed beyond the former launch watchdog')
  assert.equal(r.launched,true);assert.equal(r.treeSettled,true);assert.equal(r.phase,'failed');assert.equal(r.exitCode,7)
  assert(r.output.includes('RESULT'));assert.equal(approvals,1);assert.equal(pids.length,1)
  assert.deepEqual(fs.readFileSync(path.join(root,'once.txt'),'utf8').trim().split(/\r?\n/),[String(pids[0])])
  await assert.rejects(p.run(),/不会重新提交/)
})
test('cancel during real helper initialization never submits command bytes or creates a command process',{timeout:25000},async()=>{
  const root=fixture(),ctrl=new AbortController()
  const prepare=await preparationFixture(root,'Start-Sleep -Seconds 3')
  const p=await prepare(root,{command:"Set-Content 'should-not-run.txt' 'bad'",timeoutSeconds:8},async()=>true,ctrl.signal)
  let launches=0
  const at=performance.now(),timer=setTimeout(()=>ctrl.abort(),250)
  let r
  try{r=await p.run(ctrl.signal,{onLaunched:()=>launches++})}finally{clearTimeout(timer)}
  assert(performance.now()-at<5000,'cancel must not wait for slow native initialization')
  assert.equal(r.phase,'cancelled');assert.equal(r.launched,false);assert.equal(r.treeSettled,true)
  assert.equal(launches,0);assert(!fs.existsSync(path.join(root,'should-not-run.txt')))
  await assert.rejects(p.run(),/不会重新提交/)
})
test('real helper initialization failure is a safe not-started failure, not a cancellation or replay',{timeout:45000},async()=>{
  const root=fixture()
  const prepare=await preparationFixture(root,"throw 'synthetic initialization failure'")
  const p=await prepare(root,{command:"Set-Content 'should-not-run.txt' 'bad'",timeoutSeconds:8},async()=>true)
  const r=await p.run()
  assert.equal(r.phase,'failed');assert.equal(r.launched,false);assert.equal(r.treeSettled,true);assert.equal(r.exitCode,null)
  assert(!fs.existsSync(path.join(root,'should-not-run.txt')))
  await assert.rejects(p.run(),/不会重新提交/)
})
test('abort in the real native resume-to-monitor window terminates the tree instead of skipping TerminateJobObject',{timeout:45000},async()=>{
  const root=fixture(),ctrl=new AbortController()
  const prepare=await launchNotificationFixture(root,'after')
  const p=await prepare(root,{command:"Start-Sleep -Seconds 4; Set-Content 'after-abort.txt' 'bad'",timeoutSeconds:20},async()=>true,ctrl.signal)
  let pid
  const r=await p.run(ctrl.signal,{onLaunched:e=>{pid=e.pid;ctrl.abort()}})
  assert(pid);assert.equal(r.phase,'cancelled');assert.equal(r.treeSettled,true);assert.equal(r.launched,true)
  assert(!pidExists(pid));assert(!fs.existsSync(path.join(root,'after-abort.txt')))
})
test('actual resume deadline is not restarted by a late STARTED notification from native helper',{timeout:60000},async()=>{
  const root=fixture(),prepare=await launchNotificationFixture(root,'before')
  const p=await prepare(root,{command:"Start-Sleep -Seconds 60; Set-Content 'past-deadline.txt' 'bad'",timeoutSeconds:8},async()=>true)
  let pid,notice
  const r=await p.run(undefined,{onLaunched:e=>{pid=e.pid;notice=performance.now()}})
  // The controlled fixture delays the native notification by nine seconds
  // AFTER ResumeThread. Its elapsed budget must already be exhausted,
  // rather than granting another eight seconds from the delayed receipt.
  assert(pid&&notice);assert(performance.now()-notice<5000)
  assert.equal(r.phase,'unknown');assert.equal(r.reasonCode,'timeout');assert.equal(r.treeSettled,true)
  assert(!pidExists(pid));assert(!fs.existsSync(path.join(root,'past-deadline.txt')))
})
test('actual AGENTS.md guidance changed between approval and READY blocks command submission',{timeout:45000},async()=>{
  const root=fixture(),project=path.join(root,'project'),global=path.join(root,'global')
  fs.mkdirSync(project);fs.mkdirSync(global);fs.writeFileSync(path.join(project,'AGENTS.md'),'ORIGINAL')
  const args={command:"Set-Content 'never-submitted.txt' 'bad'",cwd:'.',timeoutSeconds:8}
  const session={id:'fixture-ready-scope',root:project,messages:[]}
  const guidance=new GuidanceTurn({session,catalog:discoverGuidance(global,project).catalog,secrets:[]})
  guidance.prepare();assert.equal(guidance.beforeWorkspace('run_terminal',args,true).blocked,false)
  const prepare=await preparationFixture(root,'Start-Sleep -Seconds 3')
  const p=await prepare(project,args,async()=>true)
  let checks=0,launches=0
  const timer=setTimeout(()=>fs.writeFileSync(path.join(project,'AGENTS.md'),'CHANGED-DURING-PREPARATION'),250)
  let r
  try{r=await p.run(undefined,{beforeEffects:()=>{checks++;return guidance.stillReviewed('run_terminal',args)},onLaunched:()=>launches++})}finally{clearTimeout(timer)}
  assert.equal(checks,2);assert.equal(launches,0);assert.equal(r.phase,'failed');assert.equal(r.reasonCode,'guidance-changed');assert.equal(r.launched,false);assert.equal(r.treeSettled,true)
  assert(!fs.existsSync(path.join(project,'never-submitted.txt')));await assert.rejects(p.run(),/不会重新提交/)
})
test('declared output preimage is taken only at actual READY submission; preparation-time mutation is not a delivery',{timeout:45000},async()=>{
  const outer=fixture(),root=path.join(outer,'project');fs.mkdirSync(root)
  const {randomUUID}=await import('node:crypto')
  const {keyProfile}=await import('./runtime-state.mjs'),{planCommandOutputs}=await import('./delivery-files.mjs')
  const id=randomUUID(),s={id:randomUUID(),projectId:randomUUID(),root,messages:[]}
  const db={key:'offline-fixture-key',profile:keyProfile('offline-fixture-key'),active:s.id,sessions:[s],projects:[{id:s.projectId,root}]}
  const file=path.join(root,'离线验收报告（详细版）.docx')
  fs.writeFileSync(file,'before preparation')
  const prepare=await preparationFixture(outer,'Start-Sleep -Seconds 3')
  const p=await prepare(root,{command:"Write-Output 'NO OUTPUT CHANGE'",timeoutSeconds:8},async()=>true)
  const stages=[];let proof=null
  const externalChange=setTimeout(()=>fs.writeFileSync(file,'changed before actual command'),300)
  let r
  try{r=await p.run(undefined,{beforeEffects:({commit})=>{stages.push(commit);if(commit)proof=planCommandOutputs(db,s,[path.basename(file)],()=>true);return true}})}finally{clearTimeout(externalChange)}
  assert.deepEqual(stages,[false,true]);assert.equal(r.phase,'completed');assert.equal(r.exitCode,0)
  assert.equal(fs.readFileSync(file,'utf8'),'changed before actual command');assert.deepEqual(proof(id,1),[])
})
test('withdrawn original approval scope during real helper preparation blocks submission without a new approval',{timeout:45000},async()=>{
  const root=fixture(),prepare=await preparationFixture(root,'Start-Sleep -Seconds 3')
  let approvals=0,checks=0,launches=0,allowed=true
  const p=await prepare(root,{command:"Set-Content 'revoked-scope.txt' 'bad'",timeoutSeconds:8},async()=>{approvals++;return true})
  const timer=setTimeout(()=>{allowed=false},250)
  let r
  try{r=await p.run(undefined,{beforeEffects:()=>{checks++;return allowed||{reasonCode:'scope-changed',detail:'审批范围已变化，未执行命令'}},onLaunched:()=>launches++})}finally{clearTimeout(timer)}
  assert.equal(checks,2);assert.equal(approvals,1);assert.equal(launches,0);assert.equal(r.phase,'failed');assert.equal(r.reasonCode,'scope-changed');assert.equal(r.launched,false);assert.equal(r.treeSettled,true)
  assert(!fs.existsSync(path.join(root,'revoked-scope.txt')));await assert.rejects(p.run(),/不会重新提交/)
})
test('synthetic unavailable OS kill and absent exit/close resolve unknown and never claim the global write lease is safe',{timeout:5000},async()=>{
  const root=fixture(),dir=path.dirname(fileURLToPath(import.meta.url))
  const spawnShim=path.join(root,'spawn-shim.mjs'),limits=path.join(root,'limits.mjs'),helper=path.join(root,'synthetic-host.mjs')
  // Synthetic process state ONLY. No actual command is executed; simulate
  // an OS refusing exact helper termination and never delivering exit/close.
  fs.writeFileSync(spawnShim,`import {EventEmitter} from 'node:events';import {PassThrough} from 'node:stream';
export const stats={writes:0,kills:0};
export function spawn(){const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();
p.stdin.on('data',()=>{stats.writes++;p.stderr.write('MANBO_JOB STARTED 4321\\n')});
p.kill=()=>{stats.kills++;throw Object.assign(Error('synthetic kill denied'),{code:'EPERM'})};
queueMicrotask(()=>{p.emit('spawn');p.stderr.write('MANBO_JOB READY\\n')});return p;}`)
  fs.writeFileSync(limits,`export const managedTerminalMaximum=1800,managedTerminalPrepareMs=500,managedTerminalLaunchMs=500,managedTerminalStopMs=50,managedTerminalDrainMs=25`)
  const source=fs.readFileSync(path.join(dir,'terminal-job.mjs'),'utf8')
  assert.equal(source.split("from 'node:child_process'").length,2)
  fs.writeFileSync(helper,source.replace("from 'node:child_process'","from './spawn-shim.mjs'").replace("from './terminal-turn-deadline.mjs'","from './limits.mjs'"))
  const {runContainedTerminal}=await import(pathToFileURL(helper).href),{stats}=await import(pathToFileURL(spawnShim).href)
  const ctrl=new AbortController()
  const result=await runContainedTerminal(root,'synthetic-not-executed',8,ctrl.signal,{env:{},beforeSubmit:()=>true,onLaunched:()=>ctrl.abort()})
  assert.equal(stats.writes,1);assert.equal(stats.kills,1);assert.equal(result.phase,'unknown');assert.equal(result.treeSettled,false);assert.equal(result.exitCode,null)
})
test('approval denial and replaced directory never start a child',async()=>{
  const root=fixture(),sub=path.join(root,'sub');fs.mkdirSync(sub)
  const args={command:"Set-Content 'bad.txt' 'bad'",cwd:'sub'}
  assert.equal(await prepareTerminal(root,args,async()=>false),null)
  const p=await prepareTerminal(root,args,async()=>true)
  fs.renameSync(sub,path.join(root,'old'));fs.mkdirSync(sub)
  const result=await p.run();assert.equal(result.phase,'failed');assert.equal(result.treeSettled,true);assert.equal(result.launched,false);assert.match(result.detail,/审批期间工作目录已变更/)
  assert(!fs.existsSync(path.join(sub,'bad.txt')))
})
test('stop verified contained descendants even when command process exits first',{timeout:120000},async()=>{
  const root=fixture()
  const child=Buffer.from("Set-Content 'child.txt' $PID; Start-Sleep -Seconds 100; Set-Content 'bad.txt' 'bad'",'utf16le').toString('base64')
  const cmd="Set-Content 'parent.txt' $PID; Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','"+child+"') -WorkingDirectory (Get-Location).Path -WindowStyle Hidden; exit 0"
  let settled=false,pid
  const entry=await start(root,{command:cmd,timeoutSeconds:115},{onLaunched:e=>pid=e.pid})
  entry.promise.then(()=>settled=true)
  await until(()=>readPid(root,'child.txt')&&readPid(root,'parent.txt'),80000)
  const childPid=readPid(root,'child.txt')
  assert.equal(pid,readPid(root,'parent.txt'));assert(pidExists(childPid))
  await until(()=>!pidExists(pid))
  assert.equal(settled,false,'main command exit cannot settle global lease while descendant lives')
  entry.ctrl.abort()
  const r=await entry.promise
  assert.equal(r.treeSettled,true);assert.equal(r.phase,'cancelled');assert.equal(r.exitCode,null)
  await until(()=>!pidExists(childPid),10000)
  assert(!fs.existsSync(path.join(root,'bad.txt')))
})
test('actual approved deadline gives unknown outcome and verified tree termination',{timeout:90000},async()=>{
  const root=fixture()
  let pid
  const entry=await start(root,{command:"Write-Output started; Start-Sleep -Seconds 60; Set-Content 'bad.txt' 'bad'",timeoutSeconds:8},{onLaunched:e=>pid=e.pid})
  const r=await entry.promise
  assert.equal(r.phase,'unknown');assert.equal(r.reasonCode,'timeout');assert.equal(r.exitCode,null);assert.equal(r.treeSettled,true);assert(pid)
  assert(!pidExists(pid));assert(!fs.existsSync(path.join(root,'bad.txt')))
})
test('control and hyperlink data cannot survive split terminal output',()=>{
  const clean=terminalControlFilter()
  assert.equal(clean('a\x1b]8;;hidden'), 'a')
  assert.equal(clean('-target\x1b'),'')
  assert.equal(clean('\\b\x1b[31'), 'b')
  assert.equal(clean('mc\x1bPprivate'),'c')
  assert.equal(clean('d\x1b\\e\u202af'),'ef')
})
test('host crash closes control pipe and kills its job without stale PID signals',{timeout:100000},async()=>{
  const root=fixture(),source=path.join(root,'host.mjs')
  const moduleUrl=new URL('./terminal-runtime.mjs',import.meta.url).href
  const command="Set-Content 'ready.txt' $PID; Start-Sleep -Seconds 110; Set-Content 'bad.txt' 'bad'"
  fs.writeFileSync(source,
    'import {prepareTerminal} from '+JSON.stringify(moduleUrl)+';\n'+
    'const p=await prepareTerminal(process.cwd(),{command:'+JSON.stringify(command)+',timeoutSeconds:120},async()=>true);await p.run();')
  const host=spawn(process.execPath,[source],{cwd:root,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:'ignore'})
  let pid
  try{
    await until(()=>{pid=readPid(root,'ready.txt');return pid&&pidExists(pid)},80000)
    assert(host.kill())
    await until(()=>!pidExists(pid),15000)
    assert(!fs.existsSync(path.join(root,'bad.txt')))
  }finally{if(host.exitCode===null&&host.signalCode===null)host.kill();if(pid&&pidExists(pid))await until(()=>!pidExists(pid),15000)}
})
