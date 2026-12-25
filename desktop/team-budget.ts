// Hard local admission budget. UTF-8 request bytes plus conservative
// protocol overhead estimate input tokens; server-reported usage is separate.
type Receipt={limit:number,reserved:number,requests:number,providerTokens:number,unknownRequests:number,exhausted:boolean}
type Ticket={request:Request,reservation:number,measured:boolean}
const valid=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0&&Number(x)<=10000000
export function advancedWireBudget(limit:unknown,outputLimit:number,maxRequests=8){
  if(!Number.isSafeInteger(limit)||Number(limit)<1000||Number(limit)>256000||!Number.isSafeInteger(outputLimit)||outputLimit<256)throw Error('协同预算配置无效')
  const receipt:Receipt={limit:Number(limit),reserved:0,requests:0,providerTokens:0,unknownRequests:0,exhausted:false}
  const view=()=>({...receipt})
  async function admit(request:Request):Promise<Ticket|null>{
    if(receipt.exhausted||receipt.requests>=maxRequests){receipt.exhausted=true;return null}
    let body:any
    try{body=await request.clone().json()}catch{receipt.exhausted=true;return null}
    if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.messages)){receipt.exhausted=true;return null}
    const input=Buffer.byteLength(JSON.stringify(body))+512
    const remaining=receipt.limit-receipt.reserved-input
    const supplied=valid(body.max_completion_tokens)&&body.max_completion_tokens>0?body.max_completion_tokens:valid(body.max_tokens)&&body.max_tokens>0?body.max_tokens:outputLimit
    const max=Math.min(remaining,outputLimit,4096,supplied)
    if(max<256){receipt.exhausted=true;return null}
    if(Object.hasOwn(body,'max_completion_tokens')){body.max_completion_tokens=max;delete body.max_tokens}else body.max_tokens=max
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
    const stream=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
      transform(chunk,controller){
        controller.enqueue(chunk)
        if(discard)return
        buffer+=decoder.decode(chunk,{stream:true})
        if(buffer.length>1024*1024){discard=true;buffer='';return}
        const lines=buffer.split('\n');buffer=lines.pop()??''
        for(const line of lines){
          if(ticket.measured||!line.startsWith('data:'))continue
          try{
            const u=JSON.parse(line.slice(5))?.usage
            if(valid(u?.prompt_tokens)&&valid(u?.completion_tokens)){
              const tokens=u.prompt_tokens+u.completion_tokens
              ticket.measured=true;receipt.unknownRequests--;receipt.providerTokens+=tokens
              // Never credit unused reservations; if provider usage exceeds
              // the conservative request reservation, stop further spending.
              if(tokens>ticket.reservation)receipt.exhausted=true
            }
          }catch{}
        }
      }
    }))
    const headers=new Headers(response.headers);headers.delete('content-length');headers.delete('content-encoding')
    return new Response(stream,{status:response.status,headers})
  }
  return {admit,observe,view}
}
