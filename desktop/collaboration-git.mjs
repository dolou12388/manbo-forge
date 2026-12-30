import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'
import {gitExecutable,gitEnv,privateGitRoot,portableExecutable} from './git-inspect.mjs'
import {git} from './worker-space.mjs'

const run=promisify(execFile)
const url='https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip'
const hash=data=>createHash('sha256').update(data).digest('hex')
function check(ok,message='项目或 Git 状态已变化，请重新开启协同'){
  if(!ok)throw Error(message)
}
export async function installPortable(destination=privateGitRoot,download=fetch){
  check(process.arch==='x64','当前便携 Git 仅支持 Windows x64')
  const parent=path.dirname(destination)
  check(!fs.existsSync(destination),'便携 Git 目录已存在但不可用，请检查后重试')
  fs.mkdirSync(parent,{recursive:true})
  workspaceRoot(parent)
  const response=await download(url,{signal:AbortSignal.timeout(120000)})
  check(response.ok,'便携 Git 下载失败，请检查网络后重试')
  const chunks=[]
  let total=0
  for await(const chunk of response.body){
    total+=chunk.length
    check(total<=52686313,'便携 Git 包大小异常')
    chunks.push(chunk)
  }
  const bytes=Buffer.concat(chunks)
  check(hash(bytes)==='e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28','便携 Git 下载校验失败，未执行')
  const stage=fs.mkdtempSync(path.join(parent,'setup-')),dir=path.join(stage,'git'),archive=path.join(stage,'MinGit.zip')
  fs.mkdirSync(dir)
  fs.writeFileSync(archive,bytes,{flag:'wx'})
  const options={windowsHide:true,env:gitEnv(),cwd:stage,timeout:60000}
  await run(path.join(process.env.SystemRoot,'System32','tar.exe'),['-xf',archive,'-C',dir],options)
  const {stdout}=await run(portableExecutable(dir),['--version'],options)
  check(stdout.trim()==='git version 2.56.1.windows.2')
  fs.renameSync(dir,destination)
  return portableExecutable(destination)
}

function identity(dir){
  const stat=fs.lstatSync(dir,{bigint:true})
  check(stat.isDirectory()&&!stat.isSymbolicLink()&&fs.realpathSync.native(dir).toLowerCase()===dir.toLowerCase())
  return [stat.dev,stat.ino,stat.birthtimeNs].join('/')
}
function binding(db,p){
  return hash(JSON.stringify([db.profile,p.id,p.root,identity(p.root),identity(path.join(p.root,'.git'))]))
}
export function enabled(db,p){
  try{return !!(db.key&&p?.collaboration&&!p.archived&&p.collaboration===binding(db,p))}catch{return false}
}
export function requireEnabled(db,id){
  const p=db.projects.find(p=>p.id===id)
  check(enabled(db,p),'请先通过项目的「开启协同」配置 Git。普通对话和临时子代理仍可用。')
  try{gitExecutable(workspaceRoot(p.root))}catch(error){delete p.collaboration;throw error}
}
const ignored=/^(node_modules|vendor|coverage|target|build|dist|out|bin|obj|__pycache__|venv|\.venv|\.cache|\.next|\.idea|\.vscode|\.svn|\.hg|\.local|\.terraform)$/i
const sensitive=/(^|[._-])(credentials?|secrets?|tokens?|passwords?|passwd|private|auth|api[._-]?key|cookies?|sessions?|id_rsa)([._-]|$)/i
async function inventory(root,admin){
  const files=[]
  let bytes=0
  const raw=await git(root,'--git-dir='+admin,'--work-tree='+root,'ls-files','--others','--exclude-standard','-z')
  for(const name of raw.split('\0')){
    if(!name||name.endsWith('/')||name.split('/').some(s=>ignored.test(s)||sensitive.test(s)||isProtectedSegment(s))||/\.(log|db|sqlite|bak|zip|exe|dll|lockb|der|p8|crt)$/i.test(name))continue
    let file
    try{file=safePath(root,name,{kind:'file'})}catch{continue}
    if(file.stat.size>1024*1024)continue
    const data=fs.readFileSync(file.path)
    if(data.includes(0))continue
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{continue}
    if(/-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|api[_-]?key|access[_-]?token|secret)\s*["']?\s*[:=]\s*["']?[^\s"']{6,}/i.test(text))continue
    bytes+=data.length
    check(files.length<2048&&bytes<=32*1024*1024,'初始基线过大，请先自行建立 Git 仓库后重试')
    const oid=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
    files.push({name,oid})
    if(files.length%32===0)await new Promise(resolve=>setImmediate(resolve))
  }
  return files
}
function noRepository(root){
  for(let dir=root;;dir=path.dirname(dir)){
    check(!fs.lstatSync(path.join(dir,'.git'),{throwIfNoEntry:false}),'项目或上级目录已有仓库，请打开实际仓库根目录')
    if(dir===path.dirname(dir))break
  }
  check(!fs.existsSync(path.join(root,'HEAD'))||!fs.existsSync(path.join(root,'objects')),'不支持裸仓库')
}
async function init(root,dir){
  await git(root,'init','--bare','--template=','--initial-branch=main','--object-format=sha1',dir)
}
async function verify(root){
  identity(path.join(root,'.git'))
  check(path.relative(root,await git(root,'rev-parse','--show-toplevel'))==='')
  check(/^[a-f0-9]{40,64}$/.test(await git(root,'rev-parse','--verify','HEAD^{commit}')))
}
export async function prepareGit(root,temp,live){
  workspaceRoot(root)
  const original=identity(root)
  check(live())
  try{gitExecutable(root)}catch{
    check(!path.relative(root,privateGitRoot).match(/^(?!\.\.\\|[a-z]:)/i),'项目包含便携 Git 目录，请选择更具体的项目')
    await installPortable()
  }
  check(live()&&identity(root)===original)
  if(fs.lstatSync(path.join(root,'.git'),{throwIfNoEntry:false})){
    await verify(root)
    return null
  }
  noRepository(root)
  const probe=fs.mkdtempSync(path.join(temp,'forge-git-index-'))
  await init(root,probe)
  const files=await inventory(root,probe)
  return {root,original,probe,files,id:randomUUID()}
}
export async function createBaseline(plan,live){
  const {root,original,probe,files}=plan
  const current=()=>{check(live()&&identity(root)===original);noRepository(root)}
  current()
  check(JSON.stringify(await inventory(root,probe))===JSON.stringify(files),'项目文件已变化，请重新预览基线')
  current()
  const stage=fs.mkdtempSync(path.join(root,'.manbo-git-'))
  await init(root,stage)
  const args=['--literal-pathspecs','--git-dir='+stage,'--work-tree='+root]
  const command=(...more)=>git(root,...args,...more)
  await command('config','core.bare','false')
  for(let i=0;i<files.length;i+=32){
    current()
    await command('add','--force','--',...files.slice(i,i+32).map(f=>f.name))
  }
  const tree=await command('write-tree')
  const actual=(await command('ls-tree','-rz',tree)).split('\0').filter(Boolean).sort()
  const expected=files.map(f=>'100644 blob '+f.oid+'\t'+f.name).sort()
  check(JSON.stringify(actual)===JSON.stringify(expected),'文件或换行已变化，未启用协同')
  const commit=await command('-c','user.name=Manbo Forge','-c','user.email=forge@localhost','commit-tree',tree,'-m','Initial local collaboration baseline')
  await command('update-ref','refs/heads/main',commit)
  current()
  fs.renameSync(stage,path.join(root,'.git'))
  await verify(root)
}
export function authorize(db,p){p.collaboration=binding(db,p)}

