// Raw, already-admitted model HTTP requests only. Retrying at the SDK or tool
// boundary would replay admission and could repeat local side effects.
export const MODEL_REQUEST_TIMEOUT_MS=120000
export const MODEL_TIMEOUT_RETRIES=5
export const INTERACTIVE_TURN_MS=900000
export const STANDARD_TURN_MS=600000

export async function requestModel(request,send,{retry=false,stopSignal,onAttempt=()=>{},onRetry=()=>{},timeoutSignal=ms=>AbortSignal.timeout(ms)}={}){
  const parent=stopSignal?AbortSignal.any([request.signal,stopSignal]):request.signal
  const limit=retry?MODEL_TIMEOUT_RETRIES:0
  for(let attempt=0;;attempt++){
    parent.throwIfAborted()
    const timeout=timeoutSignal(MODEL_REQUEST_TIMEOUT_MS)
    const signal=AbortSignal.any([parent,timeout])
    // Clone only the final validated payload and use a fresh timeout per send.
    const outgoing=new Request(request.clone(),{signal})
    onAttempt(attempt)
    try{
      // Once fetch returns headers, return that response unchanged. A later
      // body/SSE error must never cause a second paid request.
      return await send(outgoing)
    }catch(error){
      if(parent.aborted)throw parent.reason
      if(!timeout.aborted||attempt>=limit||error!==timeout.reason&&!["TimeoutError","AbortError"].includes(error?.name))throw error
      onRetry(attempt+1)
    }
  }
}
