// View model only: the main process still owns the active profile and all archive writes.
export function libraryRows(projects=[],sessions=[]){
  const byProject=new Map(projects.map(p=>[p.id,p]))
  const groups=projects.map(p=>({kind:'project',id:p.id,name:p.name||'未命名项目',projectName:'',archived:!!p.archived,own:!!p.archived,root:p.root||'',count:sessions.filter(s=>s.projectId===p.id).length,date:p.updatedAt||p.createdAt||0}))
  const chats=sessions.map(s=>{
    const p=byProject.get(s.projectId),parentArchived=!!p?.archived
    return {kind:'chat',id:s.id,name:s.title||'新会话',projectId:p?.id,projectName:p?.name||'独立聊天',archived:!!s.archived||parentArchived,own:!!s.archived,parentArchived,date:s.updatedAt||0}
  })
  return [...groups,...chats].sort((a,b)=>b.date-a.date||a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id))
}
export function matchingRows(rows,{mode='archive',kind='all',query='',project=null}={}){
  const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter(r=>(mode!=='archive'||r.archived)&&(kind==='all'||kind===r.kind)&&(!project||r.projectId===project)&&words.every(w=>(r.name+' '+r.projectName+' '+(r.kind==='project'?r.root:'')).toLocaleLowerCase().includes(w)))
}
export function restoreTarget(row){
  if(!row.archived)return null
  if(row.kind==='project')return {type:'archiveProject',id:row.id,name:row.name}
  if(row.parentArchived)return {type:'archiveProject',id:row.projectId,name:row.projectName}
  return {type:'archiveSession',id:row.id,name:row.name}
}

