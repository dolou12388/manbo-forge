// A paid inference call is never a capability probe. Only an authenticated,
// exact model row can establish capacity. Public pricing is not a route.
import {createHash} from 'node:crypto'
import {protocolPreference,protocolStatus} from './chat-protocol.mjs'
import {contextThreshold} from './context-threshold.mjs'
import {narrowContextPolicy,validContextReceipt} from './context-overflow.mjs'
const maxTokens=2097152
export const CAPACITY_TTL=15*60000
const number=(n,min=0,max=maxTokens)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const minimum=xs=>xs.length?Math.min(...xs):undefined
const exact=(row,keys,min)=>minimum(keys.map(parts=>parts.reduce((v,k)=>v?.[k],row)).filter(v=>number(v,min)))
export function readModelLimits(row){
  const context=exact(row,[['context_length'],['context_window'],['max_context_tokens'],['max_context_length'],['limit','context'],['limits','context']],1024)
  const input=exact(row,[['max_input_tokens'],['input_token_limit'],['limit','input'],['limits','input']],256)
  const output=exact(row,[['max_output_tokens'],['max_completion_tokens'],['output_token_limit'],['limit','output'],['limits','output']],64)
  const recommended=exact(row,[['recommended_input_tokens']],256)
  return {context,input,output,...(recommended!==undefined?{recommended}:{})}
}
const keys=['context','input','output','recommended']
function sanitize(v){
  return Object.fromEntries(keys.map((k,i)=>[k,number(v?.[k],[1024,256,64,256][i])?v[k]:undefined]))
}
const identity=new WeakMap()
function keyDigest(db){
  let r=identity.get(db)
  if(!r||r.key!==db.key){r={key:db.key,digest:typeof db.key==='string'?createHash('sha256').update(db.key).digest('hex'):''};identity.set(db,r)}
  return r.digest
}
const scope=db=>JSON.stringify([db.profile,db.account?.user?.group||db.account?.group||null,keyDigest(db)])
export function contextCatalogueEligible(db,{offline=false,automated=false}={}){
  return !offline&&!automated&&!!owner(db)&&Array.isArray(db.models)&&db.models.length>0
}
export function freshContextCatalogue(db,now=Date.now(),age=CAPACITY_TTL){
  const f=db.modelContextFacts
  return !!owner(db)&&f?.schema===2&&f.scope===scope(db)&&Number.isSafeInteger(f.checkedAt)&&now>=f.checkedAt&&now-f.checkedAt<age
}
// The optional v1 contract describes the lower bound across all eligible
// routes/protocols. Missing/malformed rows do not inherit vendor metadata.
export function refreshContextCapabilities(db,data,allowed,_publicRows=[],version,now=Date.now()){
  const facts=new Map(),ids=new Set(allowed)
  for(const row of Array.isArray(data)?data:[]){
    if(!ids.has(row?.id))continue
    let cap=readModelLimits(row)
    if(version!==undefined){
      if(version!==1||!number(row.context_window,1024)||!number(row.max_input_tokens,256)||!number(row.max_output_tokens,64)||
        row.max_input_tokens>row.context_window||row.max_output_tokens>row.context_window||
        (row.recommended_input_tokens!=null&&(!number(row.recommended_input_tokens,256)||row.recommended_input_tokens>row.max_input_tokens)))cap={}
      else cap={context:row.context_window,input:row.max_input_tokens,output:row.max_output_tokens,recommended:row.recommended_input_tokens}
    }
    // Conflicting duplicates cannot promote a missing bound to a guarantee.
    const prev=facts.get(row.id)
    facts.set(row.id,prev?Object.fromEntries(keys.map(k=>[k,k==='recommended'?minimum([prev[k],cap[k]].filter(n=>number(n,256))):prev[k]!=null&&cap[k]!=null?Math.min(prev[k],cap[k]):undefined])):cap)
  }
  db.modelContextFacts={schema:2,scope:scope(db),rows:[...facts].filter(([,cap])=>keys.some(k=>cap[k]!=null)).map(([model,gateway])=>({model,gateway})),checkedAt:now}
}
// Public requests may update visual/protocol facts, not a grant's capacity or freshness.
export function refreshPublicContextCapabilities(){return false}
function owner(db){
  if(typeof db.key!=='string'||!db.key||typeof db.profile!=='string')return null
  const expected=db.account?'user-'+String(db.account.id):'key-'+keyDigest(db)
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
export const DEFAULT_WORKING_INPUT=256000
const minManual=1024, maxRows=1024
const modelOk=m=>typeof m==='string'&&m.length>0&&m.length<=256&&!/[\x00-\x1f\x7f]/.test(m)
const stamp=at=>Number.isSafeInteger(at)&&at>0&&at<=253402300799999
const plain=o=>!!o&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null)
// The key is a one-way digest of profile + group + credential + protocol + exact model.
// A renewed credential without verified grant identity safely misses rather than
// inheriting another authorization's observation. Never persist a bearer token here.
const hash=s=>createHash('sha256').update(s).digest('hex')
const tokenAnchor=db=>hash(scope(db))
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function grantAnchor(db){
 const current=tokenAnchor(db),saved=db.contextGrantLineage
 return db.account&&saved?.schema===1&&saved.binding===current&&validHash(saved.origin)?saved.origin:current
}
// This hook is private to the successful authenticated refresh exchange. A new
// login must never invoke it, even for the same account. The stored anchor is
// valid only for the exact credential currently bound to it, including on disk.
export function planContextWindowRotation(db,prior,next){
 if(!prior?.account||db.account!==prior.account||db.key!==prior.key||db.profile!==prior.profile||
    !next?.account||prior.account.id!==next.account.id||prior.profile!=='user-'+prior.account.id||
    typeof prior.key!=='string'||!prior.key.startsWith('mba_')||typeof next.key!=='string'||!next.key.startsWith('mba_'))return ()=>false
 const group=a=>a?.user?.group||a?.group||null
 const oldGroup=group(prior.account),newGroup=group(next.account)
 if(oldGroup!==newGroup)return ()=>false
 const origin=grantAnchor(db)
 let used=false
 return ()=>{
   if(used||db.key!==next.key||db.account!==next.account||db.profile!==prior.profile||group(db.account)!==oldGroup)return false
   used=true
   db.contextGrantLineage={schema:1,binding:tokenAnchor(db),origin}
   return true
 }
}
function windowKey(db,model,mode){
 if(!owner(db)||!modelOk(model)||!Array.isArray(db.models)||!db.models.includes(model)||protocolStatus(db,model,mode))return null
 return hash(JSON.stringify([grantAnchor(db),mode,model]))
}
// Reuse the same verified grant continuity and exact route identity for
// per-session controls. These values are main-process only, never UI data.
export {scope as catalogueCredentialScope,windowKey as authorizedModelRouteKey}
function readWindow(db,key){
 const store=db.contextWindowAdjustments
 if(!key||store?.schema!==1||!plain(store.rows)||!Object.hasOwn(store.rows,key))return {}
 const raw=store.rows[key]
 if(!plain(raw))return {}
 const v={}
 if(number(raw.manual,minManual))v.manual=raw.manual
 if(number(raw.input,256)&&typeof raw.exact==='boolean'&&stamp(raw.at)&&
    (raw.total===null||number(raw.total,1024))&&(raw.total===null||raw.input<raw.total)){
   v.input=raw.input;v.exact=raw.exact;v.at=raw.at;v.total=raw.total
 }
 return v
}
function writeWindow(db,key,row){
 if(!key)return false
 const store=db.contextWindowAdjustments
 if(store!==undefined&&(store?.schema!==1||!plain(store.rows)))return false
 const rows={...(store?.rows??{})}
 // Never evict another active route's lower bound to make room.
 if(!Object.hasOwn(rows,key)&&Object.keys(rows).length>=maxRows)return false
 if(Object.keys(row).length)rows[key]=row
 else delete rows[key]
 db.contextWindowAdjustments={schema:1,rows}
 return true
}
export function contextPolicy(db,model,{auto=false,now=Date.now()}={}){
  const fresh=freshContextCatalogue(db,now)
  const mode=protocolPreference(db)
  const row=fresh&&!protocolStatus(db,model,mode)&&db.models?.includes(model)&&Array.isArray(db.modelContextFacts.rows)?db.modelContextFacts.rows.find(r=>r.model===model):null
  const {context:total,input:hardInput,output:hardOutput,recommended}=sanitize(row?.gateway)
  const window=readWindow(db,windowKey(db,model,mode))
  const routeTotal=Math.min(total??maxTokens,window.total??maxTokens)
  const output=Math.min(hardOutput??(total?8192:4096),total?32768:4096,Math.max(64,Math.floor(routeTotal/4)))
  const maximumWorkingInput=Math.min(hardInput??maxTokens,routeTotal-output,window.input??maxTokens)
  const desired=window.manual??recommended??(total||hardInput?maxTokens:DEFAULT_WORKING_INPUT)
  const input=Math.min(maximumWorkingInput,desired)
  const limit=total?routeTotal:Math.max(1024,input+output)
  const observedInput=window.input!=null?Math.min(window.input,(window.total??maxTokens)-output):null
  const workingSource=observedInput!==null&&input===observedInput?'adaptive':
    window.manual!=null&&input===window.manual?'manual':
    total||hardInput!=null&&input===hardInput||recommended!=null&&input===recommended?'gateway':'default'
  return {limit,input,output,source:total?'gateway':'local',knownWindow:!!total,advertisedContext:total??null,advertisedInput:hardInput??null,
    advertisedOutput:hardOutput??null,recommendedInput:recommended??null,capacityCheckedAt:fresh?db.modelContextFacts.checkedAt:null,
    workingSource,maximumWorkingInput,manualInput:window.manual??null,observedInput,observedAt:window.at??null,observedExact:window.exact??false,
    capacityProtocol:mode,effectiveTrigger:contextThreshold(input).trigger,autoCompact:!!auto&&autoContextPreference(db)}
}
// Never let a manual preference override an observed ceiling or an authenticated
// hard bound. A reset only removes the manual preference, not the learned limit.
export function setModelWorkingInput(db,model,value){
 const key=windowKey(db,model,protocolPreference(db))
 if(!key||value!==null&&!number(value,minManual,contextPolicy(db,model).maximumWorkingInput))return false
 const row=readWindow(db,key)
 if(value===null)delete row.manual;else row.manual=value
 return writeWindow(db,key,row)
}
const recorded=new WeakSet()
// Identity alone is not durability proof. A write replaces the changed
// route's row and keeps independent route rows intact.
export function matchingRecoveryRow(db,model,worker,receipt){
 const admitted=admittedContextPolicy(db,model,worker)
 const next=admitted&&narrowContextPolicy(admitted,receipt)
 if(!next)return null
 const key=windowKey(db,model,admitted.capacityProtocol),row=readWindow(db,key)
 if(row.input!==next.input||row.manual!=null&&row.manual<next.input||
    row.total!=null&&(next.input+next.output>row.total||next.output>Math.floor(row.total/4)))return null
 return db.contextWindowAdjustments.rows[key]
}
export function recordContextRejection(db,model,worker,receipt,now=Date.now()){
 const admitted=admittedContextPolicy(db,model,worker)
 if(!admitted||recorded.has(worker)||!stamp(now)||!validContextReceipt(receipt))return false
 const next=narrowContextPolicy(admitted,receipt)
 if(!next)return false
 const key=windowKey(db,model,admitted.capacityProtocol),row=readWindow(db,key)
 const lower=Math.min(row.input??maxTokens,next.input)
 const total=Math.min(row.total??maxTokens,receipt.maxContext??maxTokens)
 const storedTotal=row.total!=null||receipt.maxContext!==null?total:null
 // Concurrent jobs contribute minima, never compound the same rejected budget.
 // Preserve the earlier semantics/receipt if a stale result cannot improve it.
 if(lower===row.input&&storedTotal===row.total)return false
 const exact=next.input===lower?next.exact:row.exact
 const updated={...row,input:lower,total:storedTotal,at:Math.max(row.at??0,now),exact}
 if(updated.manual!=null&&updated.manual>lower)updated.manual=lower>=minManual?lower:undefined
 if(updated.manual===undefined)delete updated.manual
 if(!writeWindow(db,key,updated))return false
 recorded.add(worker)
 return true
}
// Keep the grant's metadata for the exact running job, never in worker IPC or
// its binding identity. A clock tick/refresh must not shrink an in-flight run.
const admissions=new WeakMap()
export function admittedContextPolicy(db,model,worker){
  const entry=worker&&admissions.get(worker)
  return entry&&owner(db)&&db.models?.includes(model)&&entry.model===model&&entry.scope===scope(db)&&entry.policy.capacityProtocol===protocolPreference(db)?entry.policy:null
}
export function workerContextPolicy(db,model,options){
  const policy=contextPolicy(db,model,options)
  const {limit,input,output,source,autoCompact,capacityProtocol}=policy
  const worker={limit,input,output,source,autoCompact,capacityProtocol}
  admissions.set(worker,{model,scope:scope(db),policy})
  return worker
}
