// Offline experiment for the pinned OpenCode session API. Never sends a model request.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {OpenCode} from '@opencode/sdk'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const directory=mkdtempSync(join(tmpdir(),'forge-guidance-'))
const model='offline-guidance'
const config={model:'manbo/'+model,agents:{build:{steps:5}},providers:{manbo:{
  name:'Offline',package:'@ai-sdk/openai-compatible',settings:{baseURL:'https://offline.invalid/v1',apiKey:'fixture'},
  models:{[model]:{name:model,limit:{context:64000,output:2048},capabilities:{tools:true}}}
}}}
const deadline=setTimeout(()=>{console.error('guidance experiment timed out');process.exit(1)},75000)
async function probe(phase:'stream'|'tool'|'approval'|'cancel'){
  const gate=Promise.withResolvers<void>(),entered=Promise.withResolvers<void>()
  const calls:{guide:number,toolResult:boolean}[]=[]
  let executions=0,attempts=0
  await using host=await OpenCode.create({
    database:{path:':memory:'},config:{project:false,claude:false,directory,content:JSON.stringify(config)},
    models:{fetch:false},instructions:{claude:false},fs:{filewatcher:false,fff:false},
    fetch:(async(input,init)=>{
      const req=new Request(input,init)
      assert.equal(new URL(req.url).hostname,'offline.invalid')
      const body=await req.json() as {messages:{role:string,content:unknown}[]}
      const msgs=body.messages
      assert.ok(msgs.some(m=>JSON.stringify(m.content).includes('FIRST_TASK')))
      const n=calls.length
      calls.push({guide:msgs.filter(m=>m.role==='user'&&JSON.stringify(m.content).includes('SECOND_GUIDANCE')).length,toolResult:msgs.some(m=>m.role==='tool')})
      assert.ok(n<4)
      const line=(delta:object,finish_reason:string|null=null)=>'data: '+JSON.stringify({id:'chatcmpl-'+n,object:'chat.completion.chunk',created:1700000000,model,choices:[{index:0,delta,finish_reason}]})+'\n\n'
      const encoder=new TextEncoder(),tool=n===0&&phase!=='stream'
      const stream=new ReadableStream<Uint8Array>({async start(c){
        c.enqueue(encoder.encode(line({role:'assistant',content:'Working'})))
        if(!n&&phase==='stream'){entered.resolve();await gate.promise}
        if(tool)c.enqueue(encoder.encode(line({tool_calls:[{index:0,id:'call_probe',type:'function',function:{name:'probe_step',arguments:'{}'}}]})))
        c.enqueue(encoder.encode(line({},tool?'tool_calls':'stop')+'data: [DONE]\n\n'));c.close()
      }})
      return new Response(stream,{headers:{'content-type':'text/event-stream'}})
    }) as typeof fetch,
    plugins:[{id:'local-probe',async setup(ctx){
      await ctx.tool.transform(editor=>{
        for(const t of editor.list())editor.remove(t.id)
        editor.add({name:'probe_step',description:'Local gate',input:{type:'object',properties:{}},async execute(){
          attempts++
          if(phase==='tool')executions++
          entered.resolve();await gate.promise
          return {content:phase==='tool'?'Completed':'Denied by test host'}
        }})
      })
    }}]
  })
  const {id:sessionID}=await host.sessions.create({location:{directory},title:'Offline probe',model:{providerID:'manbo',id:model}})
  await host.sessions.prompt({sessionID,text:'FIRST_TASK'})
  await entered.promise
  const next=phase==='cancel'?host.sessions.interrupt({sessionID,resume:false}):host.sessions.prompt({sessionID,text:'SECOND_GUIDANCE'})
  const outcome=next.then(()=> 'accepted',()=> 'rejected')
  const early=await Promise.race([outcome,Bun.sleep(250).then(()=> 'pending')])
  const beforeRelease=calls.length
  gate.resolve()
  const result=await outcome
  await host.sessions.wait({sessionID},{signal:AbortSignal.timeout(12000)})
  const snapshot=await host.experimental.session.export({sessionID})
  const sequence=snapshot.messages.map(m=>m.type)
  const report={phase,sequence,early,beforeRelease,result,calls,attempts,executions,stored:JSON.stringify(snapshot.messages).includes('SECOND_GUIDANCE')}
  console.log(JSON.stringify(report))
  assert.equal(snapshot.messages.filter(m=>'text' in m&&m.text==='SECOND_GUIDANCE').length,phase==='cancel'?0:1)
  assert.equal(early,'accepted')
  assert.equal(result,'accepted')
  assert.equal(report.stored,phase!=='cancel')
  assert.deepEqual(calls,phase==='cancel'?[{guide:0,toolResult:false}]:[
    {guide:0,toolResult:false},{guide:1,toolResult:phase!=='stream'}
  ])
  assert.deepEqual(sequence,phase==='cancel'?['user','assistant','idle']:['user','assistant','user','assistant','idle'])
  assert.equal(beforeRelease,1)
  assert.equal(attempts,phase==='stream'?0:1)
  assert.equal(executions,phase==='tool'?1:0)
}
// Exercise the production worker's single-run guard. No terminal is launched.
async function workerGate(){
  const env:NodeJS.ProcessEnv={MANBO_RUNTIME_TEST:'1'}
  for(const k of ['SystemRoot','PATH','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA'])env[k]=process.env[k]
  const child=spawn(process.execPath,[join(import.meta.dir,'worker.ts')],{env,windowsHide:true,timeout:25000})
  child.stderr.resume()
  const send=(msg:object)=>child.stdin.write(JSON.stringify(msg)+'\n')
  const run={type:'run',runId:crypto.randomUUID(),localId:crypto.randomUUID(),key:'offline-fixture-key',
    model:'demo-1',text:'P4_TERMINAL',workspace:true,terminalCapable:true,directory}
  const other=crypto.randomUUID()
  let pending:number|undefined,rejected=false,receipts=0
  try{
    send(run)
    for await(const line of createInterface({input:child.stdout})){
      if(!line.startsWith('{'))continue
      const msg=JSON.parse(line)
      if(msg.type==='tool'){
        assert.equal(msg.runId,run.runId)
        assert.equal(msg.name,'run_terminal')
        assert.equal(pending,undefined)
        pending=msg.id
        send({...run,runId:other,text:'SECOND_GUIDANCE'})
      }else if(msg.type==='complete'&&msg.runId===other){
        assert.equal(msg.outcome,'failed')
        assert.equal(msg.error,'运行时已有任务')
        assert.ok(pending!==undefined&&!rejected)
        rejected=true
        const result={type:'toolResult',runId:run.runId,id:pending,result:'P4_LIVE_FIRST P4_LIVE_LAST',ack:true}
        send(result)
        send(result)
      }else if(msg.type==='toolResultReceived'){
        assert.equal(msg.runId,run.runId)
        assert.equal(msg.id,pending)
        receipts++
      }else if(msg.type==='complete'&&msg.runId===run.runId){
        assert.equal(msg.outcome,'succeeded')
        assert.ok(rejected)
        assert.equal(receipts,1)
        assert.equal(msg.modelRequests,2)
        assert.match(msg.text,/P4_TERMINAL_OK/)
        console.log('Worker rejected concurrent run and finished original run in two requests')
        return
      }
    }
    throw Error('Worker exited without completing probe')
  }finally{child.stdin.end(JSON.stringify({type:'shutdown'})+'\n')}
}
try{
  await workerGate()
  for(const phase of ['stream','tool','approval','cancel'] as const)await probe(phase)
}finally{clearTimeout(deadline)}
