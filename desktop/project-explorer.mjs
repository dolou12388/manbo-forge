import {workspaceRoot} from './workspace-paths.mjs'

// Only the trusted renderer can request this host action. Never accept a path,
// command line, URL, or a target supplied by a model. Opening a folder does not
// select it or confer read/write permission on any session.
export async function openProjectDirectory(db,scope,request,openDirectory){
  if(!db?.key||!scope||!request||typeof request!=='object'||
    Object.keys(request).length!==2||request.scope!==scope||
    typeof request.id!=='string'||!request.id||request.id.length>128)
    throw Error('项目已变化，请重新选择')
  const found=(db.projects||[]).filter(p=>p?.id===request.id)
  if(found.length!==1||found[0].automatic||found[0].archived)
    throw Error('项目已变化，请重新选择')
  let directory
  try{
    directory=workspaceRoot(found[0].root)
    // Windows shell namespace folders are not ordinary Explorer directories.
    if(/\.\{[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\}(?:\\|$)/i.test(directory))throw Error()
  }catch{throw Error('项目目录不存在或无法安全访问')}
  try{if(await openDirectory(directory))throw Error()}catch{throw Error('无法在资源管理器中打开项目目录')}
}
