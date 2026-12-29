import {createHash} from 'node:crypto'
import {MODEL_REQUEST_TIMEOUT_MS} from '../src/model-request.mjs'
import type { OpenCode } from '@opencode/sdk'

export type UserImage = { mime: 'image/png' | 'image/jpeg'; base64: string }
type Transfer = Awaited<ReturnType<OpenCode.Interface['experimental']['session']['export']>>
const PNG_HEADER = Buffer.from([137,80,78,71,13,10,26,10])
const MAX_IMAGE_BASE64 = 4 * 1024 * 1024
const MAX_TURN_BASE64 = 12 * 1024 * 1024

// Only a broker-provided, decoded/re-encoded image can become an SDK inline file.
// Do not accept filenames, paths, external URIs, or unbounded worker messages.
export function userImageFiles(images: unknown, assistant = false) {
  if (images === undefined) return []
  if (!Array.isArray(images) || images.length > 8 || (assistant && images.length))
    throw new Error('Invalid user image scope')
  let total = 0
  return images.map((img, i) => {
    if (!img || typeof img !== 'object' || Array.isArray(img) ||
      !['image/png','image/jpeg'].includes(img.mime) || typeof img.base64 !== 'string' ||
      img.base64.length < 24 || img.base64.length > MAX_IMAGE_BASE64 ||
      img.base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(img.base64))
      throw new Error('Invalid inline image')
    total += img.base64.length
    if (total > MAX_TURN_BASE64) throw new Error('Image turn budget exceeded')
    const decoded = Buffer.from(img.base64,'base64')
    if (decoded.toString('base64') !== img.base64 ||
      (img.mime === 'image/png' ? !decoded.subarray(0,8).equals(PNG_HEADER) : !(decoded[0] === 255 && decoded[1] === 216 && decoded[2] === 255)))
      throw new Error('Invalid inline image signature')
    return {name: 'image-' + (i+1) + (img.mime === 'image/png' ? '.png' : '.jpg'), uri: 'data:' + img.mime + ';base64,' + img.base64, source: {type:'inline' as const}}
  })
}

// Preserve native user turns, assistant/tool messages, IDs and recovery metadata.
// Only the *current* vision turn may contain raw user image data; history uses
// separately encrypted attachment references, never SDK file bytes.
export function stripUserImageFiles(snapshot: Transfer): Transfer {
  return {...snapshot, messages:snapshot.messages.map(message => {
    if (message.type !== 'user' || !message.files?.some(f => f.mime.startsWith('image/'))) return message
    const retained = message.files.filter(f => !f.mime.startsWith('image/'))
    return {...message, files:retained, text:message.text + '\n[Historical image attachment omitted. Ask the user to explicitly reattach it if needed.]'}
  })}
}

/** SDK/provider-level retries are not user authorization to repeat a billable
 * image request. Let distinct tool continuations through, but fail closed after
 * any HTTP/transport failure or repetition of the same message sequence. */
