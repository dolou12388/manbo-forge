import {isSystemSkill} from './system-skills.mjs'
import fs from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {permissionScope} from './permission-policy.mjs'
import {keyProfile} from './runtime-state.mjs'
import {eligibleSkills,skillPrefs,guidanceLimits} from './guidance-runtime.mjs'
import {visible} from './mcp-config.mjs'
import {browseWorkspaceReferences,referencePath} from './workspace-search.mjs'

export const REFERENCE_LIMITS=Object.freeze({selected:8,items:60,query:160,tokenMs:30*60*1000,cache:1200,contextBytes:8192})
const L=REFERENCE_LIMITS,uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x)
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const keys=(x,allowed)=>record(x)&&Object.keys(x).every(k=>allowed.includes(k))
const visibleText=x=>typeof x==='string'&&!/[\p{Cc}\p{Cf}]/u.test(x)
const fail=(message='引用已失效，请重新选择')=>{throw Error(message)}
const secretShape=/-----BEGIN .*PRIVATE KEY|(?:sk-(?:proj-)?[\w-]{12,}|mba_[a-f0-9]{40,}|gh[pousr]_[\w]{24,}|github_pat_[\w]{32,}|Bearer[\s_-]+[\w.-]{12,})/i
const normalize=x=>x.normalize('NFKC')
function matcher(secrets){
  const denied=[]
  for(const value of secrets||[]){
    if(typeof value!=='string'||!value||value.length<6)continue
    for(const s of [value,normalize(value),encodeURIComponent(value),JSON.stringify(value).slice(1,-1)])if(s&&!denied.includes(s))denied.push(s.toLowerCase())
  }
  return text=>{
    if(!visibleText(text)||secretShape.test(text))return false
    const variants=[text,normalize(text)]
    try{variants.push(decodeURIComponent(text))}catch{}
    return !variants.some(v=>denied.some(s=>v.toLowerCase().includes(s))||secretShape.test(v))
  }
}
// Only an active, exact authenticated local session can browse. A workspace is
// subject to the same narrow canonical-project check as project memory; the
// empty/rootless scope still permits explicitly enabled global commands.
export function referenceScope(db,session,workspaceAllowed){
  if(typeof db?.key!=='string'||!db.key||!session||db.active!==session.id||
    !Array.isArray(db.sessions)||db.sessions.filter(x=>x?.id===session.id).length!==1||!db.sessions.includes(session)||
    session.archived||session.recovery?.length)return null
  const owner=db.account?'user-'+db.account.id:keyProfile(db.key)
  if(owner!==db.profile||!(/^(?:key-[a-f0-9]{64}|user-[1-9]\d{0,15})$/.test(owner)))return null
  if(session.root||session.projectId){
    if(!workspaceAllowed)return null
    const checked=permissionScope(db,session)
    if(!checked)return null
    try{
      const stat=fs.lstatSync(checked.root)
      return {key:JSON.stringify([owner,session.id,session.projectId,session.root,session.model,stat.dev,stat.ino]),root:checked.root}
    }catch{return null}
  }
  return {key:JSON.stringify([owner,session.id,null,'',session.model]),root:''}
}
export function referencePayload(value){
  // Strip only the explicit token list, leaving all existing attachment/schema
  // validation intact. An arbitrary renderer object can never inject a path.
  if(!record(value)||!Object.hasOwn(value,'referenceTokens'))return {value,tokens:[]}
  const {referenceTokens,...rest}=value
  if(!Array.isArray(referenceTokens)||referenceTokens.length>L.selected||!referenceTokens.every(uuid)||new Set(referenceTokens).size!==referenceTokens.length)
    fail('引用列表无效')
  return {value:rest,tokens:referenceTokens}
}
export function checkReferenceSend(type,text,tokens){
  if(!tokens.length)return
  if(type!=='send')fail('请移除引用或关闭子代理后发送')
  if(/^\s*\/(?:github|search|bing|baidu|ddg)(?:\s|$)/i.test(String(text??'')))fail('搜索命令不能携带项目或工具引用，请先移除引用')
}
const fingerprint=ref=>createHash('sha256').update(JSON.stringify(ref)).digest('hex')
export function commandReferences({catalog,session,mcp,db,runtimeScope,secrets}){
  const permitted=matcher(secrets),out=[]
  for(const skill of eligibleSkills(catalog||{skills:[]},skillPrefs(session))){
    if(!permitted(skill.id)||!permitted(skill.name))continue
    if(isSystemSkill(skill)){
      out.push({kind:'skill',label:skill.name,detail:skill.id,id:skill.id,identity:skill.id});continue
    }
    if(!['project','global'].includes(skill.source)||typeof skill.id!=='string'||!/^(?:project|global):[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.id)||
      skill.id!==skill.source+':'+skill.name||!skill._ref||(!session.root&&skill.source==='project'))continue
    out.push({kind:'skill',label:skill.name,detail:skill.id,id:skill.id,identity:fingerprint(skill._ref)})
  }
  if(mcp?.scope===runtimeScope){
    const configs=visible(db,session)
    for(const [id,link] of mcp.links){
      const current=configs.filter(c=>c.id===id)
      if(current.length!==1||link.config!==current[0]||!uuid(id)||!permitted(link.config.name))continue
      for(const t of link.tools||[]){
        if(!link.enabled?.has(t.name)||typeof t.name!=='string'||!/^[\w.-]{1,100}$/.test(t.name)||!permitted(t.name))continue
        out.push({kind:'mcp',label:t.name,detail:link.config.name,server:id,tool:t.name,identity:link})
      }
    }
  }
  return out
}
const modelItem=x=>x.kind==='file'||x.kind==='folder'?{kind:x.kind,path:x.relative}:x.kind==='skill'?{kind:x.kind,id:x.id}:{kind:'mcp',server:x.server,tool:x.tool}
const itemKey=x=>JSON.stringify(modelItem(x))
const sameItem=(a,b)=>itemKey(a)===itemKey(b)&&a.identity===b.identity&&a.dev===b.dev&&a.ino===b.ino
const publicItem=x=>({kind:x.kind,label:x.label,detail:x.detail})
function workspaceItem(x){return {...x,label:x.relative.split('/').at(-1),detail:x.relative}}

