import {projectedText} from './answer-presentation.mjs'
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {privateResearchText} from './research-sources.mjs'

export const REPLY_MARKER='MANBO_USER_REPLY_V1'
export const REPLY_LIMIT=1200
const MAX_SCAN=256*1024
const hidden='[已隐去敏感内容]'
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const roles=new Set(['user','assistant'])
const eligible=m=>record(m)&&roles.has(m.role)&&m.runState!=='running'&&m.localResume!==1
const messageText=m=>typeof m.text==='string'?m.text:''
const fail=()=>{throw Error('回复来源已变化，请重新选择消息')}
const hashes=new WeakMap(),excerpts=new WeakMap()
function fingerprint(m){
  const identity=[m.role,m.id??null,m.turnId??null,m.startedAt??null,messageText(m)],old=hashes.get(m)
  if(old&&identity.every((v,i)=>v===old.identity[i]))return old.hash
  const hash=createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  hashes.set(m,{identity,hash});return hash
}
const secretTag=secrets=>createHash('sha256').update(JSON.stringify(secrets||[])).digest('hex')
const validLocator=x=>record(x)&&Object.keys(x).length===3&&Number.isSafeInteger(x.index)&&x.index>=0&&roles.has(x.role)&&typeof x.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(x.fingerprint)
function locator(messages,index){
  const m=messages[index]
  if(!Number.isSafeInteger(index)||index<0||!eligible(m))return null
  return {index,role:m.role,fingerprint:fingerprint(m)}
}
const sameLocator=(a,b)=>!!a&&!!b&&a.index===b.index&&a.role===b.role&&a.fingerprint===b.fingerprint

function sensitive(text,secrets){
  // Check the full bounded source before slicing: a partial credential or a
  // newline-separated credential value must not survive truncation.
  if(text.length>MAX_SCAN||Buffer.byteLength(text)>MAX_SCAN)return true
  const normalized=text.normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]/gu,'')
  const variants=[text,normalized]
  const values=[...new Set((secrets||[]).filter(s=>typeof s==='string'&&s).flatMap(s=>{
    const a=[s,s.normalize('NFKC'),JSON.stringify(s).slice(1,-1)]
    try{a.push(encodeURIComponent(s))}catch{}
    return a
  }))]
  return variants.some(v=>privateResearchText(v,values)||/\b(?:AIza[\w-]{25,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{12,})\b|data:[^\s,]{1,160};base64,|[A-Za-z0-9+/]{256,}={0,2}/i.test(v))
}
function excerpt(message,secrets,tag=secretTag(secrets)){
  const text=messageText(projectedText(message)),old=excerpts.get(message)
  // Streamed state updates must not repeatedly hash/scan all settled messages.
  // Cache only bounded text and a credential-set digest in weak memory.
  if(old&&old.source===text&&old.tag===tag)return old.result
  const redacted=sensitive(text,secrets)
  const clean=redacted?hidden:text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]/gu,' ')
  let selected=clean.slice(0,REPLY_LIMIT)
  if(/[\ud800-\udbff]$/.test(selected))selected=selected.slice(0,-1)
  const result={text:selected,truncated:!redacted&&clean.length>selected.length,redacted}
  excerpts.set(message,{source:text,tag,result});return result
}
function view(ref,m,secrets,tag){
  const data=excerpt(m,secrets,tag)
  return {index:ref.index,role:ref.role,preview:data.text.slice(0,160),truncated:data.truncated,redacted:data.redacted}
}
function history(ref,messages,secrets,before,tag){
  if(!validLocator(ref)||ref.index>=before)return {available:false}
  const resolved=locator(messages,ref.index)
  return sameLocator(ref,resolved)?{available:true,...view(resolved,messages[ref.index],secrets,tag)}:{available:false,role:ref.role}
}

// Ephemeral exact-scope MACs, not a renderer-provided text or raw object ID.
// Returning to a once-visible chat does not resurrect stale draft tokens.
export class MessageReplies{
  #scope=null
  #key=randomBytes(32)
  reconcile(scope){
    const key=scope?.key??null
    if(this.#scope!==key){this.#scope=key;this.#key=randomBytes(32)}
  }
  #token(ref){
    return ref.index+'.'+createHmac('sha256',this.#key).update(JSON.stringify([this.#scope,ref])).digest('hex')
  }
  views(scope,messages,secrets=[]){
    this.reconcile(scope)
    const tag=secretTag(secrets)
    return messages.map((m,index)=>{
      const ref=scope&&locator(messages,index)
      return ref?{...view(ref,m,secrets,tag),token:this.#token(ref)}:null
    })
  }
  resolve(scope,messages,token,secrets=[]){
    this.reconcile(scope)
    if(!scope||typeof token!=='string'||!/^(?:0|[1-9]\d{0,8})\.[a-f0-9]{64}$/.test(token))return fail()
    const index=Number(token.split('.')[0]),ref=locator(messages,index)
    if(!ref)return fail()
    const expected=this.#token(ref)
    if(token.length!==expected.length||!timingSafeEqual(Buffer.from(token),Buffer.from(expected)))return fail()
    const body=excerpt(messages[index],secrets)
    // No image bytes, documents, URLs from tool records, or nested references.
    // Only the exact selected role and bounded visible body are copied.
    return {ref,context:REPLY_MARKER+'\n'+JSON.stringify({role:ref.role,ordinal:index+1,...body})}
  }
}
export function visibleReplySession(sessionView,secrets=[]){
  if(!sessionView?.messages?.length)return sessionView
  const messages=sessionView.messages,tag=secretTag(secrets)
  return {...sessionView,messages:messages.map((m,index)=>{
    if(!Object.hasOwn(m,'replyRef')&&!Object.hasOwn(m,'reply'))return m
    const {replyRef,reply:unused,...rest}=m
    return {...rest,reply:history(replyRef,messages,secrets,index,tag)}
  })}
}
export function replyPayload(type,value){
  if(!record(value)||!Object.hasOwn(value,'replyToken'))return {value,token:null}
  const {replyToken,...rest}=value
  if(type!=='send')throw Error('回复引用只用于当前主对话，请关闭子代理后发送')
  if(typeof replyToken!=='string'||!/^(?:0|[1-9]\d{0,8})\.[a-f0-9]{64}$/.test(replyToken))return fail()
  if(/^\s*\/(?:github|search|bing|baidu|ddg)(?:\s|$)/i.test(String(rest.text??'')))throw Error('搜索命令不能携带消息回复，请移除引用')
  return {value:rest,token:replyToken}
}