export function collaborationSetup({database,scope,idle,confirm,temp,save,update}){
  let pending=null,configuringGit=null
  function view(){
    const db=database()
    if(!pending||!db.key||pending.scope!==scope()||pending.owner!==db.profile)return {configuringGit,gitSetup:null}
    const {id,root,projectId,files}=pending
    return {configuringGit,gitSetup:{id,root,projectId,files:files.map(f=>f.name)}}
  }
  async function control(type,value){
    const db=database(),owner=db.profile
    const p=db.projects.find(t=>t.id===value?.projectId&&!t.archived&&!t.automatic)
    const live=()=>!!p&&!!db.key&&idle()&&db===database()&&value.scope===scope()&&owner===db.profile&&db.projects.includes(p)&&!p.archived
    if(type==='collaborationCancel'){
      if(view().gitSetup?.id===value?.id)pending=null
      return
    }
    check(live(),'请先结束运行中的任务，再核对项目和账号')
    const plan=pending
    pending=null
    if(type==='collaborationEnable'){
      if(enabled(db,p))return
      const answer=await confirm({type:'question',message:'开启多 Agent 协同？',
        detail:[p.root,'协同需要 Git 来隔离成员的修改。缺少 Git 时，Forge 将从 Git for Windows 官方发布页下载约 53 MB 的 MinGit 至 D:\\App\\Manbo Forge Git。',
          '不修改系统 PATH 和全局 Git 配置，不上传项目。新仓库会在你核对首次提交清单后创建。',
          '暂不开启时仍可使用单 Agent 和临时子代理。'].join('\n\n'),
        buttons:['暂不开启','同意并自动配置'],defaultId:0,cancelId:0,noLink:true})
      if(answer.response!==1)return
    }else check(type==='collaborationConfirm'&&plan&&plan.id===value.id&&plan.scope===scope()&&plan.owner===owner&&plan.projectId===p.id&&p.root===plan.root&&Date.now()<=plan.expires,'基线预览已过期，请重新开启协同')
    check(live())
    configuringGit=p.id;update()
    try{
      if(type==='collaborationEnable'){
        const next=await prepareGit(p.root,temp(),live)
        check(live())
        if(next){
          pending={...next,scope:scope(),owner,projectId:p.id,expires:Date.now()+300000}
          return
        }
      }else await createBaseline(plan,live)
      check(live())
      authorize(db,p)
      let persisted=false
      try{persisted=await save(true)}finally{if(!persisted)delete p.collaboration}
      check(persisted,'启用记录未保存，请重新开启')
    }catch(e){
      throw Error('协同未开启，仍可使用单 Agent 和临时子代理。'+(e.code?'请检查 Git、网络和目录权限后重试。':e.message))
    }finally{configuringGit=null;update()}
  }
  return {view,control}
}