export class ComposerReferences{
  #scope=null
  #tokens=new Map()
  #index=new Map()
  #request=null
  reconcile(scope){
    if(this.#scope?.key===scope?.key)return
    this.#request?.controller.abort()
    this.#request=null;this.#tokens.clear();this.#index.clear();this.#scope=scope
  }
  cancel(scope,payload){
    if(!keys(payload,['requestId'])||!validRequestId(payload.requestId))fail('引用请求无效')
    if(scope&&scope.key===this.#scope?.key&&payload.requestId===this.#request?.id)this.#request.controller.abort()
    return {requestId:payload.requestId,cancelled:true}
  }
  #remove(token){
    const prior=this.#tokens.get(token)
    if(prior){this.#tokens.delete(token);if(this.#index.get(itemKey(prior.item))===token)this.#index.delete(itemKey(prior.item))}
  }
  #prune(now){
    for(const [token,x] of this.#tokens)if(x.expires<=now)this.#remove(token)
    while(this.#tokens.size>=L.cache)this.#remove(this.#tokens.keys().next().value)
  }
  #remember(item,now){
    this.#prune(now)
    const key=itemKey(item),priorToken=this.#index.get(key),prior=this.#tokens.get(priorToken)
    if(prior&&sameItem(prior.item,item)){
      this.#tokens.delete(priorToken);this.#tokens.set(priorToken,{item,expires:now+L.tokenMs})
      return priorToken
    }
    this.#remove(priorToken)
    const token=randomUUID();this.#tokens.set(token,{item,expires:now+L.tokenMs});this.#index.set(key,token)
    return token
  }
  #get(token,now){
    if(!uuid(token))fail()
    const row=this.#tokens.get(token)
    if(!row||row.expires<=now)fail()
    return row.item
  }
  consume(tokens){for(const token of tokens)this.#remove(token)}
  #checkedPath(scope,item,allowed,signal){
    if(!scope.root||!allowed(item.relative))fail()
    try{
      const current=referencePath(scope.root,item.relative,item.kind==='folder'?'directory':'file',signal).item
      if(current.stat.dev!==item.dev||current.stat.ino!==item.ino||current.relative!==item.relative)fail()
      return workspaceItem({...item,relative:current.relative})
    }catch{fail()}
  }
  async query(scope,payload,{commands=()=>[],secrets=[],current=()=>scope,now=()=>Date.now()}={}){
    if(!scope||!keys(payload,['requestId','kind','query','parentToken'])||!validRequestId(payload.requestId)||
      !['workspace','commands'].includes(payload.kind)||!visibleText(payload.query)||payload.query.length>L.query||
      (payload.parentToken!==undefined&&(!uuid(payload.parentToken)||payload.kind!=='workspace')))fail('引用查询无效')
    this.reconcile(scope)
    this.#request?.controller.abort()
    const requested=this.#request={id:payload.requestId,controller:new AbortController()}
    // Cancel only the prior live query, not tokens the person selected.
    const allowed=matcher(secrets)
    try{
      let result
      if(!allowed(payload.query))return {requestId:payload.requestId,items:[],truncated:false}
      if(payload.kind==='commands'){
        const q=payload.query.trim().toLowerCase(),matches=commands().filter(x=>allowed(x.label)&&allowed(x.detail)&&(!q||x.label.toLowerCase().includes(q)||x.detail.toLowerCase().includes(q)))
        result={items:matches.slice(0,L.items),truncated:matches.length>L.items}
        // Yield so cancelled or switched sessions cannot receive stale results.
        await new Promise(ok=>setImmediate(ok))
      }else{
        if(!scope.root)return {requestId:payload.requestId,items:[],truncated:false}
        let parent='.'
        if(payload.parentToken){
          const item=this.#get(payload.parentToken,now())
          if(item.kind!=='folder')fail()
          parent=this.#checkedPath(scope,item,allowed,requested.controller.signal).relative
        }
        result=await browseWorkspaceReferences(scope.root,{query:payload.query,parent,accept:allowed},requested.controller.signal)
        result.items=result.items.map(workspaceItem)
      }
      const fresh=current()
      if(requested.controller.signal.aborted||this.#request!==requested||!fresh||fresh.key!==scope.key||this.#scope?.key!==scope.key)fail('引用查询已取消')
      const items=[];let bytes=0,truncated=result.truncated
      for(const item of result.items){
        if(!allowed(item.label)||!allowed(item.detail))continue
        const view=publicItem(item),size=Buffer.byteLength(JSON.stringify(view))+64
        if(items.length>=L.items||bytes+size>32000){truncated=true;break}
        bytes+=size;items.push({...view,token:this.#remember(item,now())})
      }
      return {requestId:payload.requestId,items,truncated}
    }finally{if(this.#request===requested)this.#request=null}
  }
  resolve(scope,tokens,{commands=()=>[],secrets=[],session,now=Date.now()}={}){
    if(!tokens.length)return null
    if(!scope||scope.key!==this.#scope?.key||tokens.length>L.selected)fail()
    const allowed=matcher(secrets),selected=[],used=new Set()
    const references=tokens.map(t=>this.#get(t,now))
    const current=references.some(x=>x.kind==='mcp'||x.kind==='skill')?commands():[]
    for(const item of references){
      let valid
      if(item.kind==='file'||item.kind==='folder')valid=this.#checkedPath(scope,item,allowed)
      else{
        const matches=current.filter(x=>sameItem(x,item))
        if(matches.length!==1)fail()
        valid=matches[0]
      }
      if(!allowed(valid.label)||!allowed(valid.detail)||used.has(itemKey(valid)))fail()
      used.add(itemKey(valid));selected.push(valid)
    }
    const skills=selected.filter(x=>x.kind==='skill').map(x=>x.id)
    if(new Set([...skillPrefs(session).selected,...skills]).size>guidanceLimits.manual)fail('手动选择与引用合计每轮最多 3 项技能')
    const context='MANBO_USER_REFERENCES_V1\n'+JSON.stringify(selected.map(modelItem))
    if(Buffer.byteLength(context)>L.contextBytes)fail('本轮引用信息过多，请减少引用')
    return {context,views:selected.map(publicItem),skills}
  }
}
const validRequestId=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&/^[a-zA-Z0-9_.:-]+$/.test(x)
