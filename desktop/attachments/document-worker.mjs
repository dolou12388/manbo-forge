// Fixed, one-shot worker. It receives only source bytes/name, not workspace,
// API credentials, user profile or model state. No file requests, paths or
// network messages can be submitted. Parent imposes an independent deadline.
import {inspectDocument} from './document-parser.mjs'
const port=process.parentPort
if(!port)throw Error('Document utility parent required')
let admitted=false
// PDF's approved local paths are embedded resource keys. No network permitted.
globalThis.fetch=async()=>{throw Error('Document extraction is local only')}
port.once('message',async e=>{
  if(admitted)return
  admitted=true
  try{
    const input=e.data
    if(!input||typeof input.name!=='string'||!(input.bytes instanceof Uint8Array))throw Error('文档请求无效')
    const value=await inspectDocument(input)
    port.postMessage({ok:true,value})
  }catch(error){
    const label=typeof error?.message==='string'&&/^[\u3400-\u9fffA-Za-z0-9（） ，。；：、+\/·：\-]+$/.test(error.message)&&error.message.length<180&&/[\u3400-\u9fff]/.test(error.message)?error.message:'无法安全提取文档文字'
    port.postMessage({ok:false,error:label})
  }
})
