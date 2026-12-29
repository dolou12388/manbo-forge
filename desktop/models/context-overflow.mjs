// Internal only: the caller supplies parsed JSON from a finite, pre-stream HTTP
// response to the current primary call, never model text, an SSE error or a log.
const MAX=2097152
const plain=o=>!!o&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null)
const num=(n,min)=>Number.isSafeInteger(n)&&n>=min&&n<=MAX
const codes=new Set(['context_length_exceeded','context_window_exceeded'])
const own=(o,k)=>Object.hasOwn(o,k)
const canonical=/^This model's maximum context length is ([1-9]\d{2,6}) tokens[.,] [Hh]owever, (?:you requested|your messages resulted in) ([1-9]\d{2,7}) tokens(?: \(\d{1,8} in the messages, \d{1,8} in the completion\))?\. Please reduce the length of the messages(?: or completion)?\.?$/
export function parseContextRejection(status,body){
 if(status!==400||!plain(body)||Object.keys(body).length!==1||!own(body,'error')||!plain(body.error))return null
 const e=body.error
 if(!own(e,'code')||!codes.has(e.code)||(e.type!=null&&e.type!=='invalid_request_error'&&e.type!==e.code)||
    e.param!=null&&!['input','messages','prompt'].includes(e.param))return null
 // A future vendor extension may describe partial execution without using
 // any known result field. Fail closed on unknown fields and metadata;
 // only this finite standard error envelope is evidence for a safe retry.
 const fields=new Set(['code','type','param','message','metadata','max_input_tokens','input_token_limit','max_context_length','max_context_tokens','context_window'])
 if(Object.keys(e).some(k=>!fields.has(k))||e.metadata!=null||
    e.message!=null&&typeof e.message!=='string')return null
 const values=(keys,min)=>{
   const seen=keys.filter(k=>own(e,k)).map(k=>e[k])
   return !seen.length?null:seen.every(n=>num(n,min)&&n===seen[0])?seen[0]:false
 }
 const maxInput=values(['max_input_tokens','input_token_limit'],256)
 let maxContext=values(['max_context_length','max_context_tokens','context_window'],1024)
 // Compatibility with the standard forwarded OpenAI error; never extract
 // numbers from prose, an isolated substring, or the requested-token field.
 if(typeof e.message==='string'&&e.message.length<=512){
   const m=canonical.exec(e.message)
   if(m&&num(Number(m[1]),1024)&&Number(m[2])>Number(m[1])){
     if(maxContext===null)maxContext=Number(m[1])
     else if(maxContext!==Number(m[1]))maxContext=false
   }
 }
 const ambiguous=maxInput===false||maxContext===false||(maxInput!=null&&maxContext!=null&&maxInput>maxContext)
 return {kind:'context-length',maxInput:ambiguous?null:maxInput,maxContext:ambiguous?null:maxContext}
}
export function validContextReceipt(r){
 return plain(r)&&Object.keys(r).length===3&&r.kind==='context-length'&&
   (r.maxInput===null||num(r.maxInput,256))&&(r.maxContext===null||num(r.maxContext,1024))&&
   !(r.maxInput!==null&&r.maxContext!==null&&r.maxInput>r.maxContext)
}
// No implicit output increase, including when a new lower total is learned.
export function narrowContextPolicy(p,r){
 if(!validContextReceipt(r)||!p||!num(p.limit,1024)||!num(p.input,256)||!num(p.output,64)||p.input+p.output>p.limit)return null
 const total=Math.min(r.maxContext??MAX,p.limit),output=Math.min(p.output,Math.floor(total/4))
 const certain=Math.min(r.maxInput??MAX,total-output)
 const exact=(r.maxInput!==null||r.maxContext!==null)&&certain<p.input
 // An assumed 256K route can reject (for example) a 35K request from an
 // actual 32K model. 75% of a guessed model size would still be wildly high.
 // Without a proven count for this assembled primary request, fall back to
 // the conservative 32K working envelope minus its 4K output allowance,
 // or shrink by 25% if we're already lower. Never invent a tokenizer or cap.
 const conservative=p.source==='local'?28672:MAX
 const input=exact?certain:Math.max(256,Math.min(conservative,Math.floor(p.input*.75)))
 if(input>=p.input||input<256)return null
 const limit=p.source==='local'?Math.min(total,Math.max(1024,input+output)):total
 return {limit,input,output,exact}
}