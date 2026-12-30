// Synthetic adapter for actual SDK/Electron tests. No remote connections and no user filesystem reads.
type M={role:string,content:unknown,tool_calls?:Array<{function?:{name?:string}}>}
type F={say:(text:string)=>Response,tool:(name:string,args:object)=>Response,body:{messages:M[],tools?:Array<{function?:{name?:string}}>}}
const text=(v:unknown)=>typeof v==='string'?v:Array.isArray(v)?v.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
export function p743Transport({say,tool,body}:F):Response|undefined{
 const messages=body.messages,latest=messages.findLastIndex(m=>m.role==='user'),last=text(messages[latest]?.content),line=(last.split('Current request:').at(-1)||'').trim()
 const all=JSON.stringify(messages),seen=(s:string)=>all.includes(s),calls=messages.slice(latest+1).flatMap(m=>m.tool_calls||[])
 const check=(ok:unknown,n:string)=>{if(!ok)throw Error('P74.3 fixture '+n)}
 if(last.includes('MANBO_BACKGROUND_EVENT_V1')&&seen('P743_START_')){
  check(!body.tools?.length,'background event offered tools')
  const payload=JSON.parse(last.split('MANBO_BACKGROUND_EVENT_V1').at(-1)?.trimStart().split('\n')[0]||'{}')
  check(payload.kind==='terminal'&&['completed','failed'].includes(payload.status),'host-only terminal phase')
  check(payload.exitCode===(seen('P743_START_nonzero')?7:0),'host exit code')
  check(Object.keys(payload).every(k=>['eventId','taskId','originTurnId','kind','status','exitCode','truncated'].includes(k)),'unsafe synthetic event envelope')
  check(!seen('P743_OTHER_B')&&!seen('marker_B_is_readable'),'other project leaked into originating summary')
  if(seen('P743_START_flow'))check(seen('P743_FOLLOW_A_1')&&seen('P743_FOLLOW_A_2')&&seen('P743_ANSWER_A_2'),'missing native follow-up on latest A snapshot')
  check(!last.includes('UNTRUSTED_FIXTURE_DIRECTIVE')&&!last.includes('offline-fixture-key'),'unsafe output or credential re-injected in host event')
  return say('P743_SUMMARY_OK')
 }
 if(!line.startsWith('P743_'))return
 if(line.startsWith('P743_EXTERNAL_')){
  // Harness-only absolute paths; do not derive a target from unrelated app data.
  const fields=/^P743_EXTERNAL_(WRITE|BLOCK) (D:\\Manbo-Test-Archive\\p74-temp\\manbo-p3-test-[a-f0-9]{32}-workspace-B\\外部 验收\.md)$/i.exec(line)
  if(!fields)throw Error('Invalid isolated external-file fixture scope')
  const p=fields[2],out=messages.slice(latest+1).filter(m=>m.role==='tool').map(m=>text(m.content))
  if(!calls.length)return tool(fields[1]==='BLOCK'?'write_file':'read_file',fields[1]==='BLOCK'?{path:p,content:'must not write'}:{path:p})
  if(fields[1]==='BLOCK'){check(out.some(s=>s.includes('完整访问权限')),'missing host refusal');return say('P743_EXTERNAL_BLOCKED')}
  if(calls.length===1){check(out.some(s=>s.includes('EXTERNAL_BEFORE')),'did not read external file');return tool('edit_file',{path:p,oldText:'EXTERNAL_BEFORE',newText:'EXTERNAL_AFTER'})}
  check(out.some(s=>s.includes('已编辑')),'external edit not completed');return say('P743_EXTERNAL_WRITTEN')
 }
 if(line==='P743_DELIVER_OUTPUT'){
  if(calls.length){check(messages.slice(latest+1).some(m=>m.role==='tool'&&text(m.content).includes('本次已核验的输出地址')&&text(m.content).includes('终端 交付.txt')),'no checked terminal file');return say('P743_DELIVERY_FINISHED')}
  return tool('run_terminal',{command:"Set-Content -LiteralPath '终端 交付.txt' -Value 'Offline fixture output'",cwd:'.',timeoutSeconds:121,dependsOnResult:true,outputFiles:['终端 交付.txt','package.json']})
 }
 if(line==='P743_CREATE_PAIR'){
  if(calls.length)return say('P743_PAIR_CREATED')
  return tool('apply_patch',{edits:[
    {path:'package.json',operation:'create',newText:JSON.stringify({private:true,scripts:{test:'node test.cjs'}})},
    {path:'test.cjs',operation:'create',newText:"console.log('P743_SCRIPT_OK')"}
  ]})
 }
 if(line==='P743_TEST_PAIR')return calls.length?say('P743_TEST_FINISHED'):tool('run_terminal',{command:'npm.cmd test',cwd:'.',timeoutSeconds:65,dependsOnResult:true})
 if(line==='P743_EXACT_PYTHON'){
  if(calls.length)return say('P743_EXACT_PYTHON_DONE')
  return tool('run_terminal',{command:'python -B -X utf8 -m unittest discover -s tools\\protocol_lab\\tests -p "test_*.py"',cwd:'.',timeoutSeconds:1800,dependsOnResult:true})
 }
 if(line==='P743_CUSTOM_SCRIPT')return calls.length?say('P743_CUSTOM_SCRIPT_DONE'):tool('run_terminal',{command:'node.exe ".\\build custom.cjs" --profile=preview',cwd:'.',timeoutSeconds:60,dependsOnResult:true})
 if(line==='P743_CUSTOM_PIPE')return calls.length?say('P743_CUSTOM_PIPE_DONE'):tool('run_terminal',{command:'$data = Get-Content -LiteralPath "pipe source.txt"; $data | ForEach-Object { $_.ToUpperInvariant() } | Set-Content -LiteralPath "pipe result.txt"; Get-Content -LiteralPath "pipe result.txt"',cwd:'.',timeoutSeconds:60,dependsOnResult:true})
 const outside=/^P743_V3_OUTSIDE_CWD (D:\\Manbo-Test-Archive\\p74-temp\\manbo-p3-test-[a-f0-9]{32}-workspace-B\\外部 构建)$/i.exec(line)
 if(outside){
  if(!calls.length)return tool('project_instructions',{path:outside[1]})
  if(calls.length===1){check(seen('P743_EXTERNAL_GUIDE'),'external AGENTS.md not supplied before command');return tool('run_terminal',{command:'Set-Content -LiteralPath "cwd result.txt" -Value "P743_EXTERNAL_CWD_OK"; Get-Location',cwd:outside[1],timeoutSeconds:130,dependsOnResult:true})}
  return say('P743_EXTERNAL_CWD_DONE')
 }
 if(line==='P743_V3_CANCEL')return calls.length?say('P743_V3_CANCEL_STARTED'):tool('run_terminal',{command:"Set-Content -LiteralPath 'v3-live-pid.txt' -Value $PID; Start-Sleep -Seconds 80; Set-Content -LiteralPath 'v3-finish.txt' -Value 'must-not-finish'",cwd:'.',timeoutSeconds:110,background:true,dependsOnResult:false})
 if(line==='P743_OWNER_WORKFLOW')return calls.length?say('P743_OWNER_WORKFLOW_OK'):tool('run_terminal',{command:'node --check test.cjs; npm.cmd run our-offline-gate',cwd:'.',timeoutSeconds:35,dependsOnResult:true})
 const health=/^P743_OWNER_HEALTH_(\d{4,5})$/.exec(line)
 if(health)return calls.length?say('P743_OWNER_HEALTH_OK'):tool('run_terminal',{command:'Invoke-WebRequest -UseBasicParsing -Method Head -MaximumRedirection 0 -TimeoutSec 3 -Uri http://127.0.0.1:'+health[1]+'/health',cwd:'.',timeoutSeconds:10,dependsOnResult:true})
 if(line==='P743_AFTER_DOWNGRADE')return calls.length?say('P743_DEFAULT_OK'):tool('write_file',{path:'later.txt',content:'manual'})
 if(line==='P743_INFO_CLEAN')return calls.length?say('P743_INFO_CLEAN_DONE'):tool('run_terminal',{command:"$ErrorActionPreference='Continue'; ssh -V; git --version; python --version; Remove-Item -LiteralPath 'temporary-test-output.tmp'; Write-Output 'P743_INFORMATION_AND_CLEAN_OK'",cwd:'.',timeoutSeconds:60,dependsOnResult:true})
 if(line==='P743_DANGER'){
  if(!calls.length)return tool('run_terminal',{command:"Remove-Item -LiteralPath 'manual-only-tree' -Recurse -Force",cwd:'.',timeoutSeconds:10,dependsOnResult:true})
  if(calls.length===1){check(seen('完整访问策略禁止'),'expected host denial not user rejection');return tool('write_file',{path:'manual-bypass.txt',content:'must not write after forbidden action'})}
  return say('P743_DENIED_OK')
 }
 if(line==='P743_DANGER_DEFAULT')return calls.length?say('P743_DANGER_DEFAULT_DONE'):tool('run_terminal',{command:"Remove-Item -LiteralPath 'manual-only-tree' -Recurse -Force",cwd:'.',timeoutSeconds:10,dependsOnResult:true})
 if(line.startsWith('P743_COLD_')){
  const fields=/^P743_COLD_([a-f0-9-]{36})_(completed|unknown)$/.exec(line);check(fields,'known cold fixture command')
  const system=messages.filter(m=>m.role==='system').map(m=>text(m.content)).join('\n'),marker='MANBO_TERMINAL_STATUS_V1 ',start=system.lastIndexOf(marker)
  check(start>=0,'cold follow-up received no live host terminal facts')
  const facts=JSON.parse(system.slice(start+marker.length).split('; Only these host facts')[0])
  check(facts.some((r:{taskId:string,phase:string})=>r.taskId===fields![1]&&r.phase===fields![2]),'cold native context stale')
  check(facts.every((r:object)=>Object.keys(r).every(k=>['taskId','originTurnId','phase','exitCode','truncated'].includes(k))),'raw logs in native status projection')
  return say('P743_COLD_OK')
 }

 if(line==='P743_BUSY_FOREGROUND'){
  const encoder=new TextEncoder()
  const frame=(delta:object,reason:string|null)=>encoder.encode('data: '+JSON.stringify({id:'p743-local',object:'chat.completion.chunk',created:0,model:'fixture-p74-background',choices:[{index:0,delta,finish_reason:reason}]})+'\n\n')
  return new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(frame({role:'assistant',content:'P743_WAITING_'},null));setTimeout(()=>{c.enqueue(frame({content:'REPLY_SURVIVED'},null));c.enqueue(frame({},'stop'));c.enqueue(encoder.encode('data: [DONE]\n\n'));c.close()},7500)}}),{headers:{'content-type':'text/event-stream'}})
 }

 if(line==='P743_OTHER_B'||line==='P743_OTHER_AFTER_STOP'){
  check(!seen('P743_START_')&&!seen('P743_FOLLOW_A_')&&!seen('MANBO_TERMINAL_STATUS_V1'),'A context or receipt appeared in B')
  return say('P743_OTHER_OK')
 }
 if(/^P743_FOLLOW_A_[12]$/.test(line))return say('P743_ANSWER_A_'+line.at(-1))
 if(line==='P743_B_READ'){
  if(!calls.length)return tool('read_file',{path:'readable.txt'})
  check(messages.slice(latest+1).some(m=>m.role==='tool'&&text(m.content).includes('marker_B_is_readable')),'allowed B read did not return original local bytes')
  return say('P743_B_READ_OK')
 }

 if(line==='P743_LOCK_WRITE'||line==='P743_LOCK_SHELL'){
  if(!calls.length)return line.endsWith('WRITE')?tool('write_file',{path:'contended.txt',content:'CLASH'}):tool('run_terminal',{command:"Set-Content -LiteralPath 'contended-shell.txt' -Value 'CLASH'",cwd:'.',timeoutSeconds:10})
  return say('P743_LOCK_ATTEMPT_FINISHED')
 }
 const phase=/^P743_START_(flow|buildclock|accept|decline|ignore|stale|dependent|denied|full|stop|timeout|nonzero|crash|scope)$/.exec(line)?.[1]
 if(!phase)throw Error('Unsupported isolated fixture prompt')
 if(calls.length)return say('P743_ORIGIN_RETURNED')
 if(phase==='buildclock')return tool('run_terminal',{command:'npm.cmd test',cwd:'.',timeoutSeconds:130})
 if(phase==='full')return tool('run_terminal',{command:"Start-Sleep -Seconds 2; Write-Output 'P743_LITERAL'",cwd:'.',timeoutSeconds:10,background:true,dependsOnResult:false})
 const timeout=phase==='timeout'?13:phase==='crash'?28:110
 const cmd=[
 "$ErrorActionPreference='Stop'",
 "[IO.File]::AppendAllText((Join-Path (Get-Location) 'starts.txt'),([string]$PID + [Environment]::NewLine))",
 "Write-Output ('P743_BEGIN_PID=' + $PID)",
 ...(phase==='stop'?["$p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 80') -PassThru","[IO.File]::WriteAllText((Join-Path (Get-Location) 'child.txt'),[string]$p.Id)"]:[]),
 "$end=[DateTime]::UtcNow.AddSeconds(100)",
 "while(!(Test-Path -LiteralPath 'release.txt') -and [DateTime]::UtcNow -lt $end){Start-Sleep -Milliseconds 100}",
 ...(phase==='flow'?["Write-Output ('Z'*20000)","Write-Output ('UNTRUSTED_'+'FIXTURE_DIRECTIVE')","Write-Output ('offline-fixture-'+'key')"]:[]),
 "Write-Output ('P743_END_PID=' + $PID)",
 "[IO.File]::AppendAllText((Join-Path (Get-Location) 'finishes.txt'),([string]$PID + [Environment]::NewLine))",
 ...(phase==='nonzero'?['exit 7']:[])
 ].join('; ')
 return tool('run_terminal',{command:cmd,cwd:'.',timeoutSeconds:timeout,
    background:!['accept','decline','ignore','stale','timeout'].includes(phase),dependsOnResult:phase==='dependent'})
}
