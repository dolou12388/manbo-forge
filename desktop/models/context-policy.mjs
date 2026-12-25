// Context capacity is advertised metadata, never guessed from an ID or billing
// price. All numbers are tokens, with an explicit conservative local fallback.
import {createHash} from 'node:crypto'
const maxTokens=2097152
const number=(n,min=0,max=maxTokens)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const minimum=xs=>xs.length?Math.min(...xs):undefined
const exact=(row,keys,min)=>minimum(keys.map(parts=>parts.reduce((v,k)=>v?.[k],row)).filter(v=>number(v,min)))
export function readModelLimits(row){
  const context=exact(row,[['context_length'],['context_window'],['max_context_tokens'],['max_context_length'],['limit','context'],['limits','context']],1024)
  const input=exact(row,[['max_input_tokens'],['input_token_limit'],['limit','input'],['limits','input']],256)
  const output=exact(row,[['max_output_tokens'],['max_completion_tokens'],['output_token_limit'],['limit','output'],['limits','output']],64)
  // Descriptions, ratios, context-like model names, advertised pricing tokens
  // and untyped max_tokens are deliberately not parsed as context limits.
  return {context,input,output}
}
const scope=db=>JSON.stringify([db.profile,db.account?.user?.group||db.account?.group||null])
function sanitize(limits){
  return {context:number(limits?.context,1024)?limits.context:undefined,input:number(limits?.input,256)?limits.input:undefined,output:number(limits?.output,64)?limits.output:undefined}
}
function merge(a,b){
  const result={}
  for(const k of ['context','input','output'])result[k]=minimum([a?.[k],b?.[k]].filter(n=>number(n,64)))
  return result
}
function catalogFacts(data,allowed,publicRows=false){
  const result=new Map(),ids=new Set(allowed)
  for(const row of Array.isArray(data)?data:[]){
    const id=publicRows?row?.model_name:row?.id
    if(!ids.has(id))continue
    const cap=publicRows?sanitize(row.contextLimits??readModelLimits(row)):readModelLimits(row)
    if(Object.values(cap).some(n=>n!==undefined))result.set(id,merge(result.get(id),cap))
  }
  return result
}
function commit(db,gateway,allowed,rows){
  const catalog=catalogFacts(rows,allowed,true),facts=[]
  for(const model of new Set(allowed)){
    const g=gateway.get(model),p=catalog.get(model)
    if(!g&&!p)continue
    facts.push({model,gateway:g||{},catalog:p||{}})
  }
  db.modelContextFacts={scope:scope(db),rows:facts,checkedAt:Date.now()}
}
export function refreshContextCapabilities(db,data,allowed,publicRows=[]){
  commit(db,catalogFacts(data,allowed),allowed,publicRows)
}
export function refreshPublicContextCapabilities(db,publicRows){
  if(!db.key||!Array.isArray(db.models)||!publicRows.length)return false
  const gateway=new Map()
  if(db.modelContextFacts?.scope===scope(db))for(const r of Array.isArray(db.modelContextFacts.rows)?db.modelContextFacts.rows:[])if(db.models.includes(r.model))gateway.set(r.model,sanitize(r.gateway))
  commit(db,gateway,db.models,publicRows);return true
}
function owner(db){
  if(typeof db.key!=='string'||!db.key||typeof db.profile!=='string')return null
  const expected=db.account?'user-'+String(db.account.id):'key-'+createHash('sha256').update(db.key,'utf8').digest('hex')
  return expected===db.profile&&/^(?:key-[a-f0-9]{64}|user-[A-Za-z0-9_-]{1,128})$/.test(expected)?expected:null
}
export function autoContextPreference(db){
  const p=owner(db)
  if(!p)return false
  const prefs=db.contextPreferences
  // No preference means the product default; never override a recorded
  // opt-out or durable storage-fault disable. Invalid persisted data fails closed.
  if(prefs===undefined)return true
  if(!prefs||typeof prefs!=='object'||Array.isArray(prefs))return false
  if(!Object.hasOwn(prefs,p))return true
  const row=prefs[p]
  if(!row||typeof row!=='object'||Array.isArray(row))return false
  return Object.hasOwn(row,'autoCompact')?row.autoCompact===true:true
}
export function setAutoContextPreference(db,enabled){
  const p=owner(db)
  if(!p||typeof enabled!=='boolean')throw Error('上下文设置无效，请登录后操作')
  if(!db.contextPreferences||typeof db.contextPreferences!=='object'||Array.isArray(db.contextPreferences))db.contextPreferences={}
  db.contextPreferences[p]={autoCompact:enabled}
}
export function contextPolicy(db,model,{auto=false}={}){
  let fact
  if(owner(db)&&db.models?.includes(model)&&db.modelContextFacts?.scope===scope(db)&&Array.isArray(db.modelContextFacts.rows))fact=db.modelContextFacts.rows.find(row=>row.model===model)
  const gateway=sanitize(fact?.gateway),catalog=sanitize(fact?.catalog)
  const advertisedContext=gateway.context??catalog.context
  const advertisedInput=gateway.input??catalog.input
  const advertisedOutput=gateway.output??catalog.output
  const source=gateway.context?'gateway':catalog.context?'catalog':'local'
  // A smaller explicit input allowance also bounds a local-only policy.
  const limit=advertisedContext??Math.min(32768,advertisedInput!==undefined?advertisedInput+4096:32768)
  const output=Math.min(advertisedOutput??(advertisedContext?8192:4096),8192,Math.max(64,Math.floor(limit/4)))
  const input=Math.min(advertisedInput??limit-output,limit-output)
  return {limit,input,output,source,knownWindow:!!advertisedContext,advertisedInput:advertisedInput??null,advertisedOutput:advertisedOutput??null,autoCompact:!!auto&&autoContextPreference(db)}
}
export function workerContextPolicy(db,model,options){
  const {limit,input,output,source,autoCompact}=contextPolicy(db,model,options)
  return {limit,input,output,source,autoCompact}
}
