// Hard local admission budget. UTF-8 request bytes plus conservative
// protocol overhead estimate input tokens; server-reported usage is separate.
type Receipt={limit:number,reserved:number,requests:number,providerTokens:number,unknownRequests:number,exhausted:boolean}
type Ticket={request:Request,reservation:number,measured:boolean}
const valid=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0&&Number(x)<=10000000
export function advancedWireBudget(limit:unknown,outputLimit:number,maxRequests=8,finishReport=false){
  if(!Number.isSafeInteger(limit)||Number(limit)<1000||Number(limit)>256000||!Number.isSafeInteger(outputLimit)||outputLimit<256)throw Error('协同预算配置无效')
  const receipt:Receipt={limit:Number(limit),reserved:0,requests:0,providerTokens:0,unknownRequests:0,exhausted:false}
  const view=()=>({...receipt})
  async function admit(request:Request):Promise<Ticket|null>{
    if(receipt.exhausted||receipt.requests>=maxRequests){receipt.exhausted=true;return null}
    let body:any
    try{body=await request.clone().json()}catch{receipt.exhausted=true;return null}
    // Reading JSON yields to other callers. Recheck limits before the
    // synchronous reservation so two requests cannot share one slot.
    if(receipt.exhausted||receipt.requests>=maxRequests){receipt.exhausted=true;return null}
    if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.messages)){receipt.exhausted=true;return null}
    const available=receipt.limit-receipt.reserved
    const cost=()=>Buffer.byteLength(JSON.stringify(body))+512
    // A read requires another model turn to turn evidence into a report.
    // Keep the original caps. Stop offering tools before consuming the
    // last request or the room needed to resend history with another result.
    if(finishReport&&(receipt.requests+1===maxRequests||available<2*cost()+Math.min(outputLimit,4096)+4096)){
      delete body.tools;delete body.tool_choice;delete body.parallel_tool_calls
      delete body.functions;delete body.function_call
      body.messages.push({role:'user',content:'本轮只读分工到此结束。现在直接提交你的个人报告，不再调用工具。只根据已取得的证据作答，注明缺失、截断或尚未核实的部分。'})
      // Trim only the wire copy of tool output, never the assignment or
      // tool-call IDs. Recount serialized bytes including any truncation note.
      const results=body.messages.filter((m:any)=>m?.role==='tool'&&typeof m.content==='string')
      for(let cap=4096;cap>=128&&cost()+Math.min(outputLimit,2048)>available;cap/=2){
        for(const m of results)if(m.content.length>cap)m.content=m.content.slice(0,cap).replace(/[\uD800-\uDBFF]$/u,'')+'…[工具结果已截断]'
      }
    }
    const supplied=valid(body.max_completion_tokens)&&body.max_completion_tokens>0?body.max_completion_tokens:valid(body.max_tokens)&&body.max_tokens>0?body.max_tokens:outputLimit
    const field=Object.hasOwn(body,'max_completion_tokens')?'max_completion_tokens':'max_tokens'
    if(field==='max_completion_tokens')delete body.max_tokens
    body[field]=Math.min(outputLimit,4096,supplied)
    // Include the generated field in the estimate. Reducing the cap can
    // only shorten its serialized decimal representation.
    const max=Math.min(available-cost(),body[field])
    if(max<256){receipt.exhausted=true;return null}
    body[field]=max
    const input=cost()
    const headers=new Headers(request.headers);headers.delete('content-length')
    const next=new Request(request,{headers,body:JSON.stringify(body)})
    const reserve=input+max
    receipt.reserved+=reserve;receipt.requests++;receipt.unknownRequests++
    return {request:next,reservation:reserve,measured:false}
  }
  function observe(response:Response,ticket:Ticket){
    if(!response.ok||!response.body||!response.headers.get('content-type')?.includes('text/event-stream'))return response
    let buffer='',discard=false
    const decoder=new TextDecoder()
    const consume=(chunk:string,final=false)=>{
      if(ticket.measured)return
      const lines=(buffer+chunk).split(/\r\n|[\r\n]/)
      buffer=final?'':lines.pop()??''
      for(const line of lines){
        if(discard){discard=false;continue}
        if(line.length>1024*1024||!line.startsWith('data:'))continue
        try{
          const u=JSON.parse(line.slice(5))?.usage
          if(valid(u?.prompt_tokens)&&valid(u?.completion_tokens)){
            const tokens=u.prompt_tokens+u.completion_tokens
            ticket.measured=true;receipt.unknownRequests--;receipt.providerTokens+=tokens
            // Never credit unused reservations.
            if(tokens>ticket.reservation)receipt.exhausted=true
            return
          }
        }catch{}
      }
      if(discard||buffer.length>1024*1024){discard=true;buffer=''}
    }
    const stream=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
      transform(chunk,controller){
        controller.enqueue(chunk)
        consume(decoder.decode(chunk,{stream:true}))
      },
      flush(){consume(decoder.decode(),true)}
    }))
    const headers=new Headers(response.headers);headers.delete('content-length');headers.delete('content-encoding')
    return new Response(stream,{status:response.status,headers})
  }
  return {admit,observe,view}
}
