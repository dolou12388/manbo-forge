import {answerStream} from './answer-presentation.mjs'
// Observe a successful normalized Chat response once, before the SDK's normal
// [DONE] cancellation. No clone/second reader, external request or raw log.
export function observePublicChat(response,{onUsage,onPart,onThinking,allowSummary=false}){
  if(!response.ok||!response.body||!/^text\/event-stream\b/i.test(response.headers.get('content-type')||''))return response
  const decoder=new TextDecoder(),split=answerStream()
  let rest='',skip=false,ended=false,signalled=false
  const finish=()=>{if(ended)return;ended=true;const part=split.take('',true);if(part.text||part.thinking)onPart?.(part)}
  function line(s){
    if(!s.startsWith('data:')||ended)return
    const raw=s.slice(5).trim()
    if(raw==='[DONE]'){finish();return}
    let value;try{value=JSON.parse(raw)}catch{return}
    if(value?.usage)onUsage(value.usage)
    if(!onPart)return
    const choice=value?.choices?.[0]
    if(choice?.index!==undefined&&choice.index!==0)return
    const delta=choice?.delta
    if(!delta)return
    // Presence is sufficient for a phase indicator. Never copy, retain or
    // send provider reasoning text. Only signal once per response.
    if(!signalled&&onThinking&&typeof delta.reasoning_content==='string'&&delta.reasoning_content.length>0){
      signalled=true;onThinking()
    }
    // Public/visible content only. Never forward reasoning_content, raw
    // reasoning, signatures, encrypted reasoning, or provider-specific metadata.
    if(typeof delta.content==='string'){
      const part=split.take(delta.content)
      if(part.text||part.thinking)onPart(part)
    }
    if(allowSummary&&typeof delta.manbo_public_reasoning_summary==='string'&&delta.manbo_public_reasoning_summary)onPart({text:'',thinking:delta.manbo_public_reasoning_summary,publicSummary:true})
  }
  const stream=response.body.pipeThrough(new TransformStream({
    transform(chunk,c){
      c.enqueue(chunk)
      const lines=decoder.decode(chunk,{stream:true}).split('\n')
      for(let i=0;i<lines.length;i++){
        const complete=i<lines.length-1,fragment=lines[i]
        if(!skip&&rest.length+fragment.length>2*1024*1024){rest='';skip=true}
        if(!skip)rest+=fragment
        if(complete){if(!skip)line(rest);rest='';skip=false}
      }
    },
    flush(){if(!skip&&rest)line(rest+decoder.decode());finish()}
  }))
  const headers=new Headers(response.headers);headers.delete('content-encoding');headers.delete('content-length')
  return new Response(stream,{headers,status:response.status,statusText:response.statusText})
}
