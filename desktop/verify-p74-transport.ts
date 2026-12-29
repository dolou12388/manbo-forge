// Only imported by the development-only runtime-fixture. No network/model traffic.
import {p743Transport} from './verify-p743-transport'
type M = {role:string,content:unknown,tool_calls?:Array<{function?:{name?:string}}>}
type F={fixtureCredential?:string,say:(s:string)=>Response,tool:(s:string,a:object)=>Response,body:{messages:M[],tools?:Array<{function?:{name?:string}}>}}
export async function p74Transport({say,tool,body,fixtureCredential}:F):Promise<Response>{
 const shell=p743Transport({say,tool,body});if(shell)return shell
 const messages=body.messages, text=(c:unknown):string=>typeof c==='string'?c:Array.isArray(c)?c.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
 const latest=messages.findLastIndex(m=>m.role==='user'), last=text(messages[latest]?.content), all=JSON.stringify(messages), seen=(s:string)=>all.includes(s)
 const expect=(b:unknown,n:string)=>{if(!b)throw Error('P74 fixture: '+n)}
 if(seen('P745_BUDGET_LOOP')){
  expect(seen('你的唯一分工：'),'missing assignment')
  const reads=messages.filter(m=>m.role==='tool').length
  if(body.tools?.length){
   expect(reads<3,'fourth request still offering tools')
   return tool('read_file',{path:'fact'+reads+'.txt'})
  }
  expect(last.includes('现在直接提交')&&reads>0&&seen('P745_READ_FACT'),'no evidence or no final instruction')
  return say('P745_BUDGET_REPORT')
 }
 const projectTask='请全面分析当前项目，各自独立完成分工，不要修改任何文件。'
 const languageTask='请告诉我 JavaScript 和 TypeScript 的区别。'
 if(last.includes('你的唯一分工：')&&(last.includes(projectTask)||last.includes(languageTask))){
  expect(seen(projectTask)!==seen(languageTask),'sibling question leaked into manual worker')
  if(last.includes(projectTask)){
   if(!messages.some(m=>m.role==='tool'))return tool('read_file',{path:'public.txt'})
   expect(seen('P745_WORKSPACE_FACT'),'missing project evidence')
   return say('P745_PROJECT_REPORT')
  }
  expect(!seen('P745_WORKSPACE_FACT'),'project evidence leaked into language task')
  return say('P745_LANGUAGE_REPORT')
 }
 if(last.includes(languageTask)&&!last.includes('你的唯一分工：')){
  expect(seen('P745_PROJECT_REPORT')&&seen('P745_LANGUAGE_REPORT')&&seen('分别汇总'),'missing separate manual reports')
  return say('P745_SEPARATE_SUMMARY')
 }
 if(last.includes('P745_TEAM_REQUEST')&&last.includes('只读分析')){
  expect(!seen('P74_OTHER_B'),'assistant received unrelated conversation')
  expect((body.tools||[]).every(t=>['list_files','read_file','search_files','git_diff'].includes(t.function?.name||'')),'unexpected assistant tool '+JSON.stringify(body.tools?.map(t=>t.function?.name)))
  expect(seen('P745_FIRST')!==seen('P745_SECOND'),'other assignment leaked')
  if(last.includes('P745_FIRST')){
   if(!messages.some(m=>m.role==='tool'))return tool('read_file',{path:'public.txt'})
   expect(seen('P745_WORKSPACE_FACT'),'missing read-only evidence')
  }else expect(!seen('P745_WORKSPACE_FACT'),'other worker evidence leaked')
  await new Promise(resolve=>setTimeout(resolve,5000))
  return say(last.includes('P745_FIRST')?'P745_REPORT_ONE':'P745_REPORT_TWO')
 }
 function studioStatus(){
  const marker='MANBO_STUDIO_STATUS_V1\n',payloads=messages.filter(m=>m.role==='system'&&text(m.content).includes(marker)).map(m=>text(m.content));
  const rows=payloads.flatMap(body=>{const raw=(body.split(marker).at(-1)||'').trimStart().split('\n')[0];try{return JSON.parse(raw)}catch{throw Error('P74 malformed host status marker '+raw.slice(0,500))}}).filter(Boolean);
  expect(rows.every(r=>r&&typeof r.taskId==='string'&&typeof r.originTurnId==='string'&&['running','unknown','failed','completed','cancelled'].includes(r.phase)&&typeof r.artifactSaved==='boolean'&&Object.keys(r).every(k=>['originTurnId','taskId','phase','submitted','artifactSaved','execution','elapsedSeconds','reasonCode?','reasonCode'].includes(k))),'unsafe host receipt schema')
  return rows
 }
 if(messages.some(m=>m.role==='user'&&text(m.content).includes('You MUST use this format for your response')&&text(m.content).includes('## Objective'))){
  await new Promise(r=>setTimeout(r,7000));return say('## Objective\n- P74_COMPACTED_REAL_NATIVE_CHECKPOINT.\n\n## Important Context\n- A generated image is pending. No additional authorization.')
 }
 if(last.includes('MANBO_BACKGROUND_EVENT_V1')){
   if(seen('P74_IMAGE_ENVELOPE_LONG_DEVICE'))expect(fixtureCredential==='device-B'&&seen('P74_ENVELOPE_POST_OK'),'large device image summary did not use updated credential/latest native context')
   if(seen('P74_IMAGE_ROTATION_SAME')||seen('P74_IMAGE_ROTATION_LONG'))expect(fixtureCredential==='device-B'&&seen('P74_ROTATION_REPLY'),'same-account rotation summary must use new credential and latest native snapshot')
   if(seen('P74_IMAGE_ROTATION_RACE'))expect(fixtureCredential==='device-B','completed old-token image summary did not move to new verified key')
   if(seen('P74_IMAGE_ROTATION_TRANSIENT'))expect(fixtureCredential==='device-A','failed refresh must not substitute unauthorized token')
   expect(!(body.tools||[]).length,'summary offered tools')
   expect(!seen('P74_OTHER_B'),'foreign B in summary')
   if(seen('P74_IMAGE_MODEL_SLOW')){expect(seen('P74_FOLLOW_A_1')&&seen('P74_FOLLOW_A_2')&&seen('P74_REPLY_A_2'),'stale snapshot')}
   if(seen('P74_IMAGE_PRIORITY'))expect(seen('P74_FOLLOW_A_2')&&seen('P74_REPLY_A_2'),'summary overtook queued explicit user')
   if(seen('P74_IMAGE_BUSY'))expect(seen('P74_BUSY_A_COMPLETED'),'summary during foreground')
   if(seen('P74_IMAGE_SUMMARY503')&&!seen('P74_FOLLOW_A_2'))return Response.json({error:{message:'P74 offline summary unavailable'}},{status:503})
   if(seen('P74_IMAGE_CHANGE_PROJECT')){
     const response=say('P74_SUMMARY_COMPLETED'),raw=await response.text()
     const receipt={id:'p74-project-summary-usage',object:'chat.completion.chunk',created:1700000000,model:'fixture-p74-background',choices:[],usage:{prompt_tokens:765,completion_tokens:17,total_tokens:782,prompt_tokens_details:{cached_tokens:125}}}
     return new Response(raw.replace('data: [DONE]','data: '+JSON.stringify(receipt)+'\n\ndata: [DONE]'),{status:response.status,headers:response.headers})
   }
   return say('P74_SUMMARY_COMPLETED')
 }
 const line=last.split('Current request:').at(-1)?.trim()||'',calls=messages.slice(latest+1).flatMap(m=>m.tool_calls||[])
 if(line==='P74_ROTATION_COLD'){expect(fixtureCredential==='device-B','cold after rotation not using accepted B');expect(studioStatus().some(r=>r.phase==='completed'&&r.artifactSaved),'cold rotation completed status missing');return say('P74_ROTATION_COLD_REPLY')}
 if(line==='P74_ENVELOPE_PRE_REFRESH'){expect(fixtureCredential==='device-A','original follow-up should precede actual timer rotation');expect(studioStatus().some(r=>r.phase==='running'&&!r.artifactSaved),'original task not running');return say('P74_ENVELOPE_PRE_OK')}
 if(line==='P74_ENVELOPE_POST_REFRESH'){expect(fixtureCredential==='device-B','later follow-up did not use new device token');expect(studioStatus().some(r=>r.phase==='running'&&!r.artifactSaved),'original task not retained after rotation');return say('P74_ENVELOPE_POST_OK')}
 if(line==='P74_ROTATION_FOLLOWUP'){expect(fixtureCredential==='device-B','ordinary native follow-up not on new token');expect(studioStatus().some(r=>r.phase==='running'&&r.artifactSaved===false),'active paid receipt lost during own account rotation');return say('P74_ROTATION_REPLY')}
 if(line.startsWith('P74_IMAGE_')){
   if(!calls.length)return tool('manbo_image',{operation:'generate',prompt:line,...(line.includes('FOREGROUND')?{}:{background:true}),...(line.includes('DEPENDENT')?{dependsOnResult:true}:{})})
   return say('P74_ORIGIN_RETURN')
 }
 if(line==='P74_OTHER_B'){expect(!seen('P74_FOLLOW_A_1'),'foreign A leaked to B');return say('P74_REPLY_B')}
 if(line==='P74_BUSY_A'){
  const enc=new TextEncoder(), chunk=(choice:object)=>enc.encode('data: '+JSON.stringify({id:'p74-stream',object:'chat.completion.chunk',created:0,model:'fixture-p74-background',choices:[{index:0,...choice}]})+'\n\n')
  return new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(chunk({delta:{role:'assistant',content:'P74_BUSY_'},finish_reason:null}));setTimeout(()=>{c.enqueue(chunk({delta:{content:'A_COMPLETED'},finish_reason:null}));c.enqueue(chunk({delta:{},finish_reason:'stop'}));c.enqueue(enc.encode('data: [DONE]\n\n'));c.close()},6500)}}),{headers:{'content-type':'text/event-stream'}})
 }
 if(line.startsWith('P74_CHECK_TERMINAL_')){
  const [_,taskId,turnId,phase]=line.match(/^P74_CHECK_TERMINAL_([a-f0-9-]+)_([a-f0-9-]+)_(completed|failed|unknown|cancelled)$/)||[];expect(!!taskId,'trusted fixture input missing')
  const rows=studioStatus(),match=rows.filter(r=>r.taskId===taskId&&r.originTurnId===turnId);
  expect(match.length===1&&match[0].phase===phase&&match[0].submitted===true&&match[0].artifactSaved===(phase==='completed')&&match[0].execution==='background'&&Number.isFinite(match[0].elapsedSeconds),'no authoritative current terminal status: '+JSON.stringify(rows).slice(0,800))
  expect(!messages.some(m=>m.role==='user'&&text(m.content).includes('MANBO_STUDIO_STATUS_V1')),'status was injected as fake user text')
  return say('P74_TERMINAL_STATUS_OK')
 }
 if(line==='P74_NO_FOREIGN_RECEIPT'){expect(studioStatus().length===0,'foreign receipts leaked to B');return say('P74_REPLY_B')}
 if(line==='P74_EXPORT_A')return say('P74_EXPORT_A_ANSWER')
 if(line.startsWith('P74_FOLLOW_A_')){
   if(seen('P74_IMAGE_MODEL_SLOW')&&messages.some(m=>m.role==='system'&&text(m.content).includes('MANBO_STUDIO_STATUS_V1'))){
    const rows=studioStatus();expect(rows.length===1&&rows[0].phase==='running'&&rows[0].artifactSaved===false,'active task was not represented accurately')
   }
   return say(line.endsWith('1')?'P74_REPLY_A_1':'P74_REPLY_A_2')
 }
 throw Error('P74 unrecognised isolated fixture request: '+JSON.stringify({line:line.slice(0,320),messageKinds:messages.map(m=>m.role+':'+text(m.content).slice(0,80))}).slice(0,1800));
}