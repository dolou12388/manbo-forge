// Stateless translation at the LAST HTTP boundary. The original SDK history, admission,
// approvals, retry guard, and tool roster are all applied before this adapter.
import {continuationLedger} from './responses-continuation.mjs'
import {isReasoningEffort} from './reasoning-effort.mjs'
import {parseContextRejection} from '../desktop/models/context-overflow.mjs'
const ROOT='https://api.manbo.cloud/v1', MAX=12*1024*1024, MAX_TEXT=2*1024*1024
const bad=()=>{throw Error('不支持或不完整的 Responses 协议数据；不自动重试')}
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const keys=(x,allow)=>obj(x)&&Object.keys(x).every(k=>allow.includes(k))
const str=(s,max=MAX_TEXT)=>typeof s==='string'&&s.length<=max
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9_.:-]{1,240}$/.test(x)
const name=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x)
const count=x=>Number.isSafeInteger(x)&&x>=0
const inline=x=>typeof x==='string'&&x.length<=MAX&&/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(x)
function textParts(v,role){
  if(str(v))return v
  if(!Array.isArray(v)||!v.length||v.length>128)bad()
  if(role!=='user'){if(v.every(p=>keys(p,['type','text'])&&p.type==='text'&&str(p.text)))return v.map(p=>p.text).join('');bad()}
  return v.map(p=>{
    if(p?.type==='text'&&keys(p,['type','text'])&&str(p.text))return {type:'input_text',text:p.text}
    if(role==='user'&&p?.type==='image_url'&&keys(p,['type','image_url'])&&keys(p.image_url,['url','detail'])&&inline(p.image_url.url)&&[undefined,'auto','high','low'].includes(p.image_url.detail))return {type:'input_image',image_url:p.image_url.url,detail:p.image_url.detail||'auto'}
    bad()
  })
}
function func(t){
  const f=t?.function
  if(t?.type!=='function'||!keys(t,['type','function'])||!keys(f,['name','description','parameters','strict'])||!name(f.name)||!obj(f.parameters)||f.parameters.type!=='object'||f.description!==undefined&&!str(f.description,64000)||f.strict!==undefined&&typeof f.strict!=='boolean')bad()
  // Responses may otherwise normalize optional function fields to required.
  return {type:'function',name:f.name,...(f.description!==undefined?{description:f.description}:{}),parameters:f.parameters,strict:f.strict===true}
}
export function toResponses(body,model){
  if(!keys(body,['model','messages','tools','tool_choice','parallel_tool_calls','stream','stream_options','temperature','top_p','max_tokens','max_completion_tokens','n','reasoning_effort','user'])||body.model!==model||!Array.isArray(body.messages)||!body.messages.length||body.messages.length>16384||body.n!==undefined&&body.n!==1||body.stream!==undefined&&typeof body.stream!=='boolean')bad()
  if(body.stream_options!==undefined&&(!keys(body.stream_options,['include_usage'])||typeof body.stream_options.include_usage!=='boolean'))bad()
  const out={model,input:[],store:false,stream:body.stream===true}
  for(const m of body.messages){
    if(!keys(m,['role','content','tool_calls','tool_call_id'])||!['system','developer','user','assistant','tool'].includes(m.role))bad()
    if(m.role==='tool'){
      if(!id(m.tool_call_id)||m.tool_calls!==undefined)bad()
      out.input.push({type:'function_call_output',call_id:m.tool_call_id,output:textParts(m.content,'user')});continue
    }
    if(m.tool_call_id!==undefined)bad()
    if(m.content!==null&&m.content!==undefined&&m.content!==''){
      const content=textParts(m.content,m.role)
      out.input.push({role:m.role,content})
    }else if(m.role!=='assistant'||!m.tool_calls?.length)bad()
    if(m.tool_calls!==undefined){
      if(m.role!=='assistant'||!Array.isArray(m.tool_calls)||m.tool_calls.length>128)bad()
      for(const c of m.tool_calls){
        if(c?.type!=='function'||!id(c.id)||!name(c.function?.name)||!str(c.function.arguments))bad()
        out.input.push({type:'function_call',call_id:c.id,name:c.function.name,arguments:c.function.arguments})
      }
    }
  }
  const pending=new Set(),closed=new Set()
  for(const row of out.input){
    if(row.type==='function_call'){if(pending.has(row.call_id)||closed.has(row.call_id))bad();pending.add(row.call_id)}
    else if(row.type==='function_call_output'){if(!pending.delete(row.call_id))bad();closed.add(row.call_id)}
    else if(pending.size)bad()
  }
  if(pending.size)bad()
  if(body.tools!==undefined){
    if(!Array.isArray(body.tools)||body.tools.length>256)bad()
    out.tools=body.tools.map(func)
    if(new Set(out.tools.map(t=>t.name)).size!==out.tools.length)bad()
  }
  const choice=body.tool_choice
  if(choice!==undefined){
    if(['auto','none','required'].includes(choice))out.tool_choice=choice
    else if(choice?.type==='function'&&out.tools?.some(t=>t.name===choice.function?.name))out.tool_choice={type:'function',name:choice.function.name}
    else bad()
  }
  if(body.parallel_tool_calls!==undefined){if(typeof body.parallel_tool_calls!=='boolean')bad();out.parallel_tool_calls=body.parallel_tool_calls}
  if(body.max_tokens!==undefined&&body.max_completion_tokens!==undefined)bad()
  const limit=body.max_completion_tokens??body.max_tokens
  if(limit!==undefined){if(!count(limit)||limit===0)bad();out.max_output_tokens=limit}
  for(const k of ['temperature','top_p'])if(body[k]!==undefined){if(!Number.isFinite(body[k]))bad();out[k]=body[k]}
  if(body.reasoning_effort!==undefined){if(!isReasoningEffort(body.reasoning_effort))bad();out.reasoning={effort:body.reasoning_effort}}
  if(body.user!==undefined){if(!str(body.user,512))bad();out.user=body.user}
  return out
}
function receipt(r){
  const u=r?.usage
  if(!u||!count(u.input_tokens)||!count(u.output_tokens))return undefined
  const c=u.input_tokens_details?.cached_tokens,reason=u.output_tokens_details?.reasoning_tokens
  return {prompt_tokens:u.input_tokens,completion_tokens:u.output_tokens,...(count(u.total_tokens)?{total_tokens:u.total_tokens}:{}),...(count(c)&&c<=u.input_tokens?{prompt_tokens_details:{cached_tokens:c}}:{}),...(count(reason)&&reason<=u.output_tokens?{completion_tokens_details:{reasoning_tokens:reason}}:{})}
}
function output(r,params){
  if(!obj(r)||r.status!=='completed'||r.error||!Array.isArray(r.output)||r.output.length>1024)bad()
  // Gate tool execution on terminal success, and on the exact schema roster sent.
  const names=new Set((params.tools||[]).filter(t=>params.tool_choice!=='none'&&(params.tool_choice?.type!=='function'||params.tool_choice.name===t.name)).map(t=>t.name)),ids=new Set(),calls=[],texts=new Map(),summaries=[]
  let chars=0
  r.output.forEach((o,i)=>{
    if(o?.type==='reasoning'){
      for(const p of Array.isArray(o.summary)?o.summary:[])if(p?.type==='summary_text'&&str(p.text,16384)&&summaries.length<16)summaries.push(p.text)
    }else if(o?.type==='message'){
      if(o.role!=='assistant'||o.status&&o.status!=='completed'||!Array.isArray(o.content)||o.content.length>1024)bad()
      o.content.forEach((p,j)=>{
        const v=p?.type==='output_text'?p.text:p?.type==='refusal'?p.refusal:undefined
        if(!str(v)||(chars+=v.length)>MAX_TEXT)bad()
        texts.set(i+':'+j,v)
      })
    }else if(o?.type==='function_call'){
      if(o.status&&o.status!=='completed'||!name(o.name)||!names.has(o.name)||!id(o.call_id)||ids.has(o.call_id)||!str(o.arguments,1024*1024)||calls.length>=128)bad()
      ids.add(o.call_id)
      calls.push({id:o.call_id,type:'function',function:{name:o.name,arguments:o.arguments}})
    }else bad()
  })
  if(!texts.size&&!calls.length)bad()
  return {texts,calls,summary:summaries.join('\n').slice(0,16384),usage:receipt(r)}
}
const enc=new TextEncoder()
async function bounded(response,cap,signal){
  if(!response.body||Number(response.headers.get('content-length'))>cap)bad()
  const reader=response.body.getReader(),parts=[];let n=0
  try{for(;;){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;if((n+=value.length)>cap)bad();parts.push(value)}return JSON.parse(Buffer.concat(parts,n).toString('utf8'))}
  finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
// Only a real, finite pre-stream HTTP rejection may carry the recovery
// discriminator across the protocol adapter. Never pass an upstream error
// body/headers/message through: they may contain credentials or private URLs.
async function translateRejectedResponse(res,signal){
  if(res.status===400&&!res.redirected&&/^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(res.headers.get('content-type')||'')&&res.body){
    try{
      const original=await bounded(res,65536,signal)
      // Our gateway's ordinary error envelope is known. Unrecognized objects
      // or nonempty vendor metadata may also report partial work; abstain.
      if(keys(original?.error,['code','type','param','message','metadata','max_input_tokens','input_token_limit','max_context_length','max_context_tokens','context_window'])&&original.error.metadata==null&&
         (original.error.param==null||typeof original.error.param==='string')&&(original.error.message==null||typeof original.error.message==='string')){
        const rejection=parseContextRejection(res.status,original)
        if(rejection){
          return Response.json({error:{
            type:'invalid_request_error',code:'context_length_exceeded',
            message:"This model's maximum context length was exceeded. Please reduce the length of the messages.",
            ...(rejection.maxInput!==null?{max_input_tokens:rejection.maxInput}:{}),
            ...(rejection.maxContext!==null?{max_context_tokens:rejection.maxContext}:{})
          }},{status:400})
        }
      }
    }catch{}
  }
  void res.body?.cancel().catch(()=>{})
  return Response.json({error:{message:'ManboAPI Responses HTTP '+res.status}},{status:res.status})
}
function chatObj(r,params){
  const {texts,calls,summary,usage}=output(r,params)
  return {id:id(r.id)?r.id:'manbo-response',model:params.model,object:'chat.completion',created:count(r.created_at)?r.created_at:0,choices:[{index:0,finish_reason:calls.length?'tool_calls':'stop',message:{role:'assistant',content:[...texts.values()].join(''),...(calls.length?{tool_calls:calls}:{}),...(summary?{manbo_public_reasoning_summary:summary}:{})}}],...(usage?{usage}:{})}
}
// Incremental text, but only confirmed final function calls (never execute an
// incomplete, unadvertised or duplicate call). No server-side conversation IDs,
// external image URLs, encrypted reasoning, hosted tools, or automatic fallback.
function chatStream(res,params,signal,ledger,onFailure){
  const reader=res.body.getReader(),dec=new TextDecoder('utf-8',{fatal:true}),seen=new Map(),kinds=new Map()
  let buffer='',data=[],frameBytes=0,bytes=0,characters=0,done=false,responseId='',created=0,emitted=''
  const line=d=>'data: '+JSON.stringify(d)+'\n\n'
  const chunk=(delta,finish_reason=null)=>line({id:responseId||'manbo-response',object:'chat.completion.chunk',created,model:params.model,choices:[{index:0,delta,finish_reason}]})
  function event(){
    if(!data.length)return ''
    const raw=data.join('\n');data=[];frameBytes=0
    if(raw==='[DONE]')bad() // not proof of a completed Responses result
    const v=JSON.parse(raw)
    if(!obj(v)||typeof v.type!=='string')bad()
    for(const rid of [v.response_id,v.response?.id])if(rid!==undefined){if(!id(rid)||responseId&&responseId!==rid)bad();responseId=rid}
    if(v.type==='response.created'){if(!responseId)bad();if(count(v.response?.created_at))created=v.response.created_at;return ''}
    if(v.type==='response.output_item.added'){
      if(!count(v.output_index)||v.output_index>=1024||!['message','reasoning','function_call'].includes(v.item?.type)||kinds.has(v.output_index))bad()
      kinds.set(v.output_index,v.item.type);return ''
    }
    if(['error','response.failed','response.incomplete','response.cancelled'].includes(v.type))bad()
    if(v.type==='response.output_text.delta'||v.type==='response.refusal.delta'){
      if(!count(v.output_index)||!count(v.content_index)||!str(v.delta)||(characters+=v.delta.length)>MAX_TEXT)bad()
      const key=v.output_index+':'+v.content_index
      if(!seen.has(key)&&seen.size>=1024)bad()
      seen.set(key,(seen.get(key)||'')+v.delta)
      // Only stream the first text part if every preceding output index is
      // known not to contain text. Other parts retain terminal order.
      let first=v.content_index===0&&v.output_index<1024
      for(let i=0;first&&i<v.output_index;i++)first=kinds.get(i)==='reasoning'||kinds.get(i)==='function_call'
      if(first){emitted+=v.delta;return chunk({content:v.delta})}
      return ''
    }
    if(v.type==='response.completed'){
      if(!id(v.response?.id))bad()
      for(const [i,k] of kinds)if(v.response?.output?.[i]?.type!==k)bad()
      const {texts,calls,summary,usage}=output(v.response,params)
      for(const [key,txt] of seen)if(!texts.has(key)||!texts.get(key).startsWith(txt))bad()
      let result=''
      const canonical=[...texts.values()].join('')
      if(!canonical.startsWith(emitted))bad()
      ledger.record(v.response.output,calls,params.model)
      if(canonical.length>emitted.length)result+=chunk({content:canonical.slice(emitted.length)})
      if(summary)result+=chunk({manbo_public_reasoning_summary:summary})
      if(calls.length)result+=chunk({tool_calls:calls.map((c,index)=>({index,...c}))})
      result+=chunk({},calls.length?'tool_calls':'stop')
      if(usage)result+=line({id:responseId,model:params.model,object:'chat.completion.chunk',created,choices:[],usage})
      done=true;return result+'data: [DONE]\n\n'
    }
    return ''
  }
  function consume(row){
    if(row.endsWith('\r'))row=row.slice(0,-1)
    if(!row.length)return event()
    if(row.startsWith('data:')){const d=row.slice(5).replace(/^ /,'');if((frameBytes+=d.length)>MAX)bad();data.push(d)}
    return ''
  }
  let released=false
  const release=()=>{if(released)return;released=true;void reader.cancel().catch(()=>{});try{reader.releaseLock()}catch{}}
  return new Response(new ReadableStream({
    async pull(ctrl){
      try{let out=''
        while(!out&&!done){
          signal?.throwIfAborted()
          const n=await reader.read()
          if(n.done){buffer+=dec.decode();if(buffer)out+=consume(buffer);buffer='';out+=event();if(!done)bad();break}
          if((bytes+=n.value.length)>MAX*2)bad()
          buffer+=dec.decode(n.value,{stream:true})
          let start=0,end
          while(!done&&(end=buffer.indexOf('\n',start))!==-1){out+=consume(buffer.slice(start,end));start=end+1}
          buffer=buffer.slice(start)
          if(buffer.length>MAX)bad()
        }
        if(out)ctrl.enqueue(enc.encode(out))
        if(done){ctrl.close();release()}
      }catch(e){release();const why=e?.code==='RESPONSES_CONTINUATION'?'此模型未提供可安全续调的 Responses 推理凭据；本次工具未执行，可能已计费，不会自动重试。':'Responses 未返回一致、完整的结果；可能已计费，不会自动重试。';onFailure?.(why);ctrl.error(Error(why))}
    },cancel(){release()}
  }),{headers:{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store'}})
}
export async function prepareResponses(request,model,transport=fetch,maxResponseBytes=MAX,ledger=continuationLedger(model),onFailure=undefined){
  if(request.url!==ROOT+'/chat/completions'||request.method!=='POST'||request.redirect!=='error'||!id(model)&&!(typeof model==='string'&&model.length<=255&&/^[\w.():/+\-]+$/.test(model)))bad()
  const bytes=new Uint8Array(await request.clone().arrayBuffer())
  if(bytes.length>MAX)bad()
  const params=toResponses(JSON.parse(new TextDecoder().decode(bytes)),model)
  if(params.tools?.length)params.include=['reasoning.encrypted_content']
  params.input=ledger.include(params.input,model)
  const body=JSON.stringify(params)
  if(Buffer.byteLength(body)>MAX)bad()
  request.signal.throwIfAborted()
  const headers={'content-type':'application/json',accept:params.stream?'text/event-stream':'application/json',authorization:request.headers.get('authorization')||''}
  if(!/^Bearer [!-~]+$/.test(headers.authorization)||headers.authorization.startsWith('Bearer mba_'))bad()
  const outgoing=new Request(ROOT+'/responses',{method:'POST',redirect:'error',credentials:'omit',headers,body,signal:request.signal})
  return async()=>{request.signal.throwIfAborted();const res=await transport(outgoing)
  if(!res.ok)return translateRejectedResponse(res,request.signal)
  const ct=(res.headers.get('content-type')||'').toLowerCase()
  if(params.stream&&res.body&&ct.split(';')[0].trim()==='text/event-stream')return chatStream(res,params,request.signal,ledger,onFailure)
  if(!params.stream&&ct.split(';')[0].trim()==='application/json')return Response.json(chatObj(await bounded(res,Math.min(maxResponseBytes,MAX),request.signal),params))
  void res.body?.cancel().catch(()=>{});bad()
  }
}
export async function sendResponses(request,model,transport=fetch,maxResponseBytes=MAX){return (await prepareResponses(request,model,transport,maxResponseBytes))()}