export type ImageBlockReason='budget'|'invalid'|'duplicate'|'prior-failure'
// Some SDK SSE parsers cancel the response reader immediately on the
// protocol terminator, before the HTTP connection delivers EOF. That is
// normal completion, not a failed request. Observe only tiny ASCII framing
// lines; never accumulate the response payload, decode model content, or log it.
function sseTerminal(){
  let line='',overflow=false,doneData=false,otherData=false,finished=false,invalidAfter=false
  function endLine(){
    if(overflow){otherData=true;if(finished)invalidAfter=true}
    else {
      const frame=line.endsWith('\r')?line.slice(0,-1):line
      if(!frame){
        if(doneData&&!otherData)finished=true
        if(finished&&otherData)invalidAfter=true
        doneData=false;otherData=false
      }else if(/^data:[ \t]*\[DONE\][ \t]*$/.test(frame)){
        if(doneData)otherData=true
        doneData=true
      }else if(/^data(?::|$)/.test(frame)){otherData=true;if(finished)invalidAfter=true}
    }
    line='';overflow=false
  }
  return {
    feed(chunk:Uint8Array){for(const b of chunk)if(b===10)endLine();else if(!overflow){if(line.length>=64){line='';overflow=true}else line+=String.fromCharCode(b)}},
    complete(){return finished&&!invalidAfter&&!overflow&&!otherData&&!doneData&&line===''}
  }
}
export function guardUserImageTransport(send:(request:Request,parsed:Record<string,unknown>)=>Promise<Response>,onBlocked:(reason:ImageBlockReason)=>void=()=>{},stopSignal?:AbortSignal,allowProvenRejection?:(response:Response)=>boolean,transportOwnsDeadline=false) {
  const seen=new Set<string>()
  let failed=false,settling:Promise<void>|undefined
  const blocked=(reason:ImageBlockReason)=>{onBlocked(reason);return new Response(JSON.stringify({error:{message:'Local image request blocked. Explicit user retry required.'}}),{status:400,headers:{'content-type':'application/json'}})}
  return async (request:Request):Promise<Response>=>{
    // A client can stop reading on finish_reason before the provider's final
    // SSE event. Let its bounded tail settle first; no new HTTP request is
    // admitted until the already-submitted response is conclusively finished.
    if(settling)await settling
    if(failed||stopSignal?.aborted)return blocked('prior-failure')
    // Includes tool schemas, historical text and base64 expansion, not just the
    // original decoded picture sizes. Never transmit a larger vision payload.
    const limit=12*1024*1024
    const raw=await request.clone().arrayBuffer()
    if(raw.byteLength>limit){failed=true;return blocked('budget')}
    let body:{messages?:unknown,model?:unknown}
    try{body=JSON.parse(new TextDecoder().decode(raw))}catch{failed=true;return blocked('invalid')}
    if(!Array.isArray(body.messages)){failed=true;return blocked('invalid')}
    // Keep only a transient digest; never log the body or image contents.
    const hash=createHash('sha256').update(JSON.stringify([body.model,body.messages])).digest('hex')
    if(seen.has(hash)){failed=true;return blocked('duplicate')}
    seen.add(hash)
    // In the native SDK the per-step signal is aborted on finish_reason,
    // even during an otherwise normal tool continuation. Its abort still
    // governs the request before streaming starts; once a response exists,
    // allow at most a 3-second tail window. The independent explicit user
    // stop and the physical transport deadline still abort immediately.
    const upstream=new AbortController(),cancelSignal=stopSignal||request.signal
    let streaming=false,abortTimer:ReturnType<typeof setTimeout>|undefined
    const sdkAbort=()=>{
      if(!streaming)upstream.abort(request.signal.reason)
      else if(!abortTimer)abortTimer=setTimeout(()=>upstream.abort(request.signal.reason),3000)
    }
    const cleanup=()=>{clearTimeout(abortTimer);request.signal.removeEventListener('abort',sdkAbort)}
    if(stopSignal){
      request.signal.addEventListener('abort',sdkAbort,{once:true})
      if(request.signal.aborted)sdkAbort()
    }
    try{
      const actual=stopSignal?new Request(request,{signal:AbortSignal.any([upstream.signal,stopSignal,...(transportOwnsDeadline?[]:[AbortSignal.timeout(MODEL_REQUEST_TIMEOUT_MS)])])}):request
      const response=await send(actual,body)
      if(!response.ok){
        // The ordinary context turn broker alone may authorize one verified
        // provider rejection; attachments never receive this exemption.
        if(!allowProvenRejection?.(response))failed=true
        cleanup();return response
      }
      if(!response.body||!response.headers.get('content-type')?.includes('text/event-stream')){cleanup();return response}
      streaming=true
      const reader=response.body.getReader(),terminal=sseTerminal()
      let stopped=false,ended=false,pulling:Promise<void>|undefined,tailBytes=0
      const feed=(bytes:Uint8Array)=>{
        if(stopped&&(tailBytes+=bytes.byteLength)>128*1024){failed=true;throw Error('SSE completion tail too large')}
        terminal.feed(bytes)
      }
      const release=()=>{cleanup();try{reader.releaseLock()}catch{}}
      const stream=new ReadableStream<Uint8Array>({
        pull(controller){
          const task=(async()=>{
            try{
              const next=await reader.read()
              if(next.done){ended=true;if(!terminal.complete())failed=true;if(!stopped)controller.close();release()}
              else {feed(next.value);if(!stopped)controller.enqueue(next.value)}
            }catch(error){failed=true;release();if(!stopped)controller.error(error)}
          })()
          pulling=task
          return task.finally(()=>{if(pulling===task)pulling=undefined})
        },
        cancel(reason){
          stopped=true
          const until=Date.now()+3000
          // No additional HTTP request. Drain only the short final bytes of
          // this exact response; incomplete, oversized or aborted streams
          // remain unknown and poison the guard. Explicit user stop is never
          // converted into continuation authorization.
          const bound=async<T>(p:Promise<T>):Promise<T>=>{
            let timer:ReturnType<typeof setTimeout>|undefined,abort:()=>void=()=>{}
            try{return await Promise.race([p,new Promise<T>((_,reject)=>{
              abort=()=>reject(Error('SSE completion tail aborted'))
              if(cancelSignal.aborted)abort()
              else cancelSignal.addEventListener('abort',abort,{once:true})
              timer=setTimeout(()=>reject(Error('SSE completion tail timeout')),Math.max(0,until-Date.now()))
            })])}
            finally{clearTimeout(timer);cancelSignal.removeEventListener('abort',abort)}
          }
          const finish=(async()=>{
            try{
              if(cancelSignal.aborted)failed=true
              if(pulling&&!failed)await bound(pulling)
              while(!failed&&!ended&&!terminal.complete()&&!cancelSignal.aborted){
                const next=await bound(reader.read())
                if(next.done)ended=true
                else feed(next.value)
              }
              if(!terminal.complete()||cancelSignal.aborted)failed=true
            }catch{failed=true}
            finally{
              // Cancelling a completed HTTP stream is cleanup, not failure.
              // Bound even an ill-behaved underlying cancel implementation.
              try{await bound(reader.cancel(reason))}catch{if(!terminal.complete())failed=true}
              release()
            }
          })()
          settling=finish
          void finish.then(()=>{if(settling===finish)settling=undefined})
          return finish
        }
      })
      return new Response(stream,{status:response.status,headers:response.headers})
    }catch(error){cleanup();failed=true;throw error}
  }
}
