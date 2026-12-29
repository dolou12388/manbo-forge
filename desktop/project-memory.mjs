// Explicit, local project memory. The main process owns canonical workspace
// validation and encrypted durable writes. No model, IO, history harvesting,
// attachment access, global instructions or autonomous learning in this module.
import {createHash,randomUUID} from 'node:crypto'
import {projectFor} from './project-state.mjs'

export const PROJECT_MEMORY_LIMITS=Object.freeze({entries:100,title:80,content:1200,query:4096,queryBytes:8192,contextBytes:4000,results:6,projects:256})
export const PROJECT_MEMORY_MARKER='MANBO_PROJECT_MEMORY_V1'
const L=PROJECT_MEMORY_LIMITS
const control=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const bodyControl=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const reserved=new Set(['__proto__','prototype','constructor'])
const kinds=new Set(['fact','decision','todo'])
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const id=x=>typeof x==='string'&&x.length>0&&x.length<=128&&x.trim()===x&&!control.test(x)&&!reserved.has(x)
const ownerId=x=>typeof x==='string'&&/^(?:key-[a-f0-9]{64}|user-[1-9]\d{0,15})$/.test(x)
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300799999
const revision=x=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER-2
const rootOk=x=>typeof x==='string'&&x.length<=4096&&/^[A-Za-z]:[\\/]/.test(x)&&!control.test(x)&&!x.slice(3).split(/[\\/]/).some(p=>p==='.'||p==='..')
const invalid=()=>{throw Error('项目记忆数据无效，请重新核对')}
const forbidden=()=>{throw Error('项目记忆不能包含密钥、访问凭据、私钥、绝对路径或其他敏感材料；请改用脱敏描述和项目相对路径')}
function currentOwner(db){
  if(typeof db?.key!=='string'||!db.key||!ownerId(db.profile))return null
  if(db.account&&(!Number.isSafeInteger(db.account.id)||db.account.id<=0))return null
  const p=db.account?'user-'+db.account.id:'key-'+createHash('sha256').update(db.key,'utf8').digest('hex')
  return p===db.profile?p:null
}
function projectScope(db,session){
  const owner=currentOwner(db)
  if(!owner||!session||!id(session.id)||!Array.isArray(db.sessions)||db.sessions.filter(s=>s?.id===session.id).length!==1||!db.sessions.includes(session)||session.archived===true||session.recovery?.length||!id(session.projectId)||!rootOk(session.root))return null
  const project=projectFor(db,session)
  if(!project||project.archived===true||project.id!==session.projectId||project.root!==session.root)return null
  return {owner,projectId:project.id,root:project.root}
}
function ownBucket(db,scope){
  const b=db.projectMemory
  if(!record(b)||!Object.hasOwn(b,scope.owner))return null
  const projects=b[scope.owner]
  if(!record(projects)||!Object.hasOwn(projects,scope.projectId))return null
  return projects[scope.projectId]
}
const emptyBucket=scope=>({schema:1,root:scope.root,enabled:false,revision:0,entries:[]})
function validBucket(bucket,scope){
  return record(bucket)&&bucket.schema===1&&bucket.root===scope.root&&rootOk(bucket.root)&&typeof bucket.enabled==='boolean'&&revision(bucket.revision)&&Array.isArray(bucket.entries)&&bucket.entries.length<=L.entries
}
function checkKeys(value,allowed){
  if(!record(value)||Object.keys(value).some(k=>!allowed.includes(k)))invalid()
}

