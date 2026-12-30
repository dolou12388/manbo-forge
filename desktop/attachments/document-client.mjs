// The privileged main process never imports PDF/Office decoders.
import {validateDocumentInput,validateDocumentOutput,documentLimits} from './document-limits.mjs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
let running=0
let isolated
export function parserBytes(source,owned=false){
  // Only a caller-owned private, exact-size document snapshot may be borrowed.
  // Never send a pooled backing buffer or a view of caller-owned input.
  return owned&&source.buffer instanceof ArrayBuffer&&!source.byteOffset&&source.byteLength===source.buffer.byteLength
    ?new Uint8Array(source.buffer):new Uint8Array(source)
}
export async function inspectDocumentIsolated(input,{workerPath,signal,owned=false}={}){
  const kind=validateDocumentInput(input)
  if(typeof workerPath!=='string'||!path.isAbsolute(workerPath)||path.basename(workerPath)!=='document-worker.cjs')throw Error('文档解析器未安装')
  if(signal?.aborted)throw Error('文档解析已取消')
  if(running>=2)throw Error('文档解析正忙，请稍后重试')
  const bytes=parserBytes(input.bytes,owned)
  const name=input.name
  running++
  try{
    const {utilityProcess,session,app}=await import('electron')
    if(!isolated){
      isolated=session.fromPartition('forge-document-'+randomUUID(),{cache:false})
      isolated.webRequest.onBeforeRequest((_request,respond)=>respond({cancel:true}))
      isolated.setPermissionCheckHandler(()=>false);isolated.setPermissionRequestHandler((_web,_permission,respond)=>respond(false))
    }
    if(signal?.aborted)throw Error('文档解析已取消')
    // No inherited bearer keys, plugin secrets, user HOME, NODE_OPTIONS,
    // OPENSSL or app settings. The utility process is not a Windows OS sandbox.
    const env={}
    return await new Promise((resolve,reject)=>{
      let child,done=false,timer,monitor
      const finish=(err,value)=>{
        if(done)return;done=true;clearTimeout(timer);clearInterval(monitor);signal?.removeEventListener('abort',onAbort)
        if(child)try{child.kill()}catch{}
        err?reject(Error(err)):resolve(value)
      }
      const onAbort=()=>finish('文档解析已取消')
      try{
        child=utilityProcess.fork(workerPath,[],{env,session:isolated,stdio:'ignore',serviceName:'Forge document extraction',execArgv:['--max-old-space-size=192']})
        child.once('message',m=>{
          try{
            if(m?.ok!==true){const err=typeof m?.error==='string'&&m.error.length<180&&/^[\u3400-\u9fffA-Za-z0-9（） ，。；：、+\/·：\-]+$/.test(m.error)&&/[\u3400-\u9fff]/.test(m.error)?m.error:'无法安全提取文档文字';return finish(err)}
            const result=validateDocumentOutput(m.value)
            if(result.kind!==kind)throw Error('wrong kind')
            finish(null,result)
          }catch{finish('文档解析结果无效')}
        })
        child.once('exit',()=>finish('文档解析进程已退出，可能达到文件或内存限制'))
        // V8's old-space cap does not include all ArrayBuffers/native working
        // memory. Observe the child independently from its potentially blocked
        // event loop; this is best-effort RSS guard, not an OS memory quota.
        monitor=setInterval(()=>{
          try{
            const pid=child.pid,metric=pid&&app.getAppMetrics().find(x=>x.pid===pid)
            if(metric?.memory?.workingSetSize>384*1024)finish('文档解析内存超限，已停止隔离进程')
          }catch{}
        },200)
        signal?.addEventListener('abort',onAbort,{once:true})
        if(signal?.aborted)return onAbort()
        timer=setTimeout(()=>finish('文档解析超时，已停止隔离进程'),documentLimits.deadline)
        child.postMessage({name,bytes})
      }catch{finish('无法启动隔离文档解析器')}
    })
  }finally{running--}
}
