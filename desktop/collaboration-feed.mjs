import {discussionSummary,discussionDetail} from './collaboration.mjs'

export function workerFiles(s){
  const paths=[]
  for(const c of s.changes||[])if(c.state==='applied')for(const f of c.files){
    paths.push(f.path)
    if(paths.length===40)return paths
  }
  return paths
}

function workerSummary(s,findSession,jobs){
  const w=s.worker
  const {origin,name,mode,reportStatus,verificationStatus,integrationStatus,processStatus}=w
  const receipt=w.integrationId&&findSession(origin)?.changes?.find(c=>c.id===w.integrationId&&c.dispatchId===w.dispatch)
  const status=integrationStatus==='merged'&&receipt?.state!=='applied'?(receipt?.state==='undone'?'undone':'unknown'):integrationStatus
  const approval=jobs.get(s.id)?.approval?.info?.id
  const changes=(s.changes||[]).reduce((n,c)=>n+(c.state==='applied'?c.files.length:0),0)
  const version=[processStatus,reportStatus,verificationStatus,status,approval,changes,w.released].join(':')
  return {id:s.id,title:s.title,origin,name,mode,reportStatus,verificationStatus,integrationStatus:status,processStatus,
    released:!!w.released,home:w.home,discussionId:w.discussionId,review:w.review,
    ...(status==='merged'&&!receipt.undoPending?{undoId:receipt.id}:{}),
    pending:!!approval,changes,version,unread:(!!approval||processStatus!=='running')&&w.seen!==version}
}

// Only counts cross project boundaries. Private mail, paths and branch names
// are resolved for one record on demand, never cached in a renderer snapshot.
export function collaborationFeed(db,active,jobs){
  const workers=[],discussions=[],projects=Object.create(null),origins=Object.create(null)
  const result={workers,discussions,collaborationUnread:{projects,origins}}
  if(!db.key||!active)return result
  const roots=new Map(db.projects.filter(p=>!p.archived).map(p=>[p.id,p.root]))
  const sessions=new Map()
  for(const s of db.sessions)sessions.set(s.id,s)
  function count(project,row){
    if(!row.unread)return
    projects[project]=(projects[project]||0)+1
    origins[row.origin]=(origins[row.origin]||0)+1
  }
  const findSession=id=>sessions.get(id)
  for(const s of db.sessions){
    const w=s.worker
    if(!w||s.archived||w.owner!==db.profile||!roots.has(w.project)||roots.get(w.project)!==w.source)continue
    const row=workerSummary(s,findSession,jobs)
    count(w.project,row)
    if(active.worker?active.worker.project===w.project:active.projectId===w.project&&active.root===w.source)workers.push(row)
  }
  for(const r of db.discussions||[]){
    if(r.owner!==db.profile||!roots.has(r.project)||roots.get(r.project)!==r.root)continue
    const row=discussionSummary(r)
    count(r.project,row)
    if(r.project===active.projectId&&r.root===active.root)discussions.push(row)
  }
  discussions.reverse()
  return result
}

export function collaborationRecord(db,active,jobs,scope,value){
  if(!db.key||!active||value?.scope!==scope||value.session!==active.id||active.id!==db.active)return null
  const {id,kind,version}=value
  const worker=kind==='worker'
  if(!worker&&kind!=='discussion')return null
  const source=worker?db.sessions.find(t=>t.id===id&&!t.archived):
    db.discussions?.find(r=>r.id===id&&r.owner===db.profile&&r.project===active.projectId&&r.root===active.root)
  const record=worker?source?.worker:source
  if(!record||record.owner!==db.profile)return null
  const root=worker?record.source:record.root
  if(!db.projects.some(p=>p.id===record.project&&!p.archived&&p.root===root))return null
  if(worker&&(active.worker?active.worker.project!==record.project:active.projectId!==record.project||active.root!==root))return null
  const row=worker?workerSummary(source,key=>db.sessions.find(s=>s.id===key),jobs):discussionSummary(record)
  if(row.version!==version)return null
  return {record,row,detail:()=>worker?{branch:record.branch,base:record.base,bytes:record.bytes,
    files:workerFiles(source)}:discussionDetail(source)}
}
