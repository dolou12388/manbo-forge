// Synthetic adapter for actual SDK/Electron tests. No remote connections and no user filesystem reads.
import deliveryDocx from './verify-delivery-docx-fixture.json'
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
 if(last.includes('P743_DOC_ATTACH')){
  // Match the actual JSON suffix, not the escaped representation of a
  // string inside the transport's JSON serialization.
  const marker=/\[MANBO_USER_DOCUMENTS_V1:[a-f0-9-]{36}\]\n/.exec(last)
  if(!marker||marker.index===undefined)throw Error('P743 attachment context marker missing')
  const docs=JSON.parse(last.slice(marker.index+marker[0].length)),kinds=['doc','xls','ppt','rtf','odt','ods','odp']
  check(Array.isArray(docs)&&docs.length===kinds.length,'actual seven selected document contexts')
  for(const [i,kind] of kinds.entries())check(docs[i]?.kind===kind&&Array.isArray(docs[i]?.sections)&&docs[i].sections.length>0&&!docs[i].localPath,'selected local document kind '+kind)
  const bodyText=JSON.stringify(docs)
  for(const body of ['FORGE LEGACY DOC 中文正文','SECOND SHEET 8174','FORGE_BODY_1 中文正文','FORGE ODP 第一页'])check(bodyText.includes(body),'missing selected document text')
  check(!all.includes('0M8R4KGxGuEA')&&!all.includes('data:application/'),'original binary payload admitted to model')
  return say('P743_DOC_ATTACH_DONE')
 }
 if(!line.startsWith('P743_'))return
 if(line==='P743_DOC_CANCEL'){
  if(!calls.length)return tool('read_document',{path:'P743-CANCEL-TEST.docx'})
  throw Error('Cancelled document parsing must not resume the fixture model')
 }
 if(['P743_DOC_READ','P743_DOC_LEGACY','P743_DOC_ODF','P743_DOC_DENIAL','P743_DOC_COLD'].includes(line)){
  check(body.tools?.some(t=>t.function?.name==='read_document'),'workspace document provider schema unavailable')
  const docs=[['离线文档（详细稿）.docx','DOCX 42 & 中文'],['预算.xlsx','Second Sheet'],['演示.pptx','Slide A 中文'],['参考.pdf','PDF page one 8174']]
  const values=messages.slice(latest+1).filter(m=>m.role==='tool').map(m=>text(m.content))
  if(line==='P743_DOC_LEGACY'||line==='P743_DOC_ODF'){
   const newDocs=line==='P743_DOC_LEGACY'?[['旧版文档（中文）.doc','FORGE LEGACY DOC 中文正文'],['旧版预算.xls','SECOND SHEET 8174'],['旧版演示.ppt','FORGE_BODY_1 中文正文'],['富文本.rtf','FORGE LEGACY DOC 中文正文']]:[['开放文档.odt','FORGE LEGACY DOC 中文正文'],['开放表格.ods','SECOND SHEET 8174'],['开放演示.odp','FORGE ODP 第一页']]
   if(!calls.length)check(!seen('DOCX 42 & 中文'),'historical workspace document raw body leaked into a new turn')
   for(let i=0;i<values.length;i++)check(values[i].includes(newDocs[i][1]),'actual expanded document body '+i)
   if(calls.length<newDocs.length)return tool('read_document',{path:newDocs[calls.length][0]})
   return say(line+'_DONE')
  }
  if(line==='P743_DOC_READ'){
   for(let i=0;i<values.length;i++)check(values[i].includes(docs[i][1]),'actual extracted body '+i)
   if(calls.length<docs.length)return tool('read_document',{path:docs[calls.length][0]})
   check(values[3].includes('OCR'),'scan limitation absent from PDF')
   return say('P743_DOC_READ_DONE')
  }
  if(line==='P743_DOC_DENIAL'){
   if(!calls.length){check(!seen('DOCX 42 & 中文'),'historical workspace extraction not scrubbed');return tool('read_document',{path:'../external.docx'})}
   if(calls.length===1){check(!values[0].includes('DOCX 42')&&values[0].includes('操作失败'),'workspace escape was not blocked');return tool('read_document',{path:'broken.docx'})}
   if(calls.length===2){check(values[1].includes('操作失败')&&!values[1].includes('DOCX 42'),'malformed document fabricated text');return tool('read_document',{path:docs[0][0]})}
   check(values[2].includes(docs[0][1]),'independent valid local document could not recover')
   return say('P743_DOC_DENIAL_DONE')
  }
  if(!calls.length){check(!seen('DOCX 42 & 中文')&&!seen('FORGE LEGACY DOC 中文正文'),'historical local document raw output after restart');return tool('read_document',{path:docs[0][0]})}
  check(values[0].includes(docs[0][1]),'real read after cold restart')
  return say('P743_DOC_COLD_DONE')
 }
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
 if(['P743_DELIVERY_FAIL_FIRST','P743_DELIVERY_UPDATE','P743_DELIVERY_UNCHANGED','P743_DELIVERY_BAD_LINK','P743_DELIVERY_FRESH'].includes(line)){
  const name='离线验收报告（详细版）.docx'
  if(calls.length){
   const output=messages.slice(latest+1).filter(m=>m.role==='tool').map(m=>text(m.content)).join(String.fromCharCode(10))
   if(line==='P743_DELIVERY_UPDATE'){
    check(output.includes('本次已核验的输出地址')&&output.includes(name)&&output.includes('new-output.txt'),'updated + new delivery receipt missing')
    const receipt=output.split('本次已核验的输出地址').at(-1)||''
    check(!receipt.includes('unchanged-output.txt')&&!receipt.includes('not-created.docx'),'unchanged or missing output delivered')
   }else if(line==='P743_DELIVERY_FRESH')check(output.includes('本次已核验的输出地址')&&output.includes(name),'fresh updated receipt missing')
   else check(!output.includes('本次已核验的输出地址'),'non-delivered output falsely claimed')
   if(line==='P743_DELIVERY_FRESH'){
    const paths=JSON.parse(output.split('本次已核验的输出地址（交付时请列出）：').at(-1)?.split('\n')[0]||'[]')
    check(paths.length===1&&paths[0].endsWith(name),'exact link destination')
    return say(line+'_DONE [查看报告](<'+paths[0]+'>)')
   }
   return say(line==='P743_DELIVERY_BAD_LINK'?deliveryDocx.badReply:line+'_DONE')
  }
  if(line==='P743_DELIVERY_BAD_LINK')return tool('list_files',{path:'.'})
  const bytes=line==='P743_DELIVERY_FAIL_FIRST'?deliveryDocx.first:deliveryDocx.second
  const command="[IO.File]::WriteAllBytes((Join-Path (Get-Location) '"+name+"'),[Convert]::FromBase64String('"+bytes+"'))"+
    (line==='P743_DELIVERY_FAIL_FIRST'?"; exit 7":line==='P743_DELIVERY_UPDATE'?"; [IO.File]::WriteAllText((Join-Path (Get-Location) 'new-output.txt'),'new synthetic output')":"")
  return tool('run_terminal',{command,cwd:'.',timeoutSeconds:121,dependsOnResult:true,outputFiles:line==='P743_DELIVERY_UPDATE'?[name,'unchanged-output.txt','not-created.docx','new-output.txt']:[name]})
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
 if(line==='P743_PERMISSION_SCAN'){
  if(!calls.length)return tool('run_terminal',{command:"$skipNames=@('System Volume Information','.ssh','.aws','.kube'); foreach($item in (Get-ChildItem -LiteralPath . -Force)){if($skipNames -contains $item.Name){continue}; Write-Output $item.Name}",cwd:'.',timeoutSeconds:30,dependsOnResult:true})
  check(seen('PERMISSION_SCAN_MARKER.txt'),'metadata scan did not return marker')
  return say('P743_PERMISSION_SCAN_OK')
 }
 if(line==='P743_PERMISSION_DENY_THEN_LIST'){
  if(!calls.length)return tool('run_terminal',{command:"Remove-Item -LiteralPath 'manual-only-tree' -Recurse -Force",cwd:'.',timeoutSeconds:10,dependsOnResult:true})
  if(calls.length===1)return tool('run_terminal',{command:"Get-ChildItem -LiteralPath . -Force -ErrorAction Stop | Select-Object Mode,Name,@{Name='GiB';Expression={if(-not $_.PSIsContainer){[math]::Round($_.Length/1GB,2)}}},LastWriteTime | Format-Table -AutoSize",cwd:'.',timeoutSeconds:30,dependsOnResult:true})
  if(calls.length===2){check(seen('PERMISSION_SCAN_MARKER.txt'),'separate metadata query was blocked');return tool('write_file',{path:'manual-bypass.txt',content:'must not write after forbidden action'})}
  return say('P743_PERMISSION_DENY_THEN_LIST_OK')
 }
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
 if(/^P743_START_wait-(auto|manual|revoke|stop)$/.test(line)){
  if(!calls.length)return tool('run_terminal',{command:'node.exe wait-fixture.cjs',cwd:'.',...(line.endsWith('manual')?{}:{timeoutSeconds:1800,dependsOnResult:true})})
  check(calls.length===1,'duplicated terminal request or SDK replay')
  if(line.endsWith('revoke')||line.endsWith('stop'))return say('P743_WAIT_STOPPED')
  check(messages.slice(latest+1).some(m=>m.role==='tool'&&text(m.content).includes('WAIT_REAL_EXIT_731')&&text(m.content).includes('退出码 0')),'original SDK did not get actual exit/result')
  return say('P743_WAIT_RESULT_OK')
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
