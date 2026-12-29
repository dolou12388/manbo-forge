import {protocolPreference} from './chat-protocol.mjs'
import {CAPACITY_TTL,authorizedModelRouteKey,catalogueCredentialScope} from './context-policy.mjs'
import {REASONING_EFFORTS,isReasoningEffort} from '../../src/reasoning-effort.mjs'

const plain=o=>!!o&&typeof o==='object'&&(Object.getPrototypeOf(o)===null||Object.getPrototypeOf(o)===Object.prototype)
function protocolLevels(value){
  if(!Array.isArray(value)||value.length>REASONING_EFFORTS.length||new Set(value).size!==value.length||!value.every(isReasoningEffort))return null
  return REASONING_EFFORTS.filter(v=>value.includes(v))
}
// Only the host's authenticated /v1/models response may call this.
// Version 1 asserts that the advertised levels work across every eligible
// backend route for this grant, exact model and protocol. Public pricing,
// model names and generic OpenAI protocol support are not such assertions.
export function refreshReasoningCatalogue(db,data,allowed,version,now=Date.now()){
  const rows=Object.create(null),seen=new Set(),ids=new Set(allowed)
  if(version===1&&Array.isArray(data)&&data.length<=4096){
    for(const row of data){
      const id=row?.id
      if(typeof id!=='string'||id.length>256||!ids.has(id))continue
      if(seen.has(id)){rows[id]={chat:null,responses:null};continue}
      seen.add(id)
      if(!Object.hasOwn(row,'reasoning_efforts'))continue
      if(!plain(row.reasoning_efforts)){rows[id]={chat:null,responses:null};continue}
      const p=Object.create(null)
      for(const mode of ['chat','responses']){
        if(Object.hasOwn(row.reasoning_efforts,mode))p[mode]=protocolLevels(row.reasoning_efforts[mode])
      }
      if(Object.keys(p).length)rows[id]=p
    }
  }
  db.modelReasoningFacts={schema:1,scope:catalogueCredentialScope(db),checkedAt:now,rows,invalid:version!==undefined&&version!==1||!Array.isArray(data)||data.length>4096}
}
export function denyReasoningCatalogue(db){db.modelReasoningFacts={schema:1,scope:catalogueCredentialScope(db),denied:true}}
export function freshReasoningCatalogue(db,now=Date.now(),age=CAPACITY_TTL){
  const f=db.modelReasoningFacts
  return !!db.key&&f?.schema===1&&f.scope===catalogueCredentialScope(db)&&plain(f.rows)&&
    Number.isSafeInteger(f.checkedAt)&&now>=f.checkedAt&&now-f.checkedAt<age
}
export function reasoningRoute(db,model,now=Date.now()){
  const protocol=protocolPreference(db),key=authorizedModelRouteKey(db,model,protocol)
  const f=db.modelReasoningFacts
  const fail=()=>({key,protocol,levels:[],source:'unavailable'})
  if(!key)return fail()
  const current=f?.scope===catalogueCredentialScope(db)?f:null
  if(current&&(current.denied||current.invalid||current.schema!==1||!plain(current.rows)))return fail()
  const fact=current&&Object.hasOwn(current.rows,model)?current.rows[model]:null
  if(fact!==null&&(!plain(fact)||Object.hasOwn(fact,protocol))){
    if(!plain(fact)||!freshReasoningCatalogue(db,now))return fail()
    const levels=protocolLevels(fact[protocol]);if(levels===null)return fail()
    return {key,protocol,levels,source:'catalogue'}
  }
  // These are standard Chat request values, NOT model capability claims.
  // The gateway may convert or reject them. Never probe, switch, or retry.
  return protocol==='chat'?{key,protocol,levels:[...REASONING_EFFORTS],source:'standard'}:fail()
}