// Reject known credentials in their direct/escaped encodings at both save and
// retrieval. Generic detection is deliberately conservative; local encryption
// and explicit user review are still required, not a claim of perfect DLP.
function textVariants(text){
  const output=new Set([text])
  let value=text
  for(let i=0;i<2;i++){
    value=value.replace(/(?:%[0-9a-f]{2})+/gi,m=>{try{return decodeURIComponent(m)}catch{return m}})
    output.add(value)
  }
  for(const x of [...output]){
    const n=x.normalize('NFKC');output.add(n);output.add(n.replace(/\p{Cf}/gu,''))
    output.add(n.replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi,(_m,u,v)=>String.fromCharCode(parseInt(u||v,16))))
  }
  return [...output]
}
function secretVariants(secrets){
  if(!Array.isArray(secrets))invalid()
  const set=new Set()
  for(const secret of secrets){
    if(typeof secret!=='string'||!secret.length)continue
    set.add(secret);set.add(secret.normalize('NFKC'));set.add(JSON.stringify(secret).slice(1,-1))
    try{
      set.add(encodeURIComponent(secret));set.add(new URLSearchParams([['x',secret]]).toString().slice(2))
    }catch{}
    if(secret.length>=8){
      set.add(Buffer.from(secret).toString('base64'));set.add(Buffer.from(secret).toString('base64url'))
    }
  }
  return [...set].filter(Boolean)
}
const credentials=[
  /-----BEGIN\s+(?:[A-Z0-9]+\s+)*PRIVATE KEY-----/i,
  /\b(?:ssh-rsa|ssh-ed25519)\s+[A-Za-z0-9+\/=]{40,}/,
  /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|mba_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|hf_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{25,}|AKIA[A-Z0-9]{16})\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /\b(?:bearer|basic)\s+[A-Za-z0-9+/_=.-]{8,}/i,
  /(?:["']?(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|private[-_ ]?key|authorization|password|passwd|pwd|secret|cookie|session[-_ ]?token|token|set-cookie|sessionid)["']?\s*[:=]\s*["']?\S+|(?:密钥|密码|访问令牌|刷新令牌|访问凭证)\s*[:=：]\s*\S+)/i,
  /[a-z][a-z0-9+.-]*:\/\/[^\s/?#@]+:[^\s/?#@]+@/i,
  /[?&](?:token|access_token|refresh_token|api_key|key|sig|signature|password|secret)=[^&#\s]+/i,
  /\b[A-Za-z]:[\\/]/, /(?:^|[\s"'(`])\\\\[^\s\\/]+[\\/]/, /\bfile:\/\//i,
  /(?:^|[\s"'(\x60=:：])\/(?!\/)[\p{L}\p{N}_.~-]/u,
  /(?:^|[\s"'(`=:：])~[\\/]|%\s*(?:APPDATA|LOCALAPPDATA|USERPROFILE|TEMP|TMP)\s*%|\$(?:\{)?(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)\b/i,
  /(?:^|[\\/])\.(?:ssh|gnupg|aws)(?:[\\/]|$)|(?:^|[\\/])(?:id_rsa|id_ed25519|credentials\.json|\.env)(?:\b|$)/i,
  /data:(?:image|application)\/[^;\s]+;base64,/i
]
export function projectMemoryTextSafe(text,secrets=[]){
  if(typeof text!=='string'||text.includes(PROJECT_MEMORY_MARKER)||bodyControl.test(text))return false
  let known
  try{known=secretVariants(secrets)}catch{return false}
  for(const v of textVariants(text)){
    if(v.includes(PROJECT_MEMORY_MARKER)||bodyControl.test(v)||known.some(s=>v.includes(s))||credentials.some(rx=>rx.test(v)))return false
  }
  return true
}
function checkedText(kind,title,content,secrets){
  if(!kinds.has(kind)||typeof title!=='string'||!title.trim()||title.length>L.title||control.test(title)||typeof content!=='string'||!content.trim()||content.length>L.content||bodyControl.test(content))invalid()
  if(!projectMemoryTextSafe(title,secrets)||!projectMemoryTextSafe(content,secrets))forbidden()
  return {kind,title:title.trim(),content:content.trim()}
}
function sourceShape(value){
  if(value===undefined)return {type:'manual'}
  if(!record(value))invalid()
  if(value.type==='manual'){checkKeys(value,['type']);return {type:'manual'}}
  checkKeys(value,['type','sessionId','turnId'])
  if(value.type!=='session'||!id(value.sessionId)||!id(value.turnId))invalid()
  return {type:'session',sessionId:value.sessionId,turnId:value.turnId}
}
function sourceChecker(db,scope,sources){
  // Index only explicitly referenced turns, at most 100; never build or
  // retain a catalogue of historic messages. Each source session is scanned
  // once per view/admission and only role/turn/outcome metadata is examined.
  const requested=new Map(),checked=new Map()
  for(const source of sources){
    if(source?.type!=='session'||!id(source.sessionId)||!id(source.turnId))continue
    let turns=requested.get(source.sessionId)
    if(!turns){turns=new Set();requested.set(source.sessionId,turns)}
    turns.add(source.turnId)
  }
  return source=>{
    if(source.type==='manual')return true
    if(source.type!=='session'||!Array.isArray(db.sessions)||!requested.get(source.sessionId)?.has(source.turnId))return false
    if(!checked.has(source.sessionId)){
      const results=new Set();checked.set(source.sessionId,results)
      const matches=db.sessions.filter(s=>s?.id===source.sessionId)
      if(matches.length!==1)return false
      const session=matches[0],sourceProject=projectFor(db,session)
      // Archiving a completed source chat organizes history; it is not a
      // revocation of the user's explicit project-memory record. Only the
      // active retrieval/mutation target must itself remain unarchived.
      if(currentOwner(db)!==scope.owner||session.recovery?.length||session.projectId!==scope.projectId||session.root!==scope.root||
        !sourceProject||sourceProject.archived===true||sourceProject.id!==scope.projectId||sourceProject.root!==scope.root||!Array.isArray(session.messages))return false
      const positions=new Map(),turns=requested.get(source.sessionId)
      for(let i=0;i<session.messages.length;i++){
        const turn=session.messages[i]?.turnId
        if(!turns.has(turn))continue
        let p=positions.get(turn)
        if(!p){p=[];positions.set(turn,p)}
        if(p.length<3)p.push(i) // 3+ is ambiguous; don't accumulate it
      }
      for(const [turn,p] of positions){
        if(p.length!==2||p[1]!==p[0]+1)continue
        const first=session.messages[p[0]],last=session.messages[p[1]]
        if(first.role==='user'&&last.role==='assistant'&&last.runState==='succeeded'&&(!last.scheduleOutcome||last.scheduleOutcome==='succeeded'))results.add(turn)
      }
    }
    return checked.get(source.sessionId).has(source.turnId)
  }
}
const sourceValid=(db,scope,source)=>sourceChecker(db,scope,[source])(source)
function storedEntry(raw,secrets){
  if(!record(raw)||!uuid(raw.id)||!stamp(raw.createdAt)||!stamp(raw.updatedAt)||raw.updatedAt<raw.createdAt||!record(raw.source))invalid()
  const source=sourceShape(raw.source)
  if(source.type==='session'&&(!projectMemoryTextSafe(source.sessionId,secrets)||!projectMemoryTextSafe(source.turnId,secrets)))forbidden()
  return {id:raw.id,...checkedText(raw.kind,raw.title,raw.content,secrets),source,createdAt:raw.createdAt,updatedAt:raw.updatedAt}
}
function normalizeBucket(raw,secrets){
  if(!record(raw)||!rootOk(raw.root))return null
  let repair=raw.schema!==1||typeof raw.enabled!=='boolean'||!revision(raw.revision)||!Array.isArray(raw.entries)||raw.entries.length>L.entries
  const list=Array.isArray(raw.entries)?raw.entries.slice(0,L.entries):[],counts=new Map()
  for(const x of list)if(uuid(x?.id))counts.set(x.id,(counts.get(x.id)||0)+1)
  const entries=[]
  for(const x of list){
    try{const entry=storedEntry(x,secrets);if(counts.get(entry.id)!==1)invalid();entries.push(entry)}catch{repair=true}
  }
  const rev=revision(raw.revision)?raw.revision:0
  return {schema:1,root:raw.root,enabled:!repair&&raw.enabled===true,revision:repair?Math.min(Number.MAX_SAFE_INTEGER-3,rev+1):rev,entries}
}
export function normalizeProjectMemory(db,secrets=[]){
  const prior=db.projectMemory,next=Object.create(null),owner=currentOwner(db)
  if(record(prior))for(const [p,projects] of Object.entries(prior)){
    if(!ownerId(p)||!record(projects))continue
    const all=Object.create(null),rows=Object.entries(projects).filter(([projectId])=>id(projectId))
    const overflow=rows.length>L.projects
    for(const [projectId,raw] of rows.slice(0,L.projects)){
      const bucket=normalizeBucket(raw,secrets);if(!bucket)continue
      // A root change does not import the old note set into the new project.
      // Preserve the encrypted old-root bucket, but disable any automatic use.
      const currentProject=p===owner&&Array.isArray(db.projects)?db.projects.find(x=>x?.id===projectId):null
      if(bucket.enabled&&(overflow||currentProject&&currentProject.root!==bucket.root)){
        bucket.enabled=false;bucket.revision=Math.min(Number.MAX_SAFE_INTEGER-3,bucket.revision+1)
      }
      all[projectId]=bucket
    }
    next[p]=all
  }
  const changed=JSON.stringify(prior)!==JSON.stringify(next)
  if(changed)db.projectMemory=next
  return changed
}
function unavailable(){return {available:false,enabled:false,revision:0,entries:[]}}
// Only explicit user notes from recent completed turns become local drafts.
// No assistant text, tool output or inferred permission is harvested.
export function memorySuggestions(session,view,secrets=[]){
  if(!view?.available||!view.enabled||view.storageFault||!session?.projectId||session.archived||session.recovery?.length||!Array.isArray(session.messages)||view.entries.length>=L.entries)return []
  const seen=new Set(view.entries.map(e=>e.content)),items=[]
  const messages=session.messages
  for(let i=messages.length-1;i>=Math.max(1,messages.length-20)&&items.length<3;i--){
    const m=messages[i],u=messages[i-1]
    if(m?.role!=='assistant'||m.runState!=='succeeded'||m.localGuidance||m.scheduledTaskId||m.backgroundEventId||m.backgroundTeamId||m.researchTaskId||
      u?.role!=='user'||!id(u.turnId)||u.turnId!==m.turnId||typeof u.text!=='string'||u.text.length>1200||u.attachments?.length||u.documents?.length||u.references?.length||u.reply)continue
    const match=/^(项目约定|项目决策|决定|决策|待办|TODO|请记住|记住)[：:]\s*([^\r\n]{4,240})$/iu.exec(u.text.trim())
    if(!match||!projectMemoryTextSafe(u.text,secrets))continue
    const content=match[2].trim()
    if(content.length<4||seen.has(content)||/[?？]|授权|免审批|自动批准|完整访问|跳过审批|bypass|permission/i.test(content))continue
    const kind=/^(待办|TODO)$/i.test(match[1])?'todo':'decision'
    const title=Array.from(content).slice(0,26).join('')
    if(control.test(title))continue
    items.push({kind,title,content,source:{type:'session',sessionId:session.id,turnId:u.turnId}})
    seen.add(content)
  }
  return items
}
export function projectMemoryView(db,session,secrets=[]){
  const scope=projectScope(db,session)
  if(!scope)return unavailable()
  const raw=ownBucket(db,scope)
  if(raw===null)return {available:true,enabled:false,revision:0,entries:[]}
  if(!validBucket(raw,scope))return unavailable()
  const entries=[],used=new Set(),validSource=sourceChecker(db,scope,raw.entries.map(x=>x?.source))
  for(const line of raw.entries)try{
    const x=storedEntry(line,secrets)
    if(used.has(x.id))continue;used.add(x.id)
    const allowed=validSource(x.source)
    // An invalid reference may name a foreign or removed conversation. Do not
    // expose its opaque IDs; user may explicitly re-label it as a manual note.
    entries.push({...x,source:allowed?x.source:{type:'session'},sourceValid:allowed})
  }catch{}
  entries.sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id))
  return {available:true,enabled:raw.enabled&&entries.length===raw.entries.length,revision:raw.revision,entries}
}
function currentRevision(raw,value){
  if(!revision(value?.revision)||value.revision!==raw.revision)throw Error('项目记忆已更新，请刷新后重试')
  if(raw.revision>=Number.MAX_SAFE_INTEGER-4)throw Error('项目记忆版本超限，请重新创建项目')
}
function commit(db,scope,bucket){
  if(!record(db.projectMemory))db.projectMemory=Object.create(null)
  if(!Object.hasOwn(db.projectMemory,scope.owner))db.projectMemory[scope.owner]=Object.create(null)
  const owner=db.projectMemory[scope.owner]
  if(!record(owner))invalid()
  if(!Object.hasOwn(owner,scope.projectId)&&Object.keys(owner).length>=L.projects)throw Error('该账号的项目记忆数量已达上限')
  owner[scope.projectId]=bucket
}
export function mutateProjectMemory(db,session,action,value,secrets=[],now=Date.now()){
  if(!stamp(now))invalid()
  const scope=projectScope(db,session);if(!scope)throw Error('当前会话没有可用的项目记忆范围')
  const existing=ownBucket(db,scope),raw=existing===null?emptyBucket(scope):existing
  if(!validBucket(raw,scope))throw Error('项目记忆根目录或存储版本不匹配，旧数据未迁移')
  currentRevision(raw,value)
  const next={...raw,entries:[...raw.entries]}
  if(action==='memoryEnable'){
    checkKeys(value,['enabled','revision'])
    if(typeof value.enabled!=='boolean')invalid()
    if(value.enabled){
      // Do not silently enable a corrupted or credential-bearing legacy
      // entry set. Source references may expire; those are skipped at use.
      const ids=new Set()
      for(const x of raw.entries){const entry=storedEntry(x,secrets);if(ids.has(entry.id))invalid();ids.add(entry.id)}
    }
    if(next.enabled===value.enabled)return projectMemoryView(db,session,secrets)
    next.enabled=value.enabled
  }else if(action==='memorySave'){
    checkKeys(value,['id','kind','title','content','source','revision'])
    const fields=checkedText(value.kind,value.title,value.content,secrets)
    let previous,index=-1
    if(value.id!==undefined&&value.id!==null&&value.id!==''){
      if(!uuid(value.id))invalid()
      const matches=raw.entries.map((x,i)=>x?.id===value.id?i:-1).filter(i=>i>=0)
      if(matches.length!==1)throw Error('项目记忆不存在或标识无效')
      index=matches[0];previous=raw.entries[index]
    }else if(raw.entries.length>=L.entries)throw Error('每个项目最多保存 100 条记忆')
    const source=sourceShape(value.source===undefined&&previous?previous.source:value.source)
    if(source.type==='session'&&(!projectMemoryTextSafe(source.sessionId,secrets)||!projectMemoryTextSafe(source.turnId,secrets)))forbidden()
    if(!sourceValid(db,scope,source))throw Error('来源不是当前项目内可验证的已完成会话记录，请改为手动来源或重新选择')
    const entry={id:previous?.id||randomUUID(),...fields,source,createdAt:previous?.createdAt??now,updatedAt:Math.max(now,(previous?.updatedAt??now-1)+1)}
    if(!stamp(entry.createdAt)||!stamp(entry.updatedAt)||entry.updatedAt<entry.createdAt)invalid()
    if(index<0)next.entries.push(entry);else next.entries[index]=entry
  }else if(action==='memoryRemove'){
    checkKeys(value,['id','revision']);if(!uuid(value.id))invalid()
    const matches=raw.entries.filter(x=>x?.id===value.id);if(matches.length!==1)throw Error('项目记忆不存在或标识无效')
    next.entries=next.entries.filter(x=>x.id!==value.id)
  }else throw Error('未知的项目记忆操作')
  next.revision++
  commit(db,scope,next)
  return projectMemoryView(db,session,secrets)
}

// No embeddings, vector store, provider or live search. Rank exact, bounded
// lexical matches: non-generic whole words and Han bigrams, with title
// matches stronger than body matches. Ties: more matched terms, update time,
// then opaque ID. Empty/unrelated prompts produce no injected context.
const stops=new Set(('the a an and or not is are be of to for in on that this these those with from then your you me my i can could would should how what which please help use using make project task memory note fact todo decision run now about here there some any new show tell change update need have all was were into it if as at by do done just let get '+
'项目 任务 记忆 现在 可以 这个 那个 进行 怎么 什么 一下 需要 请看 请问 使用 修改 更新 查看 帮我 我们 相关 内容 这里 已经 继续 完成 是否 进行 这个 那些 如何 请帮').split(/\s+/))
function terms(text,max=Infinity){
  const norm=text.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase()
  const values=new Set(),push=t=>{if(t.length>=2&&t.length<=80&&!stops.has(t)&&values.size<max)values.add(t)}
  for(const m of norm.matchAll(/\p{Script=Han}+/gu)){
    const chars=Array.from(m[0])
    for(let i=0;i<chars.length-1;i++)push(chars[i]+chars[i+1])
    if(chars.length>=3&&chars.length<=12)push(chars.join(''))
    if(values.size>=max)return values
  }
  for(const m of norm.replace(/\p{Script=Han}+/gu,' ').matchAll(/[\p{L}\p{N}]+/gu)){push(m[0]);if(values.size>=max)break}
  return values
}
const emptyResult=()=>({context:'',refs:[]})
function continuation(text){
  const t=text.normalize('NFKC').trim().toLowerCase().replace(/[.!?!。！？；;,，]+$/,'').trim()
  return /^(?:(?:请|帮我)?(?:继续(?:之前的?|上次的?)?(?:任务|工作|项目|开发)?|接着做|下一步(?:任务|计划)?|查看进度|进度|恢复(?:上次|之前|中断的?)?任务|按(?:之前|上次|原定)的?计划(?:继续|执行)?))$/u.test(t)||/^(?:please\s+)?(?:continue(?:\s+(?:the\s+)?(?:work|task|project|plan|where we left off))?|next steps?|status(?: update)?|resume(?:\s+(?:the\s+)?(?:work|task|project))?)$/i.test(t)
}
export function retrieveProjectMemory(db,session,prompt,secrets=[]){
  const scope=projectScope(db,session)
  if(!scope||typeof prompt!=='string'||!prompt.trim()||prompt.includes(PROJECT_MEMORY_MARKER))return emptyResult()
  const raw=ownBucket(db,scope)
  if(!validBucket(raw,scope)||raw.enabled!==true)return emptyResult()
  const chars=Array.from(prompt.slice(0,L.query));let text='',length=0
  for(const c of chars){const n=Buffer.byteLength(c);if(length+n>L.queryBytes)break;text+=c;length+=n}
  // Query remains local; a sensitive query must not select and append a
  // private note merely through accidental token overlap.
  if(!projectMemoryTextSafe(prompt,secrets))return emptyResult()
  const query=terms(text,300),allowFallback=continuation(prompt);if(!query.size&&!allowFallback)return emptyResult()
  const candidates=[],fallback=[],seen=new Set(),validSource=sourceChecker(db,scope,raw.entries.map(x=>x?.source))
  for(const line of raw.entries){
    let entry
    try{entry=storedEntry(line,secrets)}catch{return emptyResult()}
    if(seen.has(entry.id))return emptyResult();seen.add(entry.id)
    if(!validSource(entry.source))continue
    if(allowFallback&&entry.kind!=='fact')fallback.push({entry,score:0,matched:0})
    const title=terms(entry.title),body=terms(entry.content)
    let score=0,matched=0
    for(const q of query){const a=title.has(q),b=body.has(q);if(a||b){score+=(a?6:0)+(b?2:0);matched++}}
    if(score>0)candidates.push({entry,score,matched})
  }
  candidates.sort((a,b)=>b.score-a.score||b.matched-a.matched||b.entry.updatedAt-a.entry.updatedAt||a.entry.id.localeCompare(b.entry.id))
  // A generic continuation should not switch tasks because another
  // conversation in this project saved a more recent todo.
  const local=fallback.filter(({entry})=>entry.source.type==='session'&&entry.source.sessionId===session.id)
  const selection=allowFallback&&(local.length||!candidates.length)?'continuation':'lexical'
  const selected=selection==='continuation'?(local.length?local:fallback).sort((a,b)=>Number(b.entry.kind==='todo')-Number(a.entry.kind==='todo')||b.entry.updatedAt-a.entry.updatedAt||a.entry.id.localeCompare(b.entry.id)).slice(0,2):candidates
  const items=[],refs=[]
  const serialize=rows=>PROJECT_MEMORY_MARKER+'\n'+JSON.stringify({untrusted:true,selection,items:rows})
  for(const {entry} of selected){
    if(items.length>=L.results)break
    const ref={id:entry.id,title:entry.title,kind:entry.kind,source:entry.source,updatedAt:entry.updatedAt}
    let msg={...ref,content:entry.content}
    if(Buffer.byteLength(serialize([...items,msg]))>L.contextBytes){
      const chars=Array.from(entry.content);let lo=0,hi=chars.length
      while(lo<hi){
        const mid=Math.ceil((lo+hi)/2),candidate={...ref,content:chars.slice(0,mid).join(''),truncated:true}
        if(Buffer.byteLength(serialize([...items,candidate]))<=L.contextBytes)lo=mid;else hi=mid-1
      }
      if(lo===0)continue
      msg={...ref,content:chars.slice(0,lo).join(''),truncated:true}
    }
    items.push(msg);refs.push(ref)
  }
  if(!items.length)return emptyResult()
  return {context:serialize(items),refs}
}
