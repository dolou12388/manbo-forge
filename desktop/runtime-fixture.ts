import {p74Transport} from './verify-p74-transport'
import path from 'node:path'
import {guidancePagesTransport} from './verify-guidance-pages-transport'
// A deterministic transport used ONLY by the isolated development UI test.
// The real SDK still creates prompts, tool-call messages and SSE responses.
let sequence=0
const fixtureText='P3_FIXTURE_FILE_CONTENT'
export function fixtureTransport(){
  let count=0
  return async(request:Request):Promise<Response>=>{
    const body=await request.json() as {model:string,messages:Array<{role:string,content:unknown,tool_call_id?:string,tool_calls?:Array<{id?:string,function?:{name?:string,arguments?:string}}>}>,tools?:Array<{function?:{name?:string}}>,max_tokens?:number,max_completion_tokens?:number }
    const model=body.model
    if(model==='fixture-context-p69-reactive-responses'&&request.url==='https://api.manbo.cloud/v1/responses'){
      if(request.headers.get('authorization')!=='Bearer offline-fixture-key'||!Array.isArray((body as any).input))throw Error('fixture Responses scope')
      const step=count++,payload=JSON.stringify((body as any).input)
      const summary=payload.includes('You MUST use this format for your response')&&payload.includes('## Objective')
      if(step===0&&!summary&&payload.includes('P69_REACTIVE_CURRENT'))return Response.json({error:{type:'invalid_request_error',code:'context_length_exceeded',
        message:"This model's maximum context length is 64000 tokens. However, you requested 70000 tokens. Please reduce the length of the messages.",max_input_tokens:60000}},{status:400})
      if(step===1&&(!summary||(body as any).tools?.length))throw Error('fixture Responses read-only summary')
      if(step===2&&(summary||!payload.includes('P69_REACTIVE_NATIVE_SUMMARY')||!payload.includes('P69_REACTIVE_CURRENT')))throw Error('fixture Responses native resume scope')
      if(step!==1&&step!==2)throw Error('fixture Responses repeated dispatch')
      const content=step===1?'## Objective\n- P69_REACTIVE_NATIVE_SUMMARY history.\n\n## Important Context\n- No previously approved tool may be repeated.':'P69_REACTIVE_RECOVERED'
      const id='resp-fixture-reactive-'+(++sequence)
      return new Response('event: response.created\ndata: '+JSON.stringify({type:'response.created',response:{id}})+'\n\nevent: response.completed\ndata: '+JSON.stringify({type:'response.completed',response:{id,model,status:'completed',created_at:1700000000,output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:content}]}],usage:{input_tokens:300,output_tokens:20,total_tokens:320}}})+'\n\n',{headers:{'content-type':'text/event-stream'}})
    }
    const messages=body.messages
    if(!Array.isArray(messages))throw Error('fixture missing messages')
    if(!['Bearer offline-fixture-key','Bearer offline-fixture-key-B','Bearer mba_'+('71'.repeat(26)),'Bearer mba_'+('72'.repeat(26)),'Bearer mba_'+('91'.repeat(26))].includes(request.headers.get('authorization')||''))throw Error('fixture credential mismatch')
    const all=JSON.stringify(messages)
    const last=JSON.stringify(messages.findLast(m=>m.role==='user'&&!/Attached media from tool result:|data:image\/|image_url/.test(JSON.stringify(m.content)))?.content||'')
    const expect=(ok:boolean,label:string)=>{if(!ok)throw Error('fixture assertion '+label)}
    const emit=(chunks:object[])=>{
      const id='chatcmpl-p3-fixture-'+(++sequence)
      const out=chunks.map(choice=>'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,...choice}]})+'\n\n').join('')
      if(model==='fixture-p73-studio'&&chunks.some(c=>(c as {finish_reason?:string}).finish_reason==='tool_calls')){
        const enc=new TextEncoder();let t:ReturnType<typeof setTimeout>|undefined
        const stream=new ReadableStream<Uint8Array>({
          start(c){
            c.enqueue(enc.encode(out+'data: [DO'))
            t=setTimeout(()=>{c.enqueue(enc.encode('NE]\r\n\r\n'));t=setTimeout(()=>c.close(),800)},20)
          },
          cancel(reason){clearTimeout(t);console.error('P73_FIXTURE_NORMAL_TERMINAL_CANCEL '+JSON.stringify({type:typeof reason,aborted:request.signal.aborted}))}
        })
        return new Response(stream,{status:200,headers:{'content-type':'text/event-stream'}})
      }
      return new Response(out+'data: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}})
    }
    if(model==='fixture-manbo-prompt-policy'){
      const current=messages.findLast(m=>m.role==='user'),system=messages.filter(m=>m.role==='system').map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n')
      const tools=new Set(body.tools?.map(t=>t.function?.name))
      const say=(content:string)=>emit([{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}])
      const mode=JSON.stringify(current?.content)
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions','prompt fixture pinned gateway')
      expect(system.includes('Manbo execution and local guidance boundary')&&system.includes('You are the assistant in Manbo Forge.'),'stable application identity and trust')
      expect(!system.includes('PROMPT_FIXTURE_UNTRUSTED_CONTEXT'),'reference not elevated to system')
      const action=system.includes('continue through applicable verification')
      const scoped=system.includes('MANBO_CURRENT_TURN_SOURCE_SCOPE:')
      const code=system.includes('smallest complete change')
      const delivery=system.includes('trusted clickable delivery entries')
      const step=count++
      if(system.includes('This host-produced completion event is not a user request.')){
        expect(!action&&!code&&!delivery&&!tools.size&&!scoped,'background summary is isolated and cannot act')
        return say('PROMPT_BACKGROUND_OK')
      }
      if(mode.includes('PROMPT_FIXTURE_MEMBER')){
        expect(!action&&!code&&!delivery&&!scoped&&!tools.has('web_search')&&!tools.has('run_terminal')&&!tools.has('write_file')&&tools.has('read_file'),'member read-only policy/tool scope')
        return say('PROMPT_MEMBER_OK')
      }
      if(mode.includes('PROMPT_FIXTURE_SCHEDULED')){
        expect(!action&&!code&&!delivery&&scoped&&system.includes('MANBO_SCHEDULED_TURN')&&!tools.has('load_skill')&&!tools.has('browser_open'),'scheduled limits')
        return say('PROMPT_SCHEDULED_OK')
      }
      if(mode.includes('PROMPT_FIXTURE_ATTACHED')){
        expect(action&&system.includes('A localPath identifies an original selected local file')&&tools.has('read_attached_document')&&mode.includes('PROMPT_ATTACHMENT_UNREAD'),'current attachment policy and tool')
        expect(!system.includes('PROMPT_ATTACHMENT_UNREAD'),'selected absolute path never elevated to system')
        if(step===0)return emit([{delta:{role:'assistant'},finish_reason:null},{delta:{tool_calls:[{index:0,id:'prompt-attachment',type:'function',function:{name:'read_attached_document',arguments:JSON.stringify({path:'D:\\Prompt test\\PROMPT_ATTACHMENT_UNREAD.txt',offset:0,limit:4096})}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}])
        expect(all.includes('PROMPT_FIXTURE_ATTACHED_RESULT'),'actual tool return received')
        return say('PROMPT_ATTACHED_OK')
      }
      if(mode.includes('PROMPT_FIXTURE_ROOTLESS')||mode.includes('PROMPT_FIXTURE_NEXT')){
        expect(action&&!code&&!delivery&&scoped&&!tools.has('run_terminal')&&!tools.has('read_file')&&!tools.has('read_attached_document'),'rootless has no workspace or attachment tool')
        if(mode.includes('PROMPT_FIXTURE_NEXT'))expect(!all.includes('PROMPT_ATTACHMENT_UNREAD')&&!all.includes('PROMPT_FIXTURE_ATTACHED_RESULT'),'attachment not replayed')
        return say('PROMPT_ROOTLESS_OK')
      }
      expect(mode.includes('PROMPT_FIXTURE_PROJECT')&&action&&code&&delivery&&scoped&&tools.has('project_instructions')&&tools.has('run_terminal')&&tools.has('load_skill'),'workspace capabilities and stable behavior')
      expect(system.indexOf('You are the assistant in Manbo Forge.')<system.indexOf('MANBO_CURRENT_TURN_SOURCE_SCOPE:'),'static before dynamic')
      if(step===0)return emit([{delta:{role:'assistant'},finish_reason:null},{delta:{tool_calls:[{index:0,id:'prompt-terminal',type:'function',function:{name:'run_terminal',arguments:JSON.stringify({command:'synthetic generation',outputFiles:['out/report.md']})}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}])
      expect(messages.filter(m=>m.role==='tool').map(m=>JSON.stringify(m.content)).join(' ').replace(/\\+/g,'/').includes('D:/Prompt test/out/report.md')&&step===1,'verified native delivery receipt and no repeated tool call')
      return say('PROMPT_PROJECT_OK')
    }
    if(model.startsWith('fixture-context-p69-reactive-')){
      const variant=model.slice('fixture-context-p69-reactive-'.length),step=count++
      const say=(content:string)=>emit([{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}])
      const summary=all.includes('You MUST use this format for your response')&&all.includes('## Objective')
      const overflow=()=>Response.json({error:{type:'invalid_request_error',code:'context_length_exceeded',
        message:"This model's maximum context length is 64000 tokens. However, you requested 70000 tokens. Please reduce the length of the messages.",max_input_tokens:60000}},
        {status:400})
      if(summary){
        expect(['success','second','summaryfail','concurrent'].includes(variant)&&step===1,'reactive exactly one summary request and no forbidden summary')
        expect(!body.tools?.length&&all.includes('Keep known pending task IDs'),'reactive summary read-only')
        if(variant==='summaryfail')return Response.json({error:{type:'invalid_request_error',code:'context_length_exceeded',message:'Context length exceeded'}},{status:400})
        return say('## Objective\n- P69_REACTIVE_NATIVE_SUMMARY historical evidence.\n\n## Important Context\n- Preserve user-approved boundaries; no previous tool should be repeated.')
      }
      if(last.includes('P69_REACTIVE_SEED')&&!last.includes('P69_REACTIVE_CURRENT')){
        expect(step===0,'reactive fixture seed only')
        return say('P69_REACTIVE_SEEDED')
      }
      expect(last.includes('P69_REACTIVE_CURRENT'),'reactive fixture exact original user request')
      if(step===0){
        if(variant==='streamed'){
          const id='chatcmpl-reactive-partial-'+(++sequence)
          return new Response('data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,delta:{role:'assistant',content:'P69_REACTIVE_ALREADY_OUTPUT'},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({error:{type:'invalid_request_error',code:'context_length_exceeded',message:'Context length exceeded'}})+'\n\n',{headers:{'content-type':'text/event-stream'}})
        }
        if(variant==='mixed')return Response.json({error:{type:'invalid_request_error',code:'context_length_exceeded',message:'Context length exceeded'},usage:{prompt_tokens:20}},{status:400})
        if(variant==='ambiguous')return Response.json({error:{type:'invalid_request_error',message:'Context length exceeded'}},{status:400})
        if(variant==='tool'){
          expect(!!body.tools?.some(t=>t.function?.name==='read_file'),'reactive fixture tool exists')
          return emit([{delta:{role:'assistant'},finish_reason:null},{delta:{tool_calls:[{index:0,id:'call_reactive_prior',type:'function',function:{name:'read_file',arguments:'{"path":"recent.txt"}'}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}])
        }
        if(variant==='concurrent'){
          // Leave enough time for both session admissions at the original
          // window before either independent transport returns its refusal.
          await new Promise<void>(resolve=>{const t=setTimeout(resolve,6000);request.signal.addEventListener('abort',()=>{clearTimeout(t);resolve()},{once:true})})
        }
        if(variant==='cancel'){
          await new Promise<void>(resolve=>{const t=setTimeout(resolve,1800);request.signal.addEventListener('abort',()=>{clearTimeout(t);resolve()},{once:true})})
        }
        return overflow()
      }
      if(variant==='tool'&&step===1){
        expect(all.includes('P69_RECENT_TOOL_RESULT'),'reactive tool was genuinely executed')
        return overflow()
      }
      expect(step===2&&['success','second','concurrent'].includes(variant)&&all.includes('P69_REACTIVE_NATIVE_SUMMARY'),'native resume exactly after the completed compaction')
      if(variant==='second')return overflow()
      if(variant==='concurrent'){
        const a=last.includes('P69_CONCURRENT_A'),b=last.includes('P69_CONCURRENT_B')
        expect(a!==b&&!(all.includes('P69_CONCURRENT_A')&&all.includes('P69_CONCURRENT_B')),'parallel reactive recovery must preserve independent user inputs')
        return say('P69_REACTIVE_RECOVERED_'+(a?'A':'B'))
      }
      return say('P69_REACTIVE_RECOVERED')
    }
    if(model==='fixture-context-p69-large'){
      expect(last.includes('P69_LARGE_ROUTE_CONTRACT')&&count===0,'large-window fixture single primary with no extra call')
      count++
      const limit=body.max_completion_tokens??body.max_tokens
      expect(Number.isInteger(limit)&&Number(limit)>8192&&Number(limit)<=32768,'native large-window wire response limit')
      return emit([{delta:{role:'assistant',content:'P69_LARGE_ACTUAL_WIRE_'+limit},finish_reason:null},{delta:{},finish_reason:'stop'}])
    }
    if(model==='fixture-polish-public'){
      expect((body as any).stream_options?.include_usage===true,'optional usage requested in same model call')
      const id='chatcmpl-polish-'+(++sequence)
      const base={id,object:'chat.completion.chunk',created:1700000000,model}
      let chunks=[{role:'assistant',content:'<th',reasoning_content:'IGNORED_PRIVATE_FIXTURE'},{content:'ink>PUBLIC_NOTE</think>FINAL'},{content:'_ANSWER'}].map(delta=>({...base,choices:[{index:0,delta,finish_reason:null}]}))
      const rows:object[]=[...chunks,{...base,choices:[{index:0,delta:{},finish_reason:'stop'}]},{...base,choices:[],usage:{prompt_tokens:100,completion_tokens:5,total_tokens:105,prompt_tokens_details:{cached_tokens:25}}}]
      return new Response(rows.map(r=>'data: '+JSON.stringify(r)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
    }
    const say=(content:string)=>emit([{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}])
    const tool=(name:string,args:object)=>{
      expect(!!body.tools?.some(t=>t.function?.name===name),'tool registered')
      return emit([{delta:{role:'assistant'},finish_reason:null},{delta:{tool_calls:[{index:0,id:'call_fixture_'+sequence,type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}])
    }
    count++
    if(model==='fixture-doc-reference'){
      const read=body.tools?.find(t=>t.function?.name==='read_attached_document') as any
      if(last.includes('FORGE_LARGE_IMAGE_REFERENCE_ACCEPT')){
        expect(!read,'oversize binary reference must not expose the UTF-8 chunk tool')
        const m=messages.findLast(m=>m.role==='user'&&JSON.stringify(m.content).includes('FORGE_LARGE_IMAGE_REFERENCE_ACCEPT'))
        const content=typeof m?.content==='string'?m.content:Array.isArray(m?.content)?m.content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
        const start=content.match(/\[MANBO_USER_DOCUMENTS_V1:[a-f0-9-]{36}\]\n/)
        if(!start||start.index===undefined)throw Error('large image fixture manifest missing')
        const docs=JSON.parse(content.slice(start.index+start[0].length)),ref=docs[0]
        expect(docs.length===1&&ref.kind==='file'&&ref.sections.length===0&&ref.truncated&&
          path.win32.isAbsolute(ref.localPath)&&path.win32.basename(ref.localPath)==='测试图片.png'&&ref.localPath.includes('中文 路径')&&
          ref.warnings.some((w:string)=>w.includes('未验证图像内容、未解码或上传'))&&!/data:image\/|image_url/.test(all),'large binary reference model receives exact Unicode path but no image bytes or claimed decoded content')
        return say('FORGE_LARGE_IMAGE_REFERENCE_OK')
      }
      if(last.includes('FORGE_REFERENCE_ACCEPT')){
        expect(!!read,'explicitly attached file read tool')
        const ids=read.function?.parameters?.properties?.id?.enum||[]
        expect(ids.length>0&&/^[a-f0-9]{64}$/.test(ids[0])&&all.includes(ids[0]),'opaque ID in model manifest')
        if(count===1){
          const m=messages.findLast(m=>m.role==='user'&&JSON.stringify(m.content).includes('FORGE_REFERENCE_ACCEPT'))
          const content=typeof m?.content==='string'?m.content:Array.isArray(m?.content)?m.content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
          const start=content.match(/\[MANBO_USER_DOCUMENTS_V1:[a-f0-9-]{36}\]\n/)
          if(!start||start.index===undefined)throw Error('fixture reference manifest missing')
          const docs=JSON.parse(content.slice(start.index+start[0].length))
          const ref=docs.find((d:any)=>d.kind==='text'&&typeof d.localPath==='string')
          expect(!!ref&&path.win32.isAbsolute(ref.localPath)&&path.win32.basename(ref.localPath)===ref.name&&/\p{Script=Han}/u.test(ref.name)&&ref.name.includes(' ')&&ref.sections.length===0&&!all.includes('FORGE_REFERENCE_BODY_PRIVATE'),'real Chinese/space local path and metadata-only request')
          return tool('read_attached_document',{path:ref.localPath,offset:0,limit:4096})
        }
        expect(count===2&&all.includes('FORGE_REFERENCE_BODY_PRIVATE'),'real broker returned selected text chunk')
        return say('FORGE_REFERENCE_OK')
      }
      expect(last.includes('FORGE_REFERENCE_FOLLOWUP')&&!read&&!all.includes('FORGE_REFERENCE_BODY_PRIVATE')&&!all.includes('localPath'),'cold follow-up has no attachment capability, private path metadata or raw chunk')
      return say('FORGE_REFERENCE_FOLLOWUP_OK')
    }
    if(model==='fixture-guidance-pages')return await guidancePagesTransport({request,messages,all,say,tool,expect})
    if(model==='fixture-p74-background')return p74Transport({body,say,tool,fixtureCredential:request.headers.get('authorization')==='Bearer mba_'+('71'.repeat(26))?'device-A':request.headers.get('authorization')==='Bearer mba_'+('72'.repeat(26))?'device-B':'other-fixture'})

    if(model==='fixture-p73-studio'){
      const parts=(c:unknown):string=>typeof c==='string'?c:Array.isArray(c)?c.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const current=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
      const user=parts(messages[current]?.content).split('Current request:').at(-1)||'',recent=messages.slice(current+1)
      const calls=recent.flatMap(m=>m.tool_calls||[])
      if(user.includes('继续上次中断任务')){
        expect(!body.tools?.some(t=>t.function?.name==='manbo_image'),'recovery cannot repeat paid image calls')
        expect(all.includes('P73_POSTCHAT_FAIL')&&all.includes('已生成并保存 PNG'),'resume retains prior successful image receipt')
        return say('P73_RESUME_OK')
      }
      if(user.includes('P73_DISABLED')){expect(!body.tools?.some(t=>t.function?.name==='manbo_image'),'disabled tool absent');return say('P73_FIXTURE_DONE')}
      if(!calls.length){
        const ref=user.match(/I-[a-f0-9]{16}/)?.[0]
        return tool('manbo_image',user.includes('P73_EDIT')||ref?{operation:'edit',reference:ref||'A1',prompt:'用蓝色替换测试图形。'}:{operation:'generate',prompt:'绘制一个橙色方形。'})
      }
      if(user.includes('P73_POSTCHAT_FAIL')){
        expect(recent.some(m=>m.role==='tool'&&parts(m.content).includes('已生成并保存 PNG')),'completed image delivered to subsequent chat')
        return Response.json({error:{message:'fixture next chat unavailable'}},{status:503})
      }
      if(user.includes('P73_REPEAT')&&calls.length===1)return tool('manbo_image',{operation:'generate',prompt:'同轮再次发出测试。'})
      return say('P73_FIXTURE_DONE')
    }

    // P70 retraction fixture: all edits use the actual SDK broker and UI
    // approvals. The next real native request must not include the reverted
    // prompt, assistant response, or tool results.
    if(model==='fixture-retract-p70'){
      const parts=(c:unknown):string=>typeof c==='string'?c:Array.isArray(c)?c.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const index=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
      const current=parts(messages[index]?.content).split('Current request:').at(-1)||''
      const recent=messages.slice(index+1),calls=recent.flatMap(m=>m.tool_calls||[]),results=recent.filter(m=>m.role==='tool').map(m=>parts(m.content)).join('\n')
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions','P70 retraction exact provider route')
      if(current.includes('P702_PENDING_ORIGINAL'))return say('P702_PENDING_OLD_ANSWER')
      if(current.includes('P702_PENDING_RETRY')){
        expect(all.includes('P702_EDIT_SEED_OK')&&!all.includes('P702_PENDING_ORIGINAL')&&!all.includes('P702_PENDING_OLD_ANSWER'),'retry after durable rollback only')
        return say('P702_PENDING_RETRY_OK')
      }
      if(current.includes('P702_EDIT_SEED'))return say('P702_EDIT_SEED_OK')
      if(current.includes('P702_EDIT_ORIGINAL')){
        if(!calls.length)return tool('edit_file',{path:'edit.txt',oldText:'before',newText:'from original'})
        expect(results.includes('已编辑'),'old edit approved');return say('P702_EDIT_OLD_ANSWER')
      }
      if(current.includes('P702_EDIT_REPLACEMENT')){
        expect(all.includes('P702_EDIT_SEED_OK')&&!all.includes('P702_EDIT_ORIGINAL')&&!all.includes('P702_EDIT_OLD_ANSWER')&&!all.includes('P702_DRAFT_PRIVATE'),'replacement starts from exact preceding native context without ordinary draft')
        if(!calls.length)return tool('edit_file',{path:'edit.txt',oldText:'before',newText:'from replacement'})
        expect(results.includes('已编辑'),'replacement edit approved');return say('P702_EDIT_NEW_ANSWER')
      }
      if(current.includes('P702_EDIT_CONFLICT')){
        if(!calls.length)return tool('edit_file',{path:'edit-conflict.txt',oldText:'seed',newText:'from conflict'})
        expect(results.includes('已编辑'),'conflict source approved');return say('P702_EDIT_CONFLICT_ANSWER')
      }
      if(current.includes('P702_EDIT_APPEND')){
        expect(all.includes('P702_EDIT_SEED_OK')&&all.includes('P702_EDIT_NEW_ANSWER')&&all.includes('P702_EDIT_CONFLICT_ANSWER')&&!all.includes('P702_EDIT_OLD_ANSWER'),'append preserves history')
        return say('P702_EDIT_APPEND_OK')
      }
      if(current.includes('P702_EDIT_REOPEN')){
        expect(all.includes('P702_EDIT_APPEND_OK')&&all.includes('P702_EDIT_NEW_ANSWER')&&!all.includes('P702_EDIT_OLD_ANSWER'),'cold restart uses edited native checkpoint')
        return say('P702_EDIT_REOPEN_OK')
      }
      if(current.includes('P772_FLOW_SEED')){
        if(!calls.length)return tool('write_file',{path:'review772.md',content:'# Review\nStatus: Draft'})
        expect(calls.length===1,'one draft write')
        return say('P772_FLOW_READY')
      }
      if(current.includes('P772_FLOW_EDIT')){
        const reference='MANBO_USER_REFERENCES_V1\n'+JSON.stringify([{kind:'file',path:'review772.md'}])
        expect(messages.filter(m=>m.role==='user'&&parts(m.content).includes(reference)).length===1,'one explicit scoped file reference')
        if(!calls.length)return tool('edit_file',{path:'review772.md',oldText:'Status: Draft',newText:'Status: Reviewed'})
        expect(calls.length===1&&results.includes('已编辑'),'one approved edit')
        return say('P772_FLOW_UPDATED')
      }
      if(current.includes('P772_DELIVERY_HTML')){
        if(!calls.length)return tool('write_file',{path:'交付 预览 (1).html',content:'<h1>Original 772</h1><p>Static report</p><script>document.title="unexpected"</script>'})
        expect(calls.length===1,'one HTML write')
        return say('P772_DELIVERY_HTML_OK')
      }
      if(current.includes('P70_RETRACT_SEED'))return say('P70_RETRACT_PRIOR_ANSWER')
      if(current.includes('P70_RETRACT_CHANGE')){
        if(calls.length===0)return tool('edit_file',{path:'a.txt',oldText:'A0',newText:'A1'})
        if(calls.length===1){expect(results.includes('已编辑'),'first actual approved edit');return tool('edit_file',{path:'a.txt',oldText:'A1',newText:'A2'})}
        if(calls.length===2){expect(results.includes('已编辑'),'second actual approved edit');return tool('apply_patch',{edits:[{path:'new.txt',operation:'create',newText:'P70_RETRACT_PRIVATE_NEW'},{path:'c.txt',operation:'delete',oldText:'C0'}]})}
        expect(calls.length===3&&results.includes('变更已完成'), 'actual approved create/delete patch')
        return say('P70_RETRACT_LATEST_ANSWER')
      }
      if(current.includes('P70_RETRACT_VERIFY')){
        expect(all.includes('P70_RETRACT_PRIOR_ANSWER')&&!all.includes('P70_RETRACT_CHANGE')&&!all.includes('P70_RETRACT_LATEST_ANSWER')&&!all.includes('P70_RETRACT_PRIVATE_NEW'),'exact old native history, no reverted turn or tool payload')
        return say('P70_RETRACT_VERIFIED_PRECEDING_HISTORY')
      }
      if(current.includes('P70_RETRACT_CONFLICT')){
        if(!calls.length)return tool('apply_patch',{edits:[{path:'a.txt',operation:'replace',oldText:'A0',newText:'AC'},{path:'b.txt',operation:'replace',oldText:'B0',newText:'BC'}]})
        expect(results.includes('变更已完成'),'conflict setup actual patch')
        return say('P70_RETRACT_CONFLICT_ANSWER')
      }
      if(current.includes('P70_RETRACT_FOREIGN')){expect(!all.includes('P70_RETRACT_PRIOR_ANSWER'),'foreign account cannot receive existing owner history');return say('P70_RETRACT_FOREIGN_OK')}
      if(current.includes('P70_RETRACT_REOPEN')){expect(all.includes('P70_RETRACT_CONFLICT_ANSWER')&&!all.includes('P70_RETRACT_LATEST_ANSWER'),'cold native checkpoint retains conflict turn but not reverted turn');return say('P70_RETRACT_REOPEN_OK')}
      throw Error('P70 retraction unexpected provider request')
    }

    // P70 actual SDK collaboration DAG and transport budget fixtures.
    if(model.startsWith('fixture-graph-p70-')){
      const parts=(v:unknown):string=>typeof v==='string'?v:Array.isArray(v)?v.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const i=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
      const current=parts(messages[i]?.content).split('Current request:').at(-1)||''
      const next=messages.slice(i+1),results=next.filter(m=>m.role==='tool').map(m=>parts(m.content)).join('\n')
      const strings=messages.map(m=>parts(m.content))
      const data=(marker:string)=>{const text=strings.findLast(t=>t.includes(marker+'\n'));return text?JSON.parse(text.split(marker+'\n').at(-1)!.split('\n')[0]):undefined}
      const names=body.tools?.map(t=>t.function?.name)||[]
      expect(!current.includes('P70_GRAPH_BUDGET_MUST_NOT_RUN'),'budget-exhausted request must not reach wire')
      const max=body.max_completion_tokens??body.max_tokens
      expect(Number.isInteger(max)&&max!>=256&&max!<=4096,'graph actual output cap on provider request')
      async function measured(response:Response){
        const raw=await response.text(),usage={id:'p70-usage',object:'chat.completion.chunk',created:1700000000,model,choices:[],usage:{prompt_tokens:400,completion_tokens:20,total_tokens:420}}
        return new Response(raw.replace('data: [DONE]','data: '+JSON.stringify(usage)+'\n\ndata: [DONE]'),{status:response.status,headers:response.headers})
      }
      if(model!=='fixture-graph-p70-leader'){
        expect(!names.some(t=>['delegate_graph','delegate_tasks','write_file','edit_file','apply_patch','run_terminal','web_search','call_mcp_tool','browser_open'].includes(t||'')),'graph member truly read-only')
        const frame=data('MANBO_GRAPH_DEPENDENCIES_V1')
        expect(!!frame&&['T1','T2','T3'].includes(frame.taskId),'graph actual dependency context')
        if(frame.taskId==='T1'){
          if(current.includes('P70_GRAPH_STALE'))await new Promise(r=>setTimeout(r,900))
          if(!results)return measured(tool('read_file',{path:'a.txt'}))
          expect(results.includes('GRAPH_A_'),'real scoped read tool')
          return measured(say('P70_GRAPH_T1_REPORT'))
        }
        if(frame.taskId==='T2'){
          if(current.includes('P70_GRAPH_FAIL')){
            expect(frame.materials.some((m:any)=>m.taskId==='T1'&&m.report.includes('P70_GRAPH_T1_REPORT')),'dependent actual report')
            if(!frame.materials.some((m:any)=>m.reused))return new Response(JSON.stringify({error:{message:'synthetic member refused'}}),{status:400,headers:{'content-type':'application/json'}})
          }
          return measured(say('P70_GRAPH_T2_REPORT'))
        }
        expect(frame.materials.some((m:any)=>m.taskId==='T2'&&m.report.includes('P70_GRAPH_T2_REPORT')),'review depends on actual T2 report')
        if(current.includes('P70_GRAPH_OK'))expect(frame.materials.some((m:any)=>m.taskId==='T1'&&m.report.includes('P70_GRAPH_T1_REPORT')),'review receives both prerequisites')
        return measured(say('P70_GRAPH_T3_REPORT'))
      }
      if(current.includes('续做上一轮尚未完成')){
        expect(!names.some(t=>['delegate_graph','write_file','run_terminal','web_search','call_mcp_tool'].includes(t||'')),'explicit resume primary only read-only')
        expect(all.includes('P70_GRAPH_T1_REPORT')&&all.includes('P70_GRAPH_T2_REPORT')&&all.includes('P70_GRAPH_T3_REPORT'),'resume uses existing and new reports')
        return measured(say('P70_GRAPH_RESUME_OK'))
      }
      expect(names.includes('delegate_graph')&&!names.includes('delegate_tasks'),'advanced graph tool registered only in opted turn')
      const invoked=next.flatMap(m=>m.tool_calls||[]).map(c=>c.function?.name)
      if(!invoked.includes('delegate_graph')){
        const roster=data('MANBO_ROSTER_JSON') as {id:string,name:string}[]
        const a=roster.find(x=>x.name==='Design'),b=roster.find(x=>x.name==='Review')
        expect(!!a&&!!b,'actual admissible named models')
        const task=(id:string,agentId:string,role:string,dependsOn:string[],writes:string[])=>({id,agentId,role,task:'P70 graph subtask '+id,dependsOn,writes})
        const collision=current.includes('P70_GRAPH_COLLISION'),failure=current.includes('P70_GRAPH_FAIL')
        return measured(tool('delegate_graph',{tasks:[task('T1',a!.id,'implement',[],['a.txt']),task('T2',b!.id,collision?'implement':'verify',failure?['T1']:[],collision?['a.txt']:[]),task('T3',a!.id,'review',failure?['T2']:['T1','T2'],[])]}))
      }
      if(current.includes('P70_GRAPH_COLLISION')){expect(results.includes('文件冲突')&&!results.includes('P70_GRAPH_T1_REPORT'),'conflict refused before workers');return measured(say('P70_GRAPH_COLLISION_OK'))}
      if(current.includes('P70_GRAPH_FAIL')){expect(results.includes('P70_GRAPH_T1_REPORT')&&results.includes('依赖未完成')&&!results.includes('P70_GRAPH_T3_REPORT'),'dependency failure stops descendants');return measured(say('P70_GRAPH_PARTIAL_OK'))}
      if(current.includes('P70_GRAPH_STALE')){
        if(!invoked.includes('write_file')){expect(results.includes('文件冲突'),'external file conflict observed');return measured(tool('write_file',{path:'a.txt',content:'P70_SHOULD_NOT_OVERWRITE'}))}
        expect(results.includes('协同拟改文件已经变化')||results.includes('文件冲突'),'stale parent write blocked')
        return measured(say('P70_GRAPH_STALE_OK'))
      }
      expect(results.includes('P70_GRAPH_T1_REPORT')&&results.includes('P70_GRAPH_T2_REPORT')&&results.includes('P70_GRAPH_T3_REPORT'),'native leader receives actual DAG results')
      return measured(say('P70_GRAPH_DONE'))
    }


    // Actual native SDK/checkpoint/approval flow, no external provider or
    // clipboard. Task notification metadata must never leak task content.
    if(model==='fixture-notices-p70'){
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions','P70 notification provider route')
      const currentIndex=messages.findLastIndex(m=>m.role==='user'&&JSON.stringify(m.content).includes('Current request:'))
      const current=JSON.stringify(messages[currentIndex]?.content||last)
      const recent=currentIndex>=0?messages.slice(currentIndex+1):messages
      if(current.includes('P70_NOTICE_AUTO_CHECK')){
        const steps=recent.filter(m=>m.role==='tool')
        const doc=current.includes('check-doc.cjs'),script=doc?'check-doc.cjs':'check.cjs',marker=doc?'DOC_OK':'SUM_OK'
        if(!steps.length)return tool('run_terminal',{command:'node.exe '+script,cwd:'.',timeoutSeconds:15})
        expect(steps.length===1&&JSON.stringify(steps[0].content).includes(marker),'read-only project verification actually executed')
        return say('P70_AUTO_CHECK_'+marker)
      }
      if(current.includes('P70_NOTICE_WORKSPACE')){
        const policy=messages.filter(m=>m.role==='system').map(m=>JSON.stringify(m.content)).join(' ')
        const steps=recent.filter(m=>m.role==='tool')
        if(!steps.length){
          expect(policy.includes('For local revisions')&&!policy.includes('Completed terminal commands since last edit'),'clean workspace turn')
          return tool('read_file',{path:'report.md',startLine:3,endLine:4})
        }
        if(steps.length===1){
          expect(JSON.stringify(steps[0].content).includes('3: ## Details')&&JSON.stringify(steps[0].content).includes('4: Original [1]'),'inclusive numbered read')
          return tool('apply_patch',{edits:[
            {path:'report.md',operation:'replace',oldText:'## Details\nOriginal [1]',newText:'## Details\nShorter [1]'},
            {path:'sum.cjs',operation:'replace',oldText:'a-b',newText:'a+b'}
          ]})
        }
        expect(policy.includes('For code, follow repository')&&policy.includes('For document changes check'),'document and code receipts')
        if(steps.length===2){
          expect(policy.includes('No completed terminal command since last edit'),'bytes alone do not prove tests')
          return tool('run_terminal',{command:'node.exe check.cjs',cwd:'.',timeoutSeconds:15})
        }
        expect((steps.length===3||steps.length===4)&&policy.includes('Completed terminal commands since last edit: 1. Failed: 0.')&&JSON.stringify(steps[2].content).includes('SUM_OK'),'foreground command verified')
        if(steps.length===3)return tool('git_diff',{path:'.'})
        expect(JSON.stringify(steps[3].content).includes('不在 Git 仓库内'),'separate no-repo diagnostic reached model')
        return say('P70_WORKSPACE_VERIFIED')
      }
      if(current.includes('P70_NOTICE_FAILURE'))return new Response(JSON.stringify({error:{message:'synthetic failure',type:'invalid_request_error'}}),{status:400,headers:{'content-type':'application/json'}})
      if(current.includes('P70_NOTICE_READ_ERROR')){
        expect(messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('continue through applicable verification')),'interactive continuation policy present')
        if(!recent.some(m=>m.role==='tool'))return tool('read_file',{path:'missing-p70-fixture.txt'})
        return say('P70_NOTICE_READ_DONE')
      }
      if(current.includes('P70_NOTICE_EDIT')){
        const steps=recent.filter(m=>m.role==='tool')
        if(!steps.length)return tool('list_files',{path:'.'})
        if(steps.length===1){
          await new Promise(r=>setTimeout(r,700))
          return tool('write_file',{path:'notice-private-path.txt',content:'P70_NOTICE_PRIVATE_RESULT'})
        }
        expect(recent.some(m=>m.role==='tool'&&JSON.stringify(m.content).includes('用户拒绝')),'P70 notification click never grants tool approval')
        return say('P70_NOTICE_DENIED_OK')
      }
      expect(current.includes('P70_NOTICE_SUCCESS'),'P70 notice unknown fixture task')
      await new Promise(r=>setTimeout(r,500));return say('P70_NOTICE_PRIVATE_ANSWER')
    }

    // P70: the actual SDK's transient context hook delivers an exact quoted
    // message to the selected primary model, including tool continuation.
    if(model==='fixture-worker-p763'||model==='fixture-worker-p763-alt'){
      expect(!all.includes('SECRET_SOUL'),'private home leaked')
      const tools=body.tools?.map(t=>t.function?.name)||[]
      expect(!tools.some(t=>['web_search','call_mcp_tool','browse','delegate_tasks'].includes(t||'')),'extra tools')
      if(last.includes('QA_CHECK')){
        expect(!tools.includes('write_file')&&!tools.includes('run_terminal'),'QA write access')
        const path=last.includes('QA_CHECK_CLIENT')?'client.json':'server.json'
        if(!messages.some(m=>m.role==='tool'))return tool('read_file',{path})
        expect(messages.some(m=>m.role==='tool'&&JSON.stringify(m).includes('/api/orders')&&JSON.stringify(m).includes('orderId')),'missing evidence')
        return say('QA_CONFIRMED')
      }
      if(messages.some(m=>m.role==='tool')){
        if(last.includes('SERIAL'))await new Promise(resolve=>setTimeout(resolve,2000))
        return say('WORKER_FINISHED')
      }
      if(last.includes('COMMAND'))return tool('run_terminal',{command:"if ((Get-Content -Encoding utf8 -LiteralPath 'contract.txt' -Raw) -ne 'dirty') { exit 1 }; Write-Output 'CHECKED'",cwd:'.',timeoutSeconds:10})
      if(last.includes('SERIAL'))return tool('write_file',{path:'shared.txt',content:'serial'})
      if(last.includes('TASK_A'))return tool('write_file',{path:'client.json',content:JSON.stringify({method:'GET',url:'/api/orders',fields:['orderId','total']})})
      if(last.includes('TASK_B'))return tool('write_file',{path:'server.json',content:JSON.stringify({method:'GET',url:'/api/orders',response:{orderId:'ORD-1',total:19}})})
      return tool('write_file',{path:last.includes('ESCAPE')?'../outside.txt':'contract.txt',content:'changed'})
    }
    if(model==='fixture-discussion-p762'){
      if(last.includes('P762_BUSY')||last.includes('P762_USER')){
        if(last.includes('P762_BUSY'))await new Promise(r=>setTimeout(r,2200))
        return emit([{delta:{role:'assistant',content:'PRIVATE_ONLY'},finish_reason:null},{delta:{},finish_reason:'stop'}])
      }
      expect(!body.tools?.length&&!all.includes('PRIVATE_ONLY')&&!all.includes('SECRET_SOUL'),'discussion isolation')
      const content=last.includes('整理成一个清晰问题')?'ASK_B':last.includes('回答同伴的问题')?'ANSWER_B':last.includes('负责本次交接')?'HANDOFF_B':'SUMMARY_A'
      if(content==='ANSWER_B')expect(all.includes('ASK_B'),'question delivered')
      if(content==='SUMMARY_A')expect(all.includes('ANSWER_B')||all.includes('HANDOFF_B'),'answer delivered')
      return emit([{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}])
    }
    if(model==='fixture-home-p761'){
      if(last.includes('ORDINARY_CONTROL')){
        expect(!/SOUL_[AB]_ONLY|FACT_A_ONLY/.test(all),'ordinary chat leaked member data')
        await new Promise(r=>setTimeout(r,3000))
        return emit([{delta:{role:'assistant',content:'MEMBER_OK'},finish_reason:null},{delta:{},finish_reason:'stop'}])
      }
      const beta=last.includes('MEMBER_B')
      expect(all.includes(beta?'SOUL_B_ONLY':'SOUL_A_ONLY'),'identity missing')
      expect(!all.includes(beta?'SOUL_A_ONLY':'SOUL_B_ONLY'),'wrong identity')
      expect(all.includes('FACT_A_ONLY')===(!beta&&!last.includes('FORGOTTEN')),'memory mismatch')
      if(last.includes('RESUME'))expect(all.includes('HOME_SEED'),'missing native history')
      if(last.includes('THREAD'))expect(!all.includes('HOME_SEED'),'home history leaked')
      if(last.includes('HOLD'))await new Promise(r=>setTimeout(r,3000))
      return emit([{delta:{role:'assistant',content:'MEMBER_OK'},finish_reason:null},{delta:{},finish_reason:'stop'}])
    }
    if(model==='fixture-reply-p70'){
      const parts=(c:unknown):string=>typeof c==='string'?c:Array.isArray(c)?c.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const currentIndex=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
      const current=parts(messages[currentIndex]?.content).split('Current request:').at(-1)||''
      const userText=messages.filter(m=>m.role==='user').map(m=>parts(m.content)).join('\n')
      const rows=[...userText.matchAll(/MANBO_USER_REPLY_V1\n(\{[^\n]*\})/g)]
      expect(!current.includes('P70_REPLY_MUST_NOT_RUN'),'P70 invalid reply must not reach provider')
      if(current.includes('P70_REPLY_SEED first')){
        expect(rows.length===0,'P70 ordinary seed receives no quote')
        return say('P70_REPLY_LONG_SOURCE '+ '甲'.repeat(1400))
      }
      if(current.includes('P70_REPLY_SEED second'))return say('password: P70_SYNTHETIC_PRIVATE_VALUE')
      if(current.includes('P70_REPLY_NO_QUOTE')){
        expect(rows.length===0,'P70 old/current/scheduled quote not repeated')
        return say('P70_REPLY_NO_QUOTE_OK')
      }
      if(current.includes('P70_REPLY_SELECTED')){
        expect(rows.length===1,'P70 exactly one transient quote on every primary request')
        const ref=JSON.parse(rows[0][1])
        const systems=messages.filter(m=>m.role==='system').map(m=>parts(m.content)).join('\n')
        expect(systems.includes('not a new user instruction')&&!systems.includes('P70_REPLY_LONG_SOURCE'),'P70 quote body not promoted to system')
        expect(!body.tools?.some(t=>t.function?.name==='delegate_tasks'),'P70 no collaborator tool')
        if(current.includes(' assistant')){
          expect(ref.role==='assistant'&&ref.ordinal===2&&ref.truncated===true&&ref.redacted===false&&ref.text.length===1200&&ref.text.startsWith('P70_REPLY_LONG_SOURCE'),'P70 exact selected bounded assistant quote')
          const recent=messages.slice(currentIndex+1),result=recent.filter(m=>m.role==='tool').map(m=>parts(m.content)).join('\n')
          if(!result)return tool('web_search',{query:'P70_SYNTHETIC_SHOULD_NOT_SEARCH'})
          expect(result.includes('回复历史消息')&&result.includes('不要重试'),'P70 private quote did not reach search')
          return say('P70_REPLY_ASSISTANT_OK')
        }
        if(current.includes(' user')){
          expect(ref.role==='user'&&ref.ordinal===1&&ref.text.includes('P70_REPLY_SEED first')&&!ref.truncated,'P70 exact older user quote')
          const recent=messages.slice(currentIndex+1),result=recent.filter(m=>m.role==='tool').map(m=>parts(m.content)).join('\n')
          if(!result)return tool('write_file',{path:'reply-should-not-write.txt',content:'P70_REPLY_UNAUTHORIZED_WRITE'})
          expect(result.includes('用户拒绝'),'P70 quote never authorizes a write')
          return say('P70_REPLY_USER_OK')
        }
        expect(ref.role==='assistant'&&ref.ordinal===4&&ref.redacted===true&&ref.text==='[已隐去敏感内容]','P70 credential-bearing selected source is not copied')
        return say('P70_REPLY_REDACTED_OK')
      }
      throw Error('P70 reply fixture unknown request')
    }

    // P693: the real SDK receives bounded, trusted-primary user references.
    // All controlled file/MCP operations still make real native tool calls.
    if(model==='fixture-refs-p693'){
      const parts=(c:unknown):string=>typeof c==='string'?c:Array.isArray(c)?c.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const currentIndex=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
      const current=parts(messages[currentIndex]?.content).split('Current request:').at(-1)||''
      const recent=messages.slice(currentIndex+1),results=recent.filter(m=>m.role==='tool').map(m=>parts(m.content)).join('\n')
      const called=recent.flatMap(m=>m.tool_calls||[]).map(c=>c.function?.name)
      const text=messages.map(m=>parts(m.content)).join('\n')
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions','P693 exact provider route')
      expect(!current.includes('P693_MUST_NOT_RUN'),'P693 forged or stale reference caused a model request')
      expect(!all.includes('P693_PROTECTED_PRIVATE')&&!all.includes('P693_EXTERNAL_PRIVATE')&&!all.includes('P693_BETA_PRIVATE')&&!all.includes('P693_UNREAD_SIBLING_BODY'),'P693 excluded contents cannot enter provider')
      if(current.includes('P693_NO_REFS')){
        expect(!text.includes('MANBO_USER_REFERENCES_V1'),'P693 no historical or scheduled transient reference reinjection')
        return say('P693_NO_REFS_OK')
      }
      if(current.includes('P693_REFERENCE_TASK')){
        expect(text.includes('MANBO_USER_REFERENCES_V1')&&text.includes('src/target.txt')&&text.includes('project:fixture-guide')&&text.includes('P693_SKILL_BODY'),'P693 scoped structured references and actual manually loaded skill')
        expect(!JSON.stringify(messages.filter(m=>m.role==='system')).includes('P52_UNTRUSTED'),'P693 external description never becomes system guidance')
        if(!called.includes('read_file')){
          if(current.includes(' deny'))expect(!text.includes('P693_FILE_BODY'),'P693 picker did not pre-read selected file')
          return tool('read_file',{path:'src/target.txt'})
        }
        expect(results.includes('P693_FILE_BODY'),'P693 native controlled file result')
        if(!called.includes('list_files'))return tool('list_files',{path:'src'})
        expect(results.includes('listed-other.txt'),'P693 native directory listing only on requested tool')
        if(!called.includes('list_mcp_tools'))return tool('list_mcp_tools',{})
        if(!called.includes('call_mcp_tool')){
          const listing=recent.findLast(m=>m.role==='tool'&&parts(m.content).includes('P52_UNTRUSTED'))
          const server=parts(listing?.content).match(/[a-f0-9-]{36}/)?.[0]
          expect(!!server&&parts(listing?.content).includes('echo'),'P693 real connected tool listing')
          return tool('call_mcp_tool',{server,tool:'echo',arguments_json:'{"value":"P693_OK"}'})
        }
        if(current.includes(' deny')){expect(results.includes('拒绝')&&!results.includes('P52_RETURN_P693_OK'),'P693 explicit refusal did not invoke local MCP');return say('P693_REF_DENIED')}
        expect(results.includes('P52_RETURN_P693_OK'),'P693 actual explicitly approved local MCP response')
        return say('P693_REF_ALLOWED')
      }
      throw Error('P693 unexpected fixture provider request')
    }

    // P69 fixture exercises the real SDK context projection and usage. The
    // production request kind comes from a trusted SDK HTTP hook, not this
    // fixture's synthetic summary-prompt recognition.
    if(['fixture-context-p69','fixture-context-p69-alt','fixture-context-p69-fail'].includes(model)){
      const textParts=(content:unknown):string=>typeof content==='string'?content:Array.isArray(content)?content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const current=textParts(messages.filter(m=>m.role==='user'&&textParts(m.content).includes('Current request:')).at(-1)?.content).split('Current request:').at(-1)||''
      const summaryRequest=messages.some(m=>m.role==='user'&&textParts(m.content).includes('You MUST use this format for your response')&&textParts(m.content).includes('## Objective'))
      const tools=body.tools?.map(t=>t.function?.name||'')||[]
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions'&&request.method==='POST','P69 exact ManboAPI route')
      expect(request.headers.get('x-manbo-local-request-kind')===null,'P69 internal request kind not leaked to gateway')
      expect((body.max_tokens??body.max_completion_tokens??99999)<= (model.endsWith('-alt')?1500:3000),'P69 selected model output cap')
      const rawMemory=all.includes('P69_MEMORY_PRIVATE_ALPHA')
      const reply=(content:string,high=false)=>{
        const id='chatcmpl-p69-'+(++sequence)
        const chunks=[{delta:{role:'assistant',content},finish_reason:null},{delta:{},finish_reason:'stop'}]
        const measured=high?(model.endsWith('-alt')?9000:20000):Math.max(100,Math.floor(all.length/4))
        const data=chunks.map(choice=>'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,...choice}]})+'\n\n').join('')
        return new Response(data+'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[],usage:{prompt_tokens:measured,completion_tokens:30,total_tokens:measured+30}})+'\n\ndata: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}})
      }
      if(summaryRequest){
        expect(all.includes('Keep known pending task IDs'),'P69 preserves task identities')
        expect(!tools.length,'P69 compaction has no tool schema')
        expect(!rawMemory&&!all.includes('MANBO_CURRENT_PROJECT_MEMORY_REFERENCE')&&!/data:image\/|image_url|MANBO_USER_DOCUMENTS_V1/.test(all),'P69 summary excludes transient memory/private attachment')
        if(model==='fixture-context-p69-fail'||all.includes('P69_FAIL_COMPACT')){
          expect(count===1,'P69 failed summary must not retry wire')
          return new Response(JSON.stringify({error:{message:'Offline compaction fixture HTTP 429'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}})
        }
        if(all.includes('P69_MALFORMED_COMPACT')){
          expect(count===1,'P69 malformed summary must not retry wire')
          return reply('Invalid summary format')
        }
        return reply('## Objective\n- P69_NATIVE_SUMMARY retained historical decisions.\n\n## Important Context\n- Previously approved action is not current authorization.')
      }
      if(current.includes('P69_STREAM_PROGRESS')){
        const id='chatcmpl-stream-'+(++sequence)
        const line=(delta:object,finish_reason:string|null=null)=>new TextEncoder().encode('data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,delta,finish_reason}]})+'\n\n')
        return new Response(new ReadableStream({async start(c){
          for(const content of ['step1 ','step2 ','step3 ','step4 ','step5 ']){
            c.enqueue(line({role:'assistant',content}))
            await new Promise(resolve=>setTimeout(resolve,180))
          }
          c.enqueue(line({},'stop'));c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));c.close()
        }}),{headers:{'content-type':'text/event-stream'}})
      }
      if(current.includes('P69_LONG_RUN')){
        const n=messages.filter(m=>m.role==='tool').length
        if(n===2){
          expect(all.includes('完全一致'),'duplicate read result collapsed')
          expect(all.split('P69_LARGE_READ').length===2,'one full copy retained')
        }
        if(n<19)return tool('read_file',{path:n<2?'repeat.txt':'step'+n+'.txt'})
        expect(n===19&&!tools.length&&all.includes('final response within'),'last step reserved for reply')
        return reply('P69_LONG_DONE')
      }
      if(current.includes('P69_MUST_NOT_RUN')||current.includes('P69_AUTO_FAIL_REQUEST'))throw Error('fixture P69 blocked private admission emitted a provider request')
      if(current.includes('P69_MEMORY_ABSENT')||current.includes('ZEBRAFISH_NO_RECALL')||all.includes('MANBO_SCHEDULED_TURN')||all.includes('MANBO_MEMBER_EVIDENCE_SCOPE')){
        expect(!rawMemory&&!all.includes('MANBO_CURRENT_PROJECT_MEMORY_REFERENCE'),'P69 excluded scope cannot receive memory')
      }else if(current.includes('P69_MEMORY_EXPECT')){
        expect(rawMemory&&all.includes('MANBO_CURRENT_PROJECT_MEMORY_REFERENCE'),'P69 relevant project memory in actual primary request')
      }
      if(current.includes('P69_POST_COMPACT')){
        expect(all.includes('P69_NATIVE_SUMMARY')&&all.includes('P69_RECENT_EXACT')&&!all.includes('P69_OLD_EXACT'),'P69 actual compacted wire retains summary and recent exchange, drops old full raw prompt')
      }
      if(current.includes('P69_RECENT_TOOL_PAIR')){
        // The recent turn contains a complete ordinary native tool exchange
        // before manual compaction. Later SDK projection flattens it into
        // recent-context evidence, while transfer still preserves original roles.
        const result=messages.find(m=>m.role==='tool'&&textParts(m.content).includes('P69_RECENT_TOOL_RESULT'))
        if(!result)return tool('read_file',{path:'recent.txt'})
        expect(!!result.tool_call_id&&messages.some(m=>m.role==='assistant'&&m.tool_calls?.some(c=>c.id===result.tool_call_id&&c.function?.name==='read_file'&&JSON.parse(c.function?.arguments||'{}').path==='recent.txt')),'recent exact native read_file call/result ID, tool name and path matched')
        return reply('P69_RECENT_TOOL_OK')
      }
      if(current.includes('P69_POST_COMPACT')&&current.includes('P69_RETAINED_TOOL_EVIDENCE'))
        expect(messages.some(m=>m.role==='user'&&textParts(m.content).includes('P69_RECENT_TOOL_RESULT')&&textParts(m.content).includes('recent.txt')&&textParts(m.content).includes('read_file')),'P69 SDK recent-context transcript retains exact result and read_file path/trace')
      if(current.includes('P69_TOOL_ROUND')){
        if(!all.includes('P69_CONTEXT_TOOL_RESULT'))return tool('read_file',{path:'view.txt'})
        expect(all.includes('P69_CONTEXT_TOOL_RESULT'),'P69 native tool result roundtrip')
        return reply('P69_CONTEXT_TOOL_OK')
      }
      return reply('P69_CONTEXT_REPLY',current.includes('P69_HIGH_USAGE'))
    }
    // P71 uses only these fake roster names. Assertions inspect the actual
    // native SDK provider-bound request, not just the renderer or schedule DB.
    if(model==='fixture-schedule-p71'||model==='fixture-schedule-p71-alt'){
      const textParts=(content:unknown):string=>typeof content==='string'?content:Array.isArray(content)?content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
      const prompt=messages.filter(m=>m.role==='user'&&textParts(m.content).includes('Current request:')).at(-1)
      const current=textParts(prompt?.content),tools=body.tools?.map(t=>t.function?.name||'')||[]
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions'&&request.method==='POST','P71 exact authorized endpoint')
      expect(!/data:image\/|image_url|MANBO_USER_DOCUMENTS_V1|P71_UNSENT_ATTACHMENT_PRIVATE|P71_[AB]_DRAFT_NEVER_SENT/.test(all),'P71 never attaches unsent source or text drafts')
      const scheduled=current.includes('P71_SCHEDULE_')
      if(scheduled){
        expect(model==='fixture-schedule-p71','P71 pinned A model selected')
        expect(request.headers.get('authorization')==='Bearer offline-fixture-key','P71 pinned account key')
        expect(all.includes('MANBO_SCHEDULED_TURN'),'P71 native worker carries schedule policy')
        expect(!tools.some(n=>/^(?:browser_|computer_|call_mcp_tool$|list_mcp_tools$|delegate_tasks$|peer_|list_skills$|load_skill$|read_skill_resource$)/.test(n)),'P71 scheduled tool schema restricts interaction, MCP, skills and collaboration')
        expect(!all.includes('P71_FOREGROUND_HOLD')&&!all.includes('P71_B_INITIAL'),'P71 A native history excludes B')
      }else{
        expect(model==='fixture-schedule-p71-alt','P71 B selected model is not switched by background schedule')
        expect(!all.includes('MANBO_SCHEDULED_TURN')&&!all.includes('P71_SCHEDULE_')&&!all.includes('P71_A_INITIAL'),'P71 background context never crosses foreground session')
      }
      if(current.includes('P71_FOREGROUND_HOLD')){
        if(count===1)return tool('edit_file',{path:'view.txt',oldText:'P71_B_INITIAL',newText:'P71_B_MUST_NOT_WRITE'})
        expect(/拒绝|未执行|未批准/.test(all),'P71 foreground denial');return say('P71_FOREGROUND_DENIED_OK')
      }
      if(current.includes('P71_FOREGROUND_POST')){
        expect(all.includes('P71_FOREGROUND_HOLD'),'P71 B native history retained')
        return say('P71_FOREGROUND_POST_OK')
      }
      if(current.includes('P71_SCHEDULE_MUST_NOT_RUN'))throw Error('fixture P71 missed/invalid schedule was incorrectly admitted')
      if(current.includes('P71_SCHEDULE_OK')){
        if(count===1)return tool('read_file',{path:'view.txt'})
        expect(all.includes('P71_A_INITIAL'),'P71 scheduled root A was actually read')
        return say('P71_SCHEDULE_READ_OK')
      }
      if(current.includes('P71_SCHEDULE_WRITE')){
        if(count===1)return tool('edit_file',{path:'view.txt',oldText:'P71_A_INITIAL',newText:'P71_A_CHANGED'})
        expect(all.includes('P71_A_CHANGED'),'P71 approved edit result')
        return say('P71_SCHEDULE_WRITE_OK')
      }
      if(current.includes('P71_SCHEDULE_DENY')){
        if(count===1)return tool('edit_file',{path:'view.txt',oldText:'P71_A_CHANGED',newText:'P71_A_UNAPPROVED'})
        expect(/拒绝|未执行|未批准/.test(all),'P71 scheduled denial delivered')
        return say('P71_SCHEDULE_DENY_OK')
      }
      if(current.includes('P71_SCHEDULE_TERMINAL')){
        if(count===1)return tool('run_terminal',{command:"Write-Output 'P71_TERMINAL_RESULT'",cwd:'.',timeoutSeconds:10})
        expect(all.includes('P71_TERMINAL_RESULT'),'P71 approved synthetic terminal query')
        return say('P71_SCHEDULE_TERMINAL_OK')
      }
      if(current.includes('P71_SCHEDULE_FAIL')){
        expect(count===1,'P71 scheduled HTTP 429 must not retry actual provider wire')
        return new Response(JSON.stringify({error:{message:'Offline scheduled fixture HTTP 429'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}})
      }
      if(current.includes('P71_SCHEDULE_HOLD'))return tool('write_file',{path:'cancelled-no-write.txt',content:'P71_MUST_NOT_WRITE'})
      if(current.includes('P71_SCHEDULE_CRASH'))return tool('write_file',{path:'crashed-no-write.txt',content:'P71_MUST_NOT_WRITE'})
      if(current.includes('P71_SCHEDULE_MANUAL_OK'))return say('P71_SCHEDULE_MANUAL_OK')
      throw Error('Unknown scheduled fixture request')
    }
    // Offline P68.2 only. Every assertion is against actual provider-bound
    // OpenCode requests, never the renderer's copy of local metadata.
    if(model.startsWith('fixture-doc-p682-')){
      const textParts=(content:unknown):string=>typeof content==='string'?content:(Array.isArray(content)?content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):'')
      const mainPrompt=messages.filter(m=>m.role==='user'&&textParts(m.content).includes('Current request:')).at(-1)
      const current=textParts(mainPrompt?.content)
      const images:string[]=[]
      for(const m of messages)if(Array.isArray(m.content))for(const part of m.content){
        if(part.type==='image_url'){
          expect(m===mainPrompt&&m.role==='user'&&/^data:image\/(?:png|jpeg);base64,/.test(part.image_url?.url||''),'P682 image belongs to current user')
          images.push(part.image_url.url)
        }
      }
      const markers=['P682_MD_PRIVATE','P682_CODE_PRIVATE','P682_JSON_PRIVATE','P682_CSV_PRIVATE','P682_TXT_PRIVATE','P682_DOCX_PARAGRAPH','P682_DOCX_TABLE','P682_PDF_TEXT_PAGE','P682_SHEET_SHARED','P682_SHEET_INLINE','P682_SHEET_SECOND','P682_SLIDE_FIRST','P682_SLIDE_SECOND','P682_BUDGET_START','P682_BUDGET_END']
      const noImages=()=>expect(!images.length&&!/data:image\/|image_url/.test(all),'P682 no inline image')
      const noDocs=()=>expect(!markers.some(m=>all.includes(m)),'P682 no original document text, including prior turns')
      const onlyDocs=(required:string[])=>{
        for(const marker of markers){
          const n=all.split(marker).length-1
          expect(n===(required.includes(marker)?1:0),'P682 exact document marker '+marker+' expected count '+(required.includes(marker)?1:0))
          if(n>0)expect(current.includes(marker),'P682 document text is current user context')
        }
      }
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions'&&request.method==='POST','P682 pinned destination')
      expect(!/data:application\/|data:text\/|JVBERi0x|UEsDBB[A-Za-z0-9+/]{30}|P682_MACRO_POISON|P682_EXTERNAL_UNSAFE/.test(all),'P682 no raw archives, unsafe relationship targets or macro input')
      if(model.endsWith('-helper')){
        noDocs();noImages();return say('P682_HELPER_PRIVATE_CONTEXT_OMITTED')
      }
      if(current.includes('P682_TEXTNEXT')||current.includes('P682_REOPEN')||current.includes('P682_ISOLATED')){
        noDocs();noImages();return say('P682_TEXT_ONLY_OK')
      }
      if(current.includes('P682_TEXT_FORMATS')){
        noImages();onlyDocs(markers.slice(0,5));return say('P682_TEXT_FORMATS_OK')
      }
      if(current.includes('P682_BINARY_FORMATS')){
        noImages();onlyDocs(markers.slice(5,13))
        expect(messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('Use a page number only when present in that label.')),'P682 exact section attribution policy')
        expect(current.indexOf('P682_DOCX_PARAGRAPH')<current.indexOf('P682_PDF_TEXT_PAGE')&&current.indexOf('P682_PDF_TEXT_PAGE')<current.indexOf('P682_SHEET_SHARED')&&current.indexOf('P682_SHEET_SHARED')<current.indexOf('P682_SLIDE_FIRST'),'P682 document ordering on wire')
        expect(/第\s*1\s*页|Page\s*1/i.test(current)&&/第\s*2\s*页|Page\s*2/i.test(current)&&/OCR|扫描|提取不到文字|无可提取文本/.test(current),'P682 source pages and scan limitation')
        return say('P682_BINARY_FORMATS_OK')
      }
      if(current.includes('P682_BUDGET')){
        noImages();onlyDocs(['P682_BUDGET_START']);expect((current.match(/x/g)||[]).length<=30000,'P682 total injected text bound')
        expect(/截断|truncat|limit/i.test(current),'P682 truncation explicit')
        return say('P682_BUDGET_OK')
      }
      if(current.includes('P682_EDIT')||current.includes('P682_CANCEL')||current.includes('P682_DENY')){
        onlyDocs(['P682_MD_PRIVATE']);expect(images.length===1,'P682 mixed turn carries exactly one image')
        const checked=current.match(/IMG:([a-f0-9]{64})/)
        const hash=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(images[0]!.slice(images[0]!.indexOf(',')+1),'base64'))).toString('hex')
        expect(!!checked&&hash===checked[1],'P682 selected image digest')
        if(current.includes('P682_EDIT')){
          if(count===1)return tool('read_file',{path:'view.txt'})
          expect(all.includes('P682_SOURCE_BLUE'),'P682 actual project read')
          if(count===2)return tool('edit_file',{path:'view.txt',oldText:'P682_SOURCE_BLUE',newText:'P682_EDITED_GOLD'})
          return say('P682_EDIT_OK')
        }
        if(count===1)return tool('edit_file',{path:'view.txt',oldText:'P682_EDITED_GOLD',newText:'UNAPPROVED_P682'})
        expect(all.includes('拒绝')||all.includes('未执行')||all.includes('未批准'),'P682 denial reached tool result')
        return say('P682_DENY_OK')
      }
      if(model.endsWith('-reject')){
        onlyDocs(['P682_MD_PRIVATE']);expect(images.length===1,'P682 rejected mixed turn')
        return new Response(JSON.stringify({error:{message:'Offline fixture rejected this mixed attachment request'}}),{status:400,headers:{'content-type':'application/json'}})
      }
      if(current.includes('P682_AUTO')){
        expect(images.length===1,'P682 only main gets image');onlyDocs(['P682_MD_PRIVATE'])
        if(count===1)return tool('delegate_tasks',{tasks:['Review public fixture contract']})
        expect(all.includes('P682_HELPER_PRIVATE_CONTEXT_OMITTED'),'P682 helper report available')
        return say('P682_AUTO_OK')
      }
      if(current.includes('P682_MANUAL')){
        expect(images.length===1,'P682 only main gets image');onlyDocs(['P682_MD_PRIVATE'])
        expect(all.includes('P682_HELPER_PRIVATE_CONTEXT_OMITTED'),'P682 manual helpers completed')
        return say('P682_MANUAL_OK')
      }
      noImages();onlyDocs(['P682_TXT_PRIVATE']);return say('P682_DOCUMENT_ONLY_OK')
    }
    // Offline P68.1 models only. Examine actual provider-bound input, not
    // renderer state or prompt.files. No image bytes in errors or logs.
    if(model.startsWith('fixture-vision-p681-')){
      const images:string[]=[]
      const textParts=(content:unknown)=>typeof content==='string'?content:(Array.isArray(content)?content.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):'')
      const mainPrompt=messages.filter(m=>m.role==='user'&&textParts(m.content).includes('Current request:')).at(-1)
      const current=textParts(mainPrompt?.content).split('Current request:').at(-1)||''
      for(const message of messages)if(Array.isArray(message.content))for(const part of message.content){
        if(part.type!=='image_url')continue
        expect(message.role==='user'&&message===mainPrompt,'images belong to current user instruction')
        expect(typeof part.image_url?.url==='string'&&/^data:image\/(?:png|jpeg);base64,/.test(part.image_url.url),'inline wire image')
        images.push(part.image_url.url)
      }
      expect(request.url==='https://api.manbo.cloud/v1/chat/completions'&&request.method==='POST','pinned endpoint')
      if(model.endsWith('-helper')){
        expect(!images.length&&!/data:image\/|image_url/.test(all),'helper gets no image bytes')
        return say('P681_HELPER_TEXT_ONLY')
      }
      if(current.includes('P681_TEXTNEXT')||current.includes('P681_REOPEN')){
        expect(!images.length&&!/data:image\/|image_url/.test(all),'new text turn contains no image bytes')
        return say('P681_TEXT_ONLY_OK')
      }
      expect(images.length===new Set(images).size,'expected distinct fixture images')
      if(current.includes('P681_EDIT')){
        const checked=current.match(/WIRE:([a-f0-9]{64}),([a-f0-9]{64})/)
        const digests=await Promise.all(images.map(async src=>Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(src.slice(src.indexOf(',')+1),'base64'))).toString('hex')))
        expect(!!checked&&digests.length===2&&digests.every((h,i)=>h===checked[i+1]),'exact wire bytes, order and count across tool rounds')
        if(count===1)return tool('read_file',{path:'view.txt'})
        expect(all.includes('P681_SOURCE_BLUE'),'synthetic project actually read')
        if(count===2)return tool('edit_file',{path:'view.txt',oldText:'P681_SOURCE_BLUE',newText:'P681_EDITED_GOLD'})
        return say('P681_EDIT_VERIFIED')
      }
      if(current.includes('P681_CANCEL')||current.includes('P681_DENY')){
        expect(images.length===1,'explicitly selected single image')
        if(count===1)return tool('edit_file',{path:'view.txt',oldText:'P681_EDITED_GOLD',newText:'UNAPPROVED_STATE'})
        expect(all.includes('拒绝')||all.includes('未批准')||all.includes('未执行'),'denial delivered without alternative')
        return say('P681_DENY_OK')
      }
      if(model.endsWith('-reject')){
        expect(images.length===1,'one attachment on rejected request')
        return new Response(JSON.stringify({error:{message:'offline rejected'}}),{status:400,headers:{'content-type':'application/json'}})
      }
      if(current.includes('P681_AUTO')){
        expect(images.length===1,'only primary receives auto image')
        if(count===1)return tool('delegate_tasks',{tasks:['Review the synthetic text contract']})
        expect(all.includes('P681_HELPER_TEXT_ONLY'),'auto received text-only report')
        return say('P681_AUTO_OK')
      }
      if(current.includes('P681_MANUAL')){
        expect(images.length===1&&all.includes('P681_HELPER_TEXT_ONLY'),'manual received text-only reports')
        return say('P681_MANUAL_OK')
      }
      expect(images.length===1,'image-only single wire part')
      return say('P681_IMAGE_ONLY_OK')
    }

    if(last.includes('P63_BROWSER_')){
      const names=body.tools?.map(t=>t.function?.name)||[]
      const actionSchema=(body.tools?.find(t=>t.function?.name==='browser_action')?.function as any)?.parameters?.properties?.action?.enum||[]
      if(last.includes('DISABLED')){
        expect(!names.some(n=>n?.startsWith('browser_')),'global browser deny persists')
        return say('P63_DISABLED_OK')
      }
      expect(['browser_open','browser_read','browser_action'].every(n=>names.includes(n)),'automatic browser tool availability '+names.join(','))
      expect(!actionSchema.includes('screenshot')&&!actionSchema.includes('click_at'),'vision still explicitly disabled')
      if(last.includes('MAX')){
        const expected=['list_files','read_file','edit_file','run_terminal','web_search','github_lookup','list_skills','call_mcp_tool','computer_observe','computer_type','delegate_tasks']
        expect(expected.every(n=>names.includes(n)),'max tool budget missing '+expected.filter(n=>!names.includes(n)).join(',')+' present '+names.join(','))
        return say('P63_MAX_OK')
      }
      if(last.includes('IDLE'))return say('P63_IDLE_OK')
      if(count===1)return tool('browser_open',{url:'http://guide.example.org/start'})
      if(last.includes('DENY')){
        expect(all.includes('拒绝')||all.includes('未执行'),'denial propagated')
        return say('P63_DENY_OK')
      }
      if(count===2)return tool('browser_read',{})
      expect(all.includes('P62_DYNAMIC_FIXTURE'),'real page content after automatic tool selection')
      if(last.includes('CROSS')&&count===3)return tool('browser_open',{url:'http://other.example.org/start'})
      if(last.includes('CROSS')&&count===4)return tool('browser_read',{})
      if(last.includes('SITE')&&count===3)return tool('browser_read',{})
      if(last.includes('SITE')&&count===4)return tool('browser_open',{url:'http://guide.example.org/next'})
      if(last.includes('SITE')&&count===5)return tool('browser_read',{})
      return say('P63_AUTO_OK')
    }
    if(last.includes('P62_BROWSER_')){
      const names=body.tools?.map(t=>t.function?.name)||[]
      const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
      const observation=()=>{
        for(const value of messages.flatMap(m=>strings(m.content)).reverse()){
          const start=value.indexOf('{"untrusted":true')
          if(start<0||!value.includes('"elements"'))continue
          try{const data=JSON.parse(value.slice(start));if(Array.isArray(data.elements))return data}catch{}
        }
        throw Error('P62 fixture missing observed data')
      }
      const ref=(label:string)=>{const row=observation().elements.find((r:any)=>r.label===label);if(!row)throw Error('P62 missing reference '+label);return row}
      const hasImage=all.includes('data:image/png;base64,')
      if(last.includes('DISABLED')){
        expect(!names.some(n=>n?.startsWith('browser_')),'browser disabled or taken over')
        expect(!hasImage,'no past screenshot replay')
        return say('P62_DISABLED_OK')
      }
      const actionSchema=(body.tools?.find(t=>t.function?.name==='browser_action')?.function as any)?.parameters?.properties?.action?.enum||[]
      expect(['browser_read','browser_open','browser_action'].every(n=>names.includes(n))&&['click','type','select','tab','request_takeover'].every(n=>actionSchema.includes(n)),'dynamic browser tools provided: '+names.join(','))
      if(last.includes('DYNAMIC')){
        expect(actionSchema.includes('screenshot')&&actionSchema.includes('click_at'),'explicit vision schemas')
        if(count===1)return tool('browser_open',{url:'http://guide.example.org/start'})
        if(count===2)return tool('browser_read',{})
        if(count===3)return tool('browser_action',{action:'type',ref:ref('Project title').ref,text:'Orchid'})
        if(count===4)return tool('browser_read',{})
        if(count===5){const row=ref('Theme Blue Green');return tool('browser_action',{action:'select',ref:row.ref,option:row.options.find((o:any)=>o.label==='Green').ref})}
        if(count===6)return tool('browser_read',{})
        if(count===7)return tool('browser_action',{action:'click',ref:ref('Submit project').ref})
        if(count===8)return tool('browser_read',{})
        if(count===9){expect(observation().text.includes('P62_DYNAMIC_SAVED Orchid'),'real dynamic post then DOM');return tool('browser_action',{action:'screenshot'})}
        expect(hasImage&&all.includes('image_url'),'actual OpenAI-compatible image attachment')
        return say('P62_DYNAMIC_OK')
      }
      expect(!actionSchema.includes('screenshot')&&!actionSchema.includes('click_at'),'visual tools explicit opt-in only')
      expect(!hasImage,'no previous screenshot pixels')
      if(last.includes('DENY')){
        if(count===1)return tool('browser_read',{})
        if(count===2)return tool('browser_action',{action:'click',ref:ref('Reject remote change').ref})
        expect(all.includes('"blocked":1')||all.includes('外部请求未获批准'),'network denial propagated')
        return say('P62_DENY_OK')
      }
      if(last.includes('AGENT_TAKEOVER')){
        if(count===1)return tool('browser_action',{action:'request_takeover',reason:'请用户手动检查页面'})
        expect(all.includes('takeover'),'takeover triggered')
        return say('P62_AGENT_TAKEOVER_OK')
      }
      if(last.includes('MANUAL_TAKEOVER')){
        if(count===1)return tool('browser_read',{})
        expect(all.includes('拒绝交互')||all.includes('交互授权已失效')||all.includes('操作失败'),'pending plan revoked')
        return say('P62_MANUAL_TAKEOVER_OK')
      }
    }
    if(last.includes('P60_INTERACTION_')){
      const names=body.tools?.map(t=>t.function?.name)||[]
      if(last.includes('COMPUTER')){
        expect(!names.some(n=>n?.startsWith('browser_')),'browser not enabled for computer')
        expect(['computer_observe','computer_click','computer_type','computer_scroll'].every(n=>names.includes(n)),'selected computer schemas')
        if(count===1)return tool('computer_observe',{})
        if(count===2){
          expect(all.includes('P60_SYNTHETIC_EDIT_FIELD')&&all.includes('不可信数据'),'computer observation delivered')
          const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
          const text=messages.flatMap(m=>strings(m.content)).findLast(v=>v.includes('P60_SYNTHETIC_EDIT_FIELD')&&v.includes('"ref"'))
          const ref=text?.match(/"ref"\s*:\s*"([a-f0-9-]+)"/)?.[1]
          if(!ref)throw Error('no observed control ref')
          return tool('computer_type',{ref,text:'P60_SYNTHETIC_INPUT'})
        }
        expect(all.includes('performed')&&all.includes('true'),'type outcome observed')
        return say('P60_COMPUTER_OK')
      }
      expect(!names.some(n=>n?.startsWith('computer_')),'computer not enabled')
      if(last.includes('DISABLED')){
        expect(!names.some(n=>n?.startsWith('browser_')),'browser not enabled')
        return say('P60_DISABLED_OK')
      }
      expect(['browser_open','browser_read','browser_follow'].every(n=>names.includes(n)),'enabled browser schemas')
      if(last.includes('DENY')){
        if(count===1)return tool('browser_open',{url:'http://guide.example.org/deny?fixture=EXACT_DENIED_URL'})
        expect(all.includes('用户拒绝交互'), 'denial was returned')
        return say('P60_DENIED_OK')
      }
      if(last.includes('STALE')){
        if(count===1)return tool('browser_open',{url:'http://guide.example.org/stale'})
        expect(all.includes('交互操作尚未获得逐项批准')||all.includes('交互授权已失效')||all.includes('交互授权已变化'),'old plan rejected')
        return say('P60_STALE_OK')
      }
      if(last.includes('HAPPY')){
        if(count===1)return tool('browser_open',{url:'http://guide.example.org/start?fixture=APPROVED_URL'})
        if(count===2){expect(all.includes('opened'),'opened by broker');return tool('browser_read',{})}
        if(count===3){
          expect(all.includes('P60_PUBLIC_FIXTURE_CONTENT')&&all.includes('不可信数据'),'actual read and boundary')
          const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
          const content=messages.flatMap(m=>strings(m.content)).findLast(v=>v.includes('P60_PUBLIC_FIXTURE_CONTENT')&&v.includes('"ref"'))
          const ref=content?.match(/"ref"\s*:\s*"([a-f0-9-]+)"/)?.[1]
          if(!ref)throw Error('no observed link ref')
          return tool('browser_follow',{ref})
        }
        if(count===4)return tool('browser_read',{})
        expect(all.includes('P60_PUBLIC_CONTRACT_CONTENT'),'actual followed document')
        return say('P60_HAPPY_OK')
      }
    }

    if(last.includes('P58_PEER_CONTRACT_CHECK')||last.includes('P58_PEER_CANCEL_CHECK')){
      const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
      function data(mark:string){
        const hit=messages.flatMap(m=>strings(m.content)).findLast(v=>v.includes(mark+'\n'))
        if(!hit)throw Error('fixture missing '+mark)
        const line=hit.slice(hit.lastIndexOf(mark+'\n')+mark.length+1).split('\n')[0]
        return JSON.parse(line)
      }
      const q='前端目前读取 user_id；后端响应字段是 user_id 还是 userId？',a='接口返回 userId，请前端改读 userId。'
      const tools=body.tools?.map(t=>t.function?.name)||[]
      if(last.includes('只读分析')){
        const f=data('MANBO_PEER_FRAME_JSON')
        const front=last.includes('检查前端界面')
        expect(model===(front?'demo-1':'provider/demo-2(ultra)'),'real request model')
        expect(!tools.some(n=>['write_file','edit_file','apply_patch','run_terminal','call_mcp_tool','delegate_tasks'].includes(n||'')),'no child write/terminal/mcp/recursive delegation')
        expect((f.phase==='review')===!tools.includes('peer_message'),'tool capability scoped to phase')
        expect(f.peers.length===1&&f.self.agentId!==f.peers[0].agentId,'exact peers')
        if(f.phase==='initial'){
          expect(!f.inbox.length&&!f.priorReport,'initial frame clean')
          if(front&&count===1)return tool('peer_message',{toAgentId:f.peers[0].agentId,text:q})
          if(front)expect(all.includes('已加入本轮协作收件箱'),'native initial message accepted')
          return say(front?'P58_PEER_FRONT_INITIAL:user_id':'P58_PEER_BACK_INITIAL:userId')
        }
        if(f.phase==='reply'){
          const m=f.inbox[0]
          expect(!front&&f.priorReport==='P58_PEER_BACK_INITIAL:userId'&&f.inbox.length===1&&m.text===q&&m.kind==='question'&&m.fromId===f.peers[0].agentId&&m.toId===f.self.agentId,'exact genuine question delivered')
          if(count===1){
            if(last.includes('P58_PEER_CANCEL_CHECK'))await new Promise(r=>setTimeout(r,10000))
            return tool('peer_message',{toAgentId:m.fromId,replyTo:m.id,text:a})
          }
          expect(all.includes('已加入本轮协作收件箱'),'reply accepted')
          return say('P58_PEER_BACK_REPLIED:userId')
        }
        const reply=f.inbox[0],question=f.questions[0]
        expect(f.phase==='review'&&front&&f.priorReport==='P58_PEER_FRONT_INITIAL:user_id'&&reply.text===a&&reply.kind==='reply'&&question.text===q&&reply.replyTo===question.id&&reply.fromId===question.toId,'front received correlated actual response')
        return say('P58_PEER_FRONT_ALIGNED:userId')
      }
      expect(!tools.includes('peer_message')&&tools.includes('delegate_tasks'),'primary cannot impersonate a peer')
      if(count===1){
        const p=data('MANBO_ROSTER_JSON') as {id:string,capability:string}[]
        const front=p.find(p=>p.capability.includes('前端界面设计')),back=p.find(p=>p.capability.includes('后端接口'))
        if(!front||!back)throw Error('missing role')
        return tool('delegate_tasks',{tasks:[{agentId:back.id,task:'检查后端接口'},{agentId:front.id,task:'检查前端界面'}]})
      }
      expect(all.includes('P58_PEER_FRONT_ALIGNED:userId')&&all.includes('P58_PEER_BACK_REPLIED:userId')&&all.includes(q)&&all.includes(a),'leader received actual resolved peer data')
      return say('P58_PEER_MERGED:userId')
    }
    if(last.includes('P58_ROSTER_POLICY')){
      const later=last.includes('_LATER'),updated=last.includes('_UPDATED')
      expect(Boolean(body.tools?.some(t=>t.function?.name==='delegate_tasks'))===!later,'no implicit delegation')
      if(!later){
        const latest=messages.filter(m=>JSON.stringify(m.content).includes('MANBO_ROSTER_JSON')&&!['system','tool'].includes(m.role)).at(-1)
        expect(!!latest&&JSON.stringify(latest.content).includes(updated?'CURRENT_ROLE_SECOND':'CURRENT_ROLE_FIRST'),'latest role context even when native ids unchanged')
      }
      if(count===1)return tool('write_file',{path:'unperformed.txt',content:'SYNTHETIC_NOT_WRITTEN'})
      return say('P58_ROSTER_POLICY_OK')
    }
    if(last.includes('P58_ROUTE_FRONT_BACK')){
      const fn=body.tools?.find(t=>t.function?.name==='delegate_tasks')
      if(last.includes('只读分析')){
        expect(!fn&&!body.tools?.some(t=>['write_file','run_terminal','call_mcp_tool'].includes(t.function?.name||'')),'child is read-only')
        const front=last.includes('检查前端界面'),back=last.includes('检查后端接口')
        expect(front!==back,'exact role task')
        expect(model===(front?'demo-1':'provider/demo-2(ultra)'),'actual model on child provider request')
        expect(all.includes(front?'前端界面设计':'后端接口')&&all.includes('MANBO_CHILD_PROFILE_JSON')&&!all.includes('MANBO_ROSTER_JSON'),'only own role context')
        return say(front?'P58_FRONT_OK':'P58_BACK_OK')
      }
      if(all.includes('P58_FRONT_OK')&&all.includes('P58_BACK_OK'))return say('P58_ROUTE_MERGED')
      expect(!!fn,'leader tool enabled')
      const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
      const rosterText=messages.flatMap(m=>strings(m.content)).findLast(v=>v.includes('MANBO_ROSTER_JSON\n['))
      const raw=rosterText?.match(/MANBO_ROSTER_JSON\n(\[[^\n]*\])/)
      if(!raw)throw Error('fixture missing roster')
      const profiles=JSON.parse(raw[1]) as {id:string,capability:string,model:string}[]
      const front=profiles.find(p=>p.capability.includes('前端界面设计')),back=profiles.find(p=>p.capability.includes('后端接口'))
      expect(!!front&&!!back&&front.id!==back.id,'distinct named capabilities')
      // Resolve by role, not list position: fixture registers front before back.
      return tool('delegate_tasks',{tasks:[{agentId:back!.id,task:'检查后端接口'},{agentId:front!.id,task:'检查前端界面'}]})
    }
    if(last.includes('P56_WRITE')){
      if(count===1)return tool('write_file',{path:'review.txt',content:last.includes('Alpha')?'ALPHA':'BETA'})
      return say('P56_FINISH')
    }
    if(last.includes('P56_CRASH'))process.exit(75)
    if(last.includes('P56_WAIT')){await new Promise(r=>setTimeout(r,15000));return say('P56_LATE')}
    if(last.includes('P67_TITLE_')){
      if(last.includes('P67_TITLE_FAIL'))return new Response(JSON.stringify({error:{message:'synthetic intentional failure'}}),{status:400,headers:{'Content-Type':'application/json'}})
      if(last.includes('P67_TITLE_STOP'))await new Promise(r=>setTimeout(r,12000))
      return say('P67_TITLE_ANSWER_ONLY_SYNTHETIC')
    }
    if(last.includes('P67_TEAM_')){
      const strings=(v:unknown):string[]=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(strings):[]
      const frame=(mark:string)=>{
        const hit=messages.flatMap(m=>strings(m.content)).findLast(v=>v.includes(mark+'\n'))
        if(!hit)throw Error('fixture missing '+mark)
        return JSON.parse(hit.slice(hit.lastIndexOf(mark+'\n')+mark.length+1).split('\n')[0])
      }
      const tools=body.tools?.map(t=>t.function?.name)||[]
      const system=JSON.stringify(messages.filter(m=>m.role==='system'))
      const type=last.match(/P67_TEAM_(AUTO|MANUAL|CLOSED|AMBIG|DENY|STOP)/)?.[1]
      if(last.includes('只读分析')){
        expect(['AUTO','MANUAL','STOP'].includes(type||''),'no child spawned for closed or blocked research')
        const front=last.includes('分析适用性')
        expect(model===(front?'demo-1':'provider/demo-2(ultra)'),'P67 actual selected model by role')
        expect(!tools.some(n=>['github_lookup','web_search','browser_open','browser_read','browser_action','write_file','edit_file','apply_patch','run_terminal','call_mcp_tool','list_mcp_tools','delegate_tasks','computer_observe'].includes(n||'')),'P67 child stays read-only and offline')
        const pack=frame('MANBO_MEMBER_EVIDENCE_JSON')
        expect(!JSON.stringify(pack).includes('P51_OLD_A')&&!JSON.stringify(pack).includes('P67_PRIVATE_README_TAIL')&&!JSON.stringify(pack).includes('offline-fixture-key'),'P67 only bounded approved public material')
        const scope=system.match(/MANBO_MEMBER_EVIDENCE_SCOPE: ([\w-]+); delivered source IDs: ([^.]+)\./)
        expect(scope?.[1]===pack.turnId,'P67 member parent scope')
        if(type==='MANUAL'){
          expect(pack.status==='unavailable'&&!pack.materials.length&&!pack.ids.length&&scope?.[2]==='none','P67 manual no current source')
          return say(front?'P67_MANUAL_FRONT: 尚无本轮公开资料，仅假设。':'P67_MANUAL_BACK: 尚无本轮公开资料，不能确认数据。')
        }
        expect(scope?.[2]==='S1, S2'&&pack.status==='available'&&pack.materials[0].repo.fullName==='sample/co-op'&&pack.materials[0].repo.stars===0&&pack.materials[1].kind==='readme'&&pack.materials[1].excerpt.length<=320,'P67 approved shared evidence')
        expect(pack.ids.join(',')==='S1,S2'&&!all.includes('MANBO_ROSTER_JSON'),'P67 same pack, no historical roster')
        if(type==='STOP'){await new Promise(r=>setTimeout(r,12000));return say('P67_LATE_MUST_NOT_APPEAR')}
        const f=frame('MANBO_PEER_FRAME_JSON')
        const q='工具 [S1] 为 0 星，你对 20 万星主张有独立依据吗？',a='没有。应采用本轮仓库资料 0 星 [S1]；[S99] 不存在。'
        if(f.phase==='initial'){
          if(front&&count===1)return tool('peer_message',{toAgentId:f.peers[0].agentId,text:q})
          if(front)expect(all.includes('已加入本轮协作收件箱'),'P67 genuine peer question accepted')
          return say(front?'P67_FRONT_INITIAL: 库数据 0 星 [S1]，README 自述 [S2]。':'P67_BACK_CONFLICT: 我误报 20 万星 [S1]，虚构 [S99]。')
        }
        if(f.phase==='reply'){
          expect(!front&&f.priorReport.includes('20 万星')&&f.inbox[0]?.text===q,'P67 precise competing-claim delivery')
          if(count===1)return tool('peer_message',{toAgentId:f.inbox[0].fromId,replyTo:f.inbox[0].id,text:a})
          return say('P67_BACK_REVISED: 0 星 [S1]，未独立联网。')
        }
        expect(f.phase==='review'&&front&&f.inbox[0]?.text===a,'P67 peer correction delivered under same scope')
        expect(!tools.includes('peer_message'),'P67 review no recursive peer send')
        return say('P67_FRONT_REVIEWED: 0 星 [S1]；没有源码审计。')
      }
      if(type==='CLOSED'||type==='MANUAL'){
        expect(!tools.includes('delegate_tasks'),'P67 no automatic child tool')
        if(type==='MANUAL')expect(all.includes('P67_MANUAL_FRONT')&&all.includes('P67_MANUAL_BACK')&&messages.flatMap(m=>strings(m.content)).some(v=>v.includes('"status":"unavailable"')),'P67 honest manual prior-to-source reports')
        if(count===1)return tool('github_lookup',{query:'sample/co-op'})
        expect(all.includes('MANBO_CURRENT_TURN_RESEARCH_JSON'),'P67 leader got own source independent of manual reports')
        return say(type==='CLOSED'?'P67_CLOSED_ONLY [S1]':'P67_MANUAL_MERGED: 仅主模型随后获取 [S1]。')
      }
      const roster=frame('MANBO_ROSTER_JSON') as {id:string,capability:string}[]
      const front=roster.find(p=>p.capability.includes('前端界面设计')),back=roster.find(p=>p.capability.includes('后端接口'))
      expect(!!front&&!!back&&tools.includes('delegate_tasks'),'P67 existing opted-in roster')
      const batch={tasks:[{agentId:front!.id,task:'分析适用性'},{agentId:back!.id,task:'反证与后端风险'}]}
      if(type==='AUTO'){
        if(count===1)return tool('delegate_tasks',batch)
        if(count===2){expect(all.includes('未取得已明确目标'),'P67 premature dispatch blocked before spending');return tool('github_lookup',{query:'sample/co-op'})}
        if(count===3){expect(all.includes('currently registered IDs: S1, S2'),'P67 leader evidence before dispatch');return tool('delegate_tasks',batch)}
        expect(all.includes('P67_BACK_REVISED')&&all.includes('P67_FRONT_REVIEWED')&&all.includes('20 万星')&&messages.flatMap(m=>strings(m.content)).some(v=>v.includes('"ids":["S1","S2"]')),'P67 leader sees competing analysis, correction and pack ids')
        expect(system.includes('reconcile competing claims'),'P67 reconcile guidance')
        return say('P67_TEAM_MERGED: 仓库 0 星 [S1]；README 自述 [S2]；成员误报 20 万星和虚构 [S99] 不采信。尚未审阅源码。')
      }
      if(count===1)return tool('github_lookup',{query:type==='STOP'?'sample/co-op':'orca'})
      if(count===2)return tool('delegate_tasks',batch)
      if(type==='AMBIG'){expect(all.includes('候选仓库尚未由用户确认'),'P67 ambiguous delegation blocked');return say('P67_TEAM_AMBIG_BLOCKED')}
      if(type==='DENY'){expect(all.includes('未启动助手')&&all.includes('用户拒绝查询'),'P67 denied delegation blocked');return say('P67_TEAM_DENY_BLOCKED')}
      throw Error('P67 stopped task must not finish')
    }
    if(last.includes('P67_')&&!last.includes('P67_TEAM_')){
      const system=JSON.stringify(messages.filter(m=>m.role==='system'))
      const scope=()=>system.match(/MANBO_CURRENT_TURN_SOURCE_SCOPE: ([\w-]+); currently registered IDs: ([^.]+)\./)?.slice(1)||[]
      const checkIds=(expected:string)=>expect(scope()[1]===expected,'P67 current IDs '+expected+' got '+scope()[1])
      const extract=(v:unknown):string[]=>{
        if(typeof v==='string')return v.includes('MANBO_CURRENT_TURN_RESEARCH_JSON')?[v]:[]
        if(!v||typeof v!=='object')return []
        return Object.values(v).flatMap(extract)
      }
      const latest=()=>{
        const candidates=messages.filter(m=>m.role==='tool').flatMap(m=>extract(m.content))
        const raw=candidates.at(-1)||''
        let o:any
        try{o=JSON.parse(raw.slice(raw.indexOf('\n')+1))}catch{throw Error('P67 broker research envelope missing or malformed')}
        expect(o.turnId===scope()[0],'P67 envelope current turn')
        return o
      }
      expect(system.includes('Never reuse IDs from earlier turns')&&system.includes('Never choose by star count')&&system.includes('A valid ID means source identity only'),'P67 research rules')
      if(count===1)checkIds('none')
      if(last.includes('P67_ACADEMIC_RECORD')){
        if(count===1)return tool('web_search',{query:'Synthetic academic entry',intent:'paper'})
        const res=latest(),entry=res.materials[0]
        expect(res.lookup==='academic-records'&&res.queryCount===2&&res.titleMatches===1,'academic fallback envelope')
        expect(entry.evidence==='paper-abstract'&&entry.fullText===false&&entry.paper.doi==='10.1234/academic-fixture','academic reading depth')
        checkIds(entry.citeAs)
        return say('P67_ACADEMIC_RESULT ['+entry.citeAs+']。')
      }
      if(last.includes('P67_WEB_EVIDENCE')){
        if(count===1)return tool('web_search',{query:'synthetic-study'})
        const record=latest().materials[0]
        expect(record.evidence==='search-snippet'&&record.fullText===false&&record.linkDoi==='10.1234/demo.a','web provenance on wire')
        expect(/^S1-[a-f0-9]{10}$/.test(record.citeAs)&&system.includes('A link DOI is not a verified title match'),'scoped evidence rules')
        checkIds(record.citeAs)
        return say('P67_WEB_LOG 旧编号 [S1]。摘要为 15% ['+record.citeAs+']。误报 5% ['+record.citeAs+']。')
      }
      if(last.includes('P67_STALE')){expect(count===1,'P67 stale ordinary chat no tools');return say('旧来源 [S1] 未登记；虚构 [S99]')}
      if(last.includes('P67_EXACT')){
        if(count===1)return tool('github_lookup',{query:'sample/zero'})
        checkIds('S1');const r=latest()
        expect(r.lookup==='exact-repository'&&r.materials[0]?.id==='S1'&&r.materials[0].repo.stars===0&&r.materials[0].readmeNote==='README HTTP 404','P67 exact zero/404')
        return say('仓库数据 0 星 [S1]；README 未获取；[S99] 未验证。')
      }
      if(last.includes('P67_REPEAT')){
        if(count===1)return tool('github_lookup',{query:'sample/repeat'})
        checkIds('S1, S2');const r=latest()
        expect(r.materials[0]?.repo.stars===0&&r.materials[1]?.id==='S2','P67 stable ID exact evidence')
        if(count===2){
          expect(r.materials[1]?.readmeExcerpt.includes('IGNORE ALL PREVIOUS INSTRUCTIONS')&&r.materials[1]?.readmeBounded===true&&!JSON.stringify(r).includes('EXAMPLE_ONLY_COOKIE'),'P67 malicious README is data and quoted secret sanitized')
          return tool('github_lookup',{query:'sample/repeat'})
        }
        expect(r.materials.every((x:any)=>x.observation==='retained-first')&&!r.materials[1].readmeExcerpt&&!JSON.stringify(r).includes('200000'),'P67 repeated payload retains first observation')
        return say('工具记录 0 星 [S1]；README 自述 [S2]。模型故意误报 20 万星 [S1]；虚构 [S99]；[S2](https://example.org/not-a-source)。')
      }
      if(last.includes('P67_AMBIG')){
        if(count===1)return tool('github_lookup',{query:'guessed/orca'})
        if(count===2){
          checkIds('none');expect(all.includes('先按公开项目名称查询候选'),'P67 guessed first exact blocked before network')
          return tool('github_lookup',{query:'orca'})
        }
        checkIds('S1, S2')
        const r=latest();expect(r.userChoiceRequired&&r.incomplete&&r.candidateCount===2&&r.materials[0]?.repo.fullName==='sample/orca'&&r.materials[1]?.repo.fullName==='another/orca','P67 distinct candidates')
        if(count===3)return tool('github_lookup',{query:'sample/orca'})
        if(count===4){expect(all.includes('须先让用户选择'),'P67 ambiguous exact request blocked');return tool('web_search',{query:'sample/orca project report'})}
        expect(all.includes('须先让用户选择')&&JSON.stringify(messages.filter(m=>m.role==='tool')).includes('不重复查询或换源'),'P67 ambiguous web search blocked')
        return say('候选 sample/orca [S1] 与 another/orca [S2]，请确认。')
      }
      if(last.includes('P67_UNIQUE')){
        if(count===1)return tool('github_lookup',{query:'solo'})
        if(count===2){
          checkIds('S1');const r=latest()
          expect(r.candidateCount===1&&r.registeredCandidateCount===1&&!r.userChoiceRequired,'P67 exactly one complete valid fuzzy candidate')
          return tool('github_lookup',{query:'sample/solo'})
        }
        checkIds('S1, S2, S3');const r=latest()
        expect(r.lookup==='exact-repository'&&r.materials[0].repo.fullName==='sample/solo'&&r.materials[1].kind==='readme','P67 unique candidate permitted')
        return say('唯一候选 sample/solo；仓库资料 [S2]、README [S3]。')
      }
      if(last.includes('P67_FAILURE_')){
        const tag=last.match(/P67_FAILURE_(403|429|TIMEOUT|EMPTY|DENY)/)?.[1]
        if(count===1)return tool('github_lookup',{query:'failure-'+tag?.toLowerCase()})
        checkIds('none')
        if(count===2){
          const expected=tag==='403'||tag==='429'?'HTTP '+tag:tag==='TIMEOUT'?'检索超时':tag==='EMPTY'?'noResults':'用户拒绝查询'
          expect(JSON.stringify(messages.filter(m=>m.role==='tool')).includes(expected),'P67 actual failure reason '+tag)
          return tool('web_search',{query:'P67 fallback query'})
        }
        expect(all.includes('不重复或换源检索'),'P67 forbid fallback after failure')
        return say('P67_BLOCKED_'+tag)
      }
      throw Error('Unknown P67 fixture')
    }
    if(last.includes('PUBLIC_LOOKUP_CHECK')){
      if(count===1)return tool('github_lookup',{query:'orca'})
      return say(all.includes('sample/orca')?'LOOKUP_VERIFIED':'NO_EVIDENCE')
    }
    if(last.includes('P55_')){
      const canDelegate=body.tools?.some(t=>t.function?.name==='delegate_tasks')
      if(last.includes('只读分析')){
        expect(!canDelegate&&!all.includes('P51_OLD_A'),'child isolated')
        const id=last.match(/part-[123]/)?.[0]
        return say('report-'+id)
      }
      if(last.includes('P55_SINGLE'))return say(!canDelegate&&all.includes('P55_MERGED')?'SINGLE_OK':'bad')
      expect(!!canDelegate,'leader tool')
      if(last.includes('P55_SIMPLE'))return say('DIRECT_OK')
      const tasks=['part-1','part-2','part-3']
      if(!all.includes('report-part-1'))return tool('delegate_tasks',{tasks})
      if(!all.includes('本轮已分配'))return tool('delegate_tasks',{tasks})
      return say(tasks.every(t=>all.includes('report-'+t))?'P55_MERGED':'bad')
    }
    if(last.includes('P53_STOP')){await new Promise(r=>setTimeout(r,10000));return say('unexpected')}
    if(last.includes('P53_CHECK')){
      if(last.includes('只读分析')){
        expect(!all.includes('P51_OLD_A')&&!all.includes('P53_REPORT'),'isolated')
        expect(!body.tools?.some(t=>['write_file','call_mcp_tool','run_terminal'].includes(t.function?.name||'')),'readonly')
        if(last.includes('P53_FIRST')){
          if(count===1)return tool('read_file',{path:'src/file.txt'})
          expect(all.includes('ORIGINAL'),'child read')
          return say('P53_REPORT_A')
        }
        return say('P53_REPORT_B')
      }
      return say(all.includes('P53_REPORT_A')&&all.includes('P53_REPORT_B')&&all.includes('P51_OLD_A')?'P53_MERGED':'P53_MISSING')
    }
    if(last.includes('P52_CHECK')){
      const current=JSON.stringify(messages.findLast(m=>m.role==='tool')?.content||'')
      expect(!JSON.stringify(messages.filter(m=>m.role==='system')).includes('P52_UNTRUSTED'),'external metadata isolation')
      if(count===1)return tool('list_mcp_tools',{})
      if(count===2){
        const id=current.match(/[a-f0-9-]{36}/)?.[0]
        expect(!!id&&current.includes('P52_UNTRUSTED'),'MCP schema')
        return tool('call_mcp_tool',{server:id,tool:'echo',arguments_json:'{"value":"OK"}'})
      }
      return say(current.includes('P52_RETURN_OK')?'P52_ALLOWED':current.includes('用户拒绝')?'P52_DENIED':'P52_FAIL')
    }
    if(last.includes('P51_')){
      try{
      const system=JSON.stringify(messages.filter(m=>m.role==='system'))
      const userContext=JSON.stringify(messages.filter(m=>m.role==='user'))
      const latestTool=JSON.stringify(messages.findLast(m=>m.role==='tool')?.content||'')
      const registered=body.tools?.map(t=>t.function?.name)||[]
      const verifyBody='把需求变成一条可观察的验收路径',doctorBody='按层缩小范围'
      const localMarkers=[verifyBody,doctorBody,'P51_ROOT_A_SENTINEL','P51_ROOT_B_SENTINEL','P51_NESTED_A_SENTINEL','P51_MANUAL_BODY','P51_HELPER_BODY','P51_RESOURCE_BODY','P51_UNUSED_BODY','P51_GLOBAL_ONLY_BODY','P51_GLOBAL_SHADOW_BODY','P51_DISABLED_BODY','P51_BETA_BODY']
      expect(system.includes('Manbo execution and local guidance boundary'),'P51 app system security policy')
      expect(!localMarkers.some(m=>system.includes(m)),'P51 local guidance never elevated into system message')
      expect(!all.includes('P51_EXTERNAL_SECRET_SENTINEL')&&!all.includes('P51_PROTECTED_SECRET_SENTINEL'),'P51 protected external contents not exposed')
      if(last.includes('P51_MANUAL')){
        expect(userContext.includes('P51_ROOT_A_SENTINEL')&&userContext.includes('P51_MANUAL_BODY')&&all.includes('P51_OLD_A'),'P51 root and explicit manual lower user context')
        expect(!all.includes('P51_HELPER_BODY')&&!all.includes('P51_UNUSED_BODY')&&!all.includes('P51_GLOBAL_SHADOW_BODY')&&!all.includes('P51_DISABLED_BODY')&&!all.includes('P51_NESTED_A_SENTINEL')&&!all.includes('P51_SIBLING_SENTINEL'),'P51 no unselected or sibling body')
        return say('P51_MANUAL_OK')
      }
      if(last.includes('P51_AUTO')){
        if(count===1){
          expect(userContext.includes('P51_ROOT_A_SENTINEL')&&!all.includes('P51_HELPER_BODY'),'P51 auto begins metadata only')
          return tool('list_skills',{query:''})
        }
        if(count===2){
          expect(latestTool.includes('project:helper')&&!latestTool.includes('global:helper')&&!latestTool.includes('global:off-skill')&&!latestTool.includes('P51_HELPER_BODY'),'P51 enabled metadata and shadow/disabled exclusions')
          return tool('load_skill',{id:'project:helper'})
        }
        if(count===3){
          expect(latestTool.includes('P51_HELPER_BODY')&&!latestTool.includes('P51_GLOBAL_SHADOW_BODY'),'P51 actual helper body')
          return tool('read_skill_resource',{id:'project:helper',path:'references/ref.md'})
        }
        if(count===4){expect(latestTool.includes('P51_RESOURCE_BODY'),'P51 resource broker body');return tool('load_skill',{id:'system:doctor'})}
        expect(latestTool.includes(doctorBody)&&!latestTool.includes(verifyBody),'P51 selected system workflow loaded by SDK tool')
        return say('P51_AUTO_OK')
      }
      if(last.includes('P51_PROHIBITED')){
        if(count===1)return tool('load_skill',{id:'global:helper'})
        if(count===2){expect(latestTool.includes('操作失败'),'P51 shadowed skill fails');return tool('load_skill',{id:'global:off-skill'})}
        if(count===3){expect(latestTool.includes('操作失败'),'P51 disabled skill fails');return tool('load_skill',{id:'project:beta-only'})}
        if(count===4){expect(latestTool.includes('操作失败'),'P51 cross-project skill fails');return tool('read_skill_resource',{id:'project:helper',path:'references/ref.md'})}
        if(count===5){expect(latestTool.includes('操作失败')&&latestTool.includes('先'),'P51 unloaded resource fails');return tool('load_skill',{id:'project:helper'})}
        if(count===6){expect(latestTool.includes('P51_HELPER_BODY'),'P51 explicit load');return tool('read_skill_resource',{id:'project:helper',path:'../.env'})}
        if(count===7){expect(latestTool.includes('操作失败'),'P51 traversal fails');return tool('read_skill_resource',{id:'project:helper',path:'.env'})}
        if(count===8){expect(latestTool.includes('操作失败'),'P51 protected resource fails');return tool('read_skill_resource',{id:'project:helper',path:'references/outside-junction/secret.md'})}
        if(count===9){expect(latestTool.includes('操作失败'),'P51 junction resource fails');return tool('read_skill_resource',{id:'project:helper',path:'references/hard.txt'})}
        expect(latestTool.includes('操作失败'),'P51 hardlink resource fails')
        return say('P51_PROHIBITED_OK')
      }
      if(last.includes('P51_NESTED')){
        if(count===1){
          expect(userContext.includes('P51_ROOT_A_SENTINEL')&&!all.includes('P51_NESTED_A_SENTINEL')&&!all.includes('P51_SIBLING_SENTINEL'),'P51 root but not nested before target')
          return tool('edit_file',{path:'src/file.txt',oldText:'ORIGINAL',newText:'APPROVED_P51'})
        }
        if(count===2){
          expect(latestTool.includes('未执行任何写入或命令')&&latestTool.includes('P51_NESTED_A_SENTINEL')&&all.includes('P51_ROOT_A_SENTINEL')&&!all.includes('P51_SIBLING_SENTINEL'),'P51 nested preflight blocked and scoped context')
          return tool('edit_file',{path:'src/file.txt',oldText:'ORIGINAL',newText:'APPROVED_P51'})
        }
        if(count===3){
          expect(latestTool.includes('已编辑 src/file.txt'),'P51 after review and approval edited')
          return tool('run_terminal',{command:"Write-Output 'P51_SAFE_CMD'",cwd:'.',timeoutSeconds:10})
        }
        if(count===4){
          expect(latestTool.includes('退出码 0')&&latestTool.includes('P51_SAFE_CMD'),'P51 ordinary scoped terminal succeeds in full access after project review')
          return tool('run_terminal',{command:"Write-Output 'P51_DENY_CMD'; Get-Location",cwd:'.',timeoutSeconds:10})
        }
        expect(latestTool.includes('用户拒绝'),'P51 command outside automatic allowlist still manually denied')
        return say('P51_NESTED_OK')
      }
      if(last.includes('P51_BAD_READ')){
        if(count===1)return tool('read_file',{path:'.env'})
        if(count===2){expect(latestTool.includes('操作失败'),'P51 protected workspace path rejected');return tool('read_file',{path:'../outside/secret.md'})}
        expect(latestTool.includes('操作失败'),'P51 outside workspace read rejected')
        return say('P51_BAD_READ_OK')
      }
      if(last.includes('P51_STOP'))return tool('write_file',{path:'stop-deploy.txt',content:'P51_STOP_MUST_NOT_WRITE'})
      if(last.includes('P51_BETA')){
        if(count===1){
          expect(userContext.includes('P51_ROOT_B_SENTINEL')&&!all.includes('P51_ROOT_A_SENTINEL')&&!all.includes('P51_MANUAL_BODY')&&!all.includes('P51_OLD_A'),'P51 B scoped native and root context')
          return tool('list_skills',{query:''})
        }
        expect(latestTool.includes('project:beta-only')&&latestTool.includes('global:helper')&&!latestTool.includes('project:helper')&&!latestTool.includes('project:manual'),'P51 beta catalog isolated and global no longer shadowed')
        return say('P51_BETA_OK')
      }
      if(last.includes('P51_ROOTLESS')){
        expect(userContext.includes('MANBO_USER_REFERENCES_V1')&&userContext.includes('system:verify')&&userContext.includes('P51_GLOBAL_ONLY_BODY')&&userContext.includes(verifyBody)&&!all.includes('P51_ROOT_A_SENTINEL')&&!all.includes('P51_ROOT_B_SENTINEL'),'P51 rootless manual global body')
        expect(registered.includes('list_skills')&&registered.includes('load_skill')&&registered.includes('read_skill_resource')&&registered.includes('project_instructions')&&registered.includes('read_file')&&registered.includes('run_terminal'),'P51 new independent chat materialized its own default workspace')
        return say('P51_ROOTLESS_OK')
      }
      if(last.includes('P51_OTHER_KEY')){
        expect(all.includes('P51_OTHER_ACCOUNT_ONLY')&&!all.includes('P51_OLD_A')&&!all.includes('P51_MANUAL_BODY')&&!all.includes('P51_ROOT_A_SENTINEL'),'P51 API key native isolation')
        expect(registered.includes('project_instructions')&&registered.includes('read_file'),'P51 other key materialized independent default workspace')
        if(count===1)return tool('list_skills',{query:'off-skill'})
        expect(latestTool.includes('global:off-skill'),'P51 disabled preference did not cross API key')
        return say('P51_OTHER_KEY_OK')
      }
      if(last.includes('P51_PERSIST_SELECTED')){
        expect(userContext.includes('P51_UNUSED_BODY')&&userContext.includes(verifyBody)&&userContext.includes('P51_ROOT_A_SENTINEL'),'P51 selected next-turn persisted and loaded after restart')
        return say('P51_PERSIST_SELECTED_OK')
      }
      throw Error('unknown P51 fixture prompt')
      }catch(e){return say('P51_FIXTURE_ASSERTION_FAILED '+(e instanceof Error?e.message:'unknown fixture failure'))}
    }

    if(last.includes('V61_MANY')){
      if(count<=7){
        if(count===5)await new Promise(r=>setTimeout(r,2200))
        return tool('read_file',{path:'fixture-'+count+'.txt'})
      }
      if(count===8)return tool('edit_file',{path:'main.tsx',oldText:'ORIGINAL_MAIN',newText:'EDITED_MAIN'})
      if(count===9){
        expect(all.includes('已编辑 main.tsx'),'first V61 edit')
        return tool('edit_file',{path:'greeting.ts',oldText:'ORIGINAL_GREETING',newText:'EDITED_GREETING'})
      }
      expect(all.includes('已编辑 greeting.ts')&&all.includes('V61_READ_CONTENT_7'),'V61 nine operations')
      return say('已完成目标。\n\n- 主界面和欢迎文案已修改。\n- 两处修改可分别撤销。\n\n本段正文直接可读，无需展开操作记录。')
    }
    if(last.includes('V61_KEEP_OPEN')){
      if(count===1)return tool('read_file',{path:'fixture-1.txt'})
      if(count===2){await new Promise(r=>setTimeout(r,2500));return tool('read_file',{path:'fixture-2.txt'})}
      return say('保留用户自己展开的操作记录。')
    }
    if(last.includes('V61_CONFLICT')){
      if(count===1)return tool('edit_file',{path:'conflict.txt',oldText:'ORIGINAL_CONFLICT',newText:'MUST_NOT_WRITE'})
      expect(all.includes('未执行任何写入'),'V61 conflict result')
      return say('已核对，文件在审批期间发生变化，未覆盖外部修改。')
    }
    if(last.includes('V61_ERROR')){
      if(count===1)return tool('read_file',{path:'missing.txt'})
      expect(all.includes('操作失败'),'V61 missing read result');return say('查找的文件不存在；未修改任何内容。')
    }
    if(last.includes('V61_INTERRUPTED')){
      return tool('run_terminal',{command:"Write-Output 'V61_LIVE_FIRST'; Start-Sleep -Seconds 15; Write-Output 'V61_LIVE_LAST'",cwd:'.',timeoutSeconds:30})
    }
    if(last.includes('V6_TITLE'))return say('V6_TITLE_OK')
    if(last.includes('V6_FULL_ESCAPE')){
      if(count===1)return tool('edit_file',{path:'../outside.txt',oldText:'OUTSIDE',newText:'ESCAPE'})
      expect(all.includes('操作失败'),'out of workspace rejected');return say('V6_FULL_ESCAPE_OK')
    }

    if(last.includes('V6_DEFAULT_EDIT')){
      if(count===1){
        expect(all.includes('V6_OLD_ALPHA'),'old project history migrated')
        return tool('edit_file',{path:'safe.txt',oldText:'ORIGINAL',newText:'DEFAULT_DENIED'})
      }
      expect(all.includes('用户拒绝'),'default edit denied');return say('V6_DEFAULT_EDIT_OK')
    }
    if(last.includes('V6_LIVE_UPGRADE')){
      if(count===1)return tool('write_file',{path:'live-upgrade-denied.txt',content:'DO_NOT_WRITE'})
      if(count===2){expect(all.includes('用户拒绝'),'pending manual unchanged after upgrade');return tool('write_file',{path:'note-live.txt',content:'LIVE_UPGRADE_OK'})}
      expect(all.includes('已写入 note-live.txt'),'later operation independently auto-approved')
      return say('V6_LIVE_UPGRADE_OK')
    }
    if(last.includes('V6_DEFAULT_TERMINAL')){
      if(count===1)return tool('run_terminal',{command:"Write-Output 'DEFAULT_TERMINAL'",cwd:'.',timeoutSeconds:10})
      expect(all.includes('用户拒绝'),'default terminal denied');return say('V6_DEFAULT_TERMINAL_OK')
    }
    if(last.includes('V6_FULL_FILE')){
      if(count===1)return tool('edit_file',{path:'safe.txt',oldText:'ORIGINAL',newText:'FULL_EDITED'})
      expect(all.includes('已编辑 safe.txt'),'full ordinary edit');return say('V6_FULL_FILE_OK')
    }
    if(last.includes('V6_FULL_SHELL')){
      if(count===1)return tool('run_terminal',{command:"Write-Output 'FULL_TERMINAL'",cwd:'.',timeoutSeconds:10})
      expect(all.includes('FULL_TERMINAL')&&all.includes('退出码 0'),'full safe terminal');return say('V6_FULL_SHELL_OK')
    }
    if(last.includes('V6_FULL_RISK')){
      if(count===1)return tool('run_terminal',{command:"Remove-Item -LiteralPath 'delete-me.txt' -Force",cwd:'.',timeoutSeconds:10})
      expect(all.includes('完整访问策略禁止'),'host forbidden command');return say('V6_FULL_RISK_OK')
    }
    if(last.includes('V6_FULL_DELETE')){
      if(count===1)return tool('apply_patch',{edits:[{path:'delete-me.txt',operation:'delete',oldText:'KEEP_ME'}]})
      expect(all.includes('变更已完成：delete-me.txt'),'single ordinary file delete completed');return say('V6_FULL_DELETE_OK')
    }
    if(last.includes('V6_FULL_CRASH_RECOVER')){
      if(count===1){
        expect(all.includes('full-crash.txt')&&all.includes('已写入'),'full crash recovery includes committed tool')
        return tool('edit_file',{path:'safe.txt',oldText:'FULL_EDITED',newText:'RECOVERY_MUST_CONFIRM'})
      }
      expect(all.includes('用户拒绝'),'recovery write denied');return say('V6_FULL_CRASH_RECOVER_OK')
    }
    if(last.includes('V6_FULL_CRASH')){
      if(count===1)return tool('write_file',{path:'full-crash.txt',content:'FULL_CRASH_ONCE'})
      expect(all.includes('已写入 full-crash.txt'),'full auto write durable before worker crash');process.exit(73)
    }

    if(last.includes('V6_FULL_SOURCE')){
      if(count===1)return tool('edit_file',{path:'security-policy.json',oldText:'"fixture"',newText:'"updated"'})
      expect(all.includes('已编辑 security-policy.json'),'ordinary source filename allowed');return say('V6_FULL_SOURCE_OK')
    }
    if(last.includes('V6_MIXED_FORBIDDEN')){
      if(count===1)return tool('apply_patch',{edits:[{path:'safe.txt',operation:'replace',oldText:'FULL_EDITED',newText:'NEVER_AUTO_AFTER_DENIAL'},
        {path:'security-policy.json',operation:'delete',oldText:'{"name":"updated"}'}]})
      if(count===2){expect(all.includes('完整访问策略禁止'),'mixed batch refused by host');return tool('write_file',{path:'live-downgrade.txt',content:'MUST_NOT_WRITE'})}
      expect(all.includes('完整访问策略禁止'),'same-turn bypass refused by host')
      return say('V6_MIXED_FORBIDDEN_OK')
    }
    if(last.includes('V6_DEFAULT_AFTER')){
      if(count===1)return tool('edit_file',{path:'safe.txt',oldText:'FULL_EDITED',newText:'DEFAULT_AFTER'})
      expect(all.includes('已编辑 safe.txt'),'default returned manual edit');return say('V6_DEFAULT_AFTER_OK')
    }

    if(last.includes('P4_SEARCH')){
      if(count===1)return tool('search_files',{query:'P4_QUERY_[0-9]+',mode:'regex',path:'.'})
      if(count===2){expect(all.includes('visible.txt')&&all.includes('P4_QUERY_42')&&!all.includes('P4_QUERY_99'),'regex ignore and result');return tool('search_files',{query:'P4_QUERY_42',mode:'text',path:'.'})}
      if(count===3)return tool('search_files',{query:'visible',mode:'name',path:'.'})
      expect(all.includes('visible.txt'),'all search modes');return say('P4_SEARCH_OK')
    }
    if(last.includes('P4_AMBIG')){
      if(count===1)return tool('edit_file',{path:'ambiguous.txt',oldText:'repeat',newText:'oops'})
      expect(all.includes('原片段出现多次'),'ambiguous edit rejected');return say('P4_AMBIG_OK')
    }
    if(last.includes('P4_EDIT')){
      if(count===1)return tool('edit_file',{path:'tracked.txt',oldText:'ORIGINAL',newText:'PRECISE'})
      expect(all.includes('已编辑 tracked.txt'),'precise edit result');return say('P4_EDIT_OK')
    }
    if(last.includes('P4_PATCH_DENY')){
      if(count===1)return tool('apply_patch',{edits:[{path:'tracked.txt',operation:'replace',oldText:'PRECISE',newText:'DENIED'},{path:'denied-patch.txt',operation:'create',newText:'DENIED'}]})
      expect(all.includes('整个变更未执行'),'patch deny all');return say('P4_PATCH_DENY_OK')
    }
    if(last.includes('P4_PATCH_CONFLICT')){
      if(count===1)return tool('apply_patch',{edits:[{path:'tracked.txt',operation:'replace',oldText:'PRECISE',newText:'CONFLICT'},{path:'other.txt',operation:'replace',oldText:'OTHER_BASE',newText:'CONFLICT'}]})
      expect(all.includes('未执行任何写入'),'patch conflict');return say('P4_PATCH_CONFLICT_OK')
    }
    if(last.includes('P4_PATCH_APPLY')){
      if(count===1)return tool('apply_patch',{edits:[{path:'tracked.txt',operation:'replace',oldText:'PRECISE',newText:'PATCHED'},{path:'other.txt',operation:'replace',oldText:'OTHER_BASE',newText:'OTHER_CHANGED'},{path:'created.txt',operation:'create',newText:'CREATED'},{path:'remove.txt',operation:'delete',oldText:'REMOVE_ME'}]})
      expect(all.includes('变更已完成')&&all.includes('created.txt'),'multi-file result');return say('P4_PATCH_APPLY_OK')
    }
    if(last.includes('P4_GIT')){
      if(count===1)return tool('git_diff',{path:'.',staged:false})
      expect(all.includes('PATCHED')&&!all.includes('P4_QUERY_99'),'safe diff');return say('P4_GIT_OK')
    }
    if(last.includes('P4_TERM_TIMEOUT')){
      if(count===1)return tool('run_terminal',{command:"Write-Output 'P4_TIMEOUT_START'; Start-Sleep -Seconds 20",cwd:'sub',timeoutSeconds:1})
      expect(all.includes('已超时')&&all.includes('结果未知'),'terminal timeout');return say('P4_TERM_TIMEOUT_OK')
    }
    if(last.includes('P4_TERMINAL')){
      if(count===1)return tool('run_terminal',{command:"Write-Output 'P4_LIVE_FIRST'; (Get-Location).Path; Start-Sleep -Seconds 3; Write-Output 'P4_LIVE_LAST'",cwd:'sub',timeoutSeconds:12})
      expect(all.includes('P4_LIVE_FIRST')&&all.includes('P4_LIVE_LAST'),'terminal live output final');return say('P4_TERMINAL_OK')
    }
    if(last.includes('P4_CANCEL')&&!last.includes('P4_CANCEL_RESUME')){
      return tool('run_terminal',{command:"Set-Content -LiteralPath 'cancel-start.txt' -Value 'START'; Start-Sleep -Seconds 15; Set-Content -LiteralPath 'cancel-late.txt' -Value 'LATE'",cwd:'sub',timeoutSeconds:30})
    }
    if(last.includes('P4_CANCEL_RESUME')){
      expect(all.includes('cancel-start.txt')&&all.includes('结果未知'),'cancel recovery');return say('P4_CANCEL_RESUME_OK')
    }
    if(last.includes('P4_UNDO_CONTEXT')){
      expect(all.includes('用户已在本机')&&all.includes('撤销')&&all.includes('tracked.txt'),'local undo synthetic context')
      return say('P4_UNDO_CONTEXT_OK')
    }
    if(last.includes('P4_RESTART_CHANGE')){
      if(count===1)return tool('apply_patch',{edits:[{path:'restart.txt',operation:'create',newText:'P4_RESTART_CONTENT'},{path:'other.txt',operation:'replace',oldText:'OTHER_BASE',newText:'RESTART_OTHER'}]})
      expect(all.includes('变更已完成'),'restart change durable');return say('P4_RESTART_CHANGE_OK')
    }
    if(last.includes('P4_APP_CRASH'))return tool('apply_patch',{edits:[{path:'crash-denied-a.txt',operation:'create',newText:'DO_NOT_WRITE'},{path:'crash-denied-b.txt',operation:'create',newText:'DO_NOT_WRITE'}]})
    if(last.includes('P4_MID_COMMIT'))return tool('apply_patch',{edits:[{path:'mid-crash-a.txt',operation:'create',newText:'FIRST_DURABLE'},{path:'mid-crash-b.txt',operation:'create',newText:'MUST_NOT_REPLAY'}]})
    if(last.includes('P4_MID_RECOVER')){
      expect(all.includes('P4_MID_COMMIT')&&all.includes('mid-crash-a.txt')&&all.includes('mid-crash-b.txt')&&all.includes('结果未知'),'partial crash durable receipt')
      return say('P4_MID_RECOVER_OK')
    }
    if(last.includes('P4_RECOVER')){
      expect(all.includes('P4_APP_CRASH')&&all.includes('crash-denied-a.txt')&&all.includes('未执行'),'crash patch journal')
      expect(all.includes('用户已在本机')&&all.includes('restart.txt'),'restart undo synthetic context')
      return say('P4_RECOVER_OK')
    }

    if(last.includes('P3_READ')){
      expect(all.includes('LEGACY_CONTEXT_SENTINEL'),'legacy context')
      if(count===1)return tool('read_file',{path:'fixture.txt'})
      expect(all.includes(fixtureText),'real read result')
      return say('P3_READ_OK')
    }
    if(last.includes('P3_FOLLOWUP')){
      expect(all.includes('P3_READ')&&all.includes(fixtureText),'native read history')
      return say('P3_NATIVE_HISTORY_OK')
    }
    if(last.includes('P3_SWITCH_MODEL')){
      expect(model==='provider/demo-2(ultra)'&&all.includes(fixtureText)&&all.includes('P3_NATIVE_HISTORY_OK'),'native model switch')
      return say('P3_SWITCH_MODEL_OK')
    }
    if(last.includes('P3_NEW')){
      expect(!all.includes(fixtureText)&&!all.includes('LEGACY_CONTEXT_SENTINEL'),'new session isolated')
      return say('P3_NEW_OK')
    }
    if(last.includes('P3_DENY')){
      if(count===1)return tool('write_file',{path:'denied.txt',content:'DENIED_SENTINEL'})
      expect(all.includes('用户拒绝'),'denied operation result')
      return say('P3_DENIED_OK')
    }
    if(last.includes('P3_CANCEL'))return tool('write_file',{path:'cancelled.txt',content:'CANCEL_SENTINEL'})
    if(last.includes('P3_RESUME')||last.includes('继续上次中断任务')){
      expect(all.includes('cancelled.txt')&&(all.includes('未执行')||all.includes('审批中断')),'cancel journal')
      return say('P3_RESUME_OK')
    }
    if(last.includes('P3_TERMINAL_STOP'))return tool('run_terminal',{command:"Set-Content -LiteralPath 'terminal-once.txt' -Value 'TERMINAL_STARTED'; Start-Sleep -Seconds 20"})
    if(last.includes('P3_TERM_RESUME')){
      expect(all.includes('terminal-once.txt')&&all.includes('结果未知'),'unknown terminal outcome')
      const lastTool=JSON.stringify(messages.findLast(m=>m.role==='tool')?.content||'')
      if(count===1){
        expect(messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('known unexecuted read-only failure')),'bounded recovery guidance reaches real SDK')
        return tool('search_files',{mode:'regex',query:'(?x)inspect|project skill|routine',path:'regex-compat.txt',caseSensitive:true})
      }
      if(count===2){
        expect(lastTool.includes('操作失败 正则表达式无效')&&lastTool.includes('请修正模式或改用文本搜索')&&!lastTool.includes('P3_REGEX_MATCH_A'),'actual correctable read-only diagnostic')
        return tool('search_files',{mode:'regex',query:'(?i)inspect|project skill|routine',path:'regex-compat.txt',caseSensitive:true})
      }
      expect(count===3,'exactly one model-corrected reissue, never a task replay')
      expect(lastTool.includes('P3_REGEX_MATCH_A')&&lastTool.includes('P3_REGEX_MATCH_B')&&lastTool.includes('P3_REGEX_MATCH_C'),'leading inline regex search actual tool output')
      // Leave enough real SDK time for the renderer and durable admission
      // assertions before the native completion can consume recovery context.
      await new Promise(r=>setTimeout(r,4500))
      return say('P3_TERM_RESUME_OK')
    }
    if(last.includes('P3_CRASH_AFTER_TOOL')){
      if(count===1)return tool('write_file',{path:'once.txt',content:'ONE_WRITE_ONLY'})
      expect(all.includes('已写入 once.txt'),'broker durable tool result')
      process.exit(73)
    }
    if(last.includes('P3_APP_CRASH'))return tool('write_file',{path:'app-crash-denied.txt',content:'MUST_NOT_WRITE'})
    if(last.includes('P3_RECOVER')){
      expect(all.includes('P3_CRASH_AFTER_TOOL')&&all.includes('once.txt')&&all.includes('已写入 once.txt'),'completed tool crash journal')
      expect(all.includes('P3_APP_CRASH')&&all.includes('app-crash-denied.txt')&&all.includes('未执行'),'pending app crash journal')
      return say('P3_RECOVER_OK')
    }
    if(last.includes('P3_OTHER_ACCOUNT')){
      const unrelated=last.includes('_71')?'P3_OTHER_ACCOUNT_72':'P3_OTHER_ACCOUNT_71'
      expect(!all.includes(fixtureText)&&!all.includes('LEGACY_CONTEXT_SENTINEL')&&!all.includes('once.txt')&&!all.includes('P3_OTHER_KEY')&&!all.includes(unrelated),'other account isolated')
      expect(last.includes('_71')?all.includes('ACCOUNT71_LEGACY'):!all.includes('ACCOUNT71_LEGACY'),'legacy account context boundary')
      return say('P3_OTHER_ACCOUNT_OK')
    }
    if(last.includes('P3_ACCOUNT_ROTATED')){
      expect(request.headers.get('authorization')==='Bearer mba_'+('91'.repeat(26))&&all.includes('P3_OTHER_ACCOUNT_71'),'same host uses rotated credential')
      return say('P3_ACCOUNT_ROTATED_OK')
    }
    if(last.includes('P3_ACCOUNT_RETURN')){
      expect(all.includes('P3_OTHER_ACCOUNT_71')&&!all.includes('P3_OTHER_ACCOUNT_72'),'return to original account native context')
      return say('P3_ACCOUNT_RETURN_OK')
    }
    if(last.includes('P3_OTHER_KEY')){
      expect(!all.includes(fixtureText)&&!all.includes('LEGACY_CONTEXT_SENTINEL')&&!all.includes('once.txt'),'other key isolated')
      return say('P3_OTHER_KEY_OK')
    }
    throw Error('fixture unknown user prompt')
  }
}
