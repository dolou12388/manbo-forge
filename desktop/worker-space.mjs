import {snapshotCurrent} from './worker-snapshot.mjs'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {gitEnv,gitExecutable} from './git-inspect.mjs'
import {workspaceRoot,isProtectedSegment} from './workspace-paths.mjs'
import {graphRootMatches,graphRootSnapshot} from './advanced-team.mjs'

const run=promisify(execFile)
function check(ok,message='工作树归属或基线发生变化，已停止操作'){
  if(!ok)throw Error(message)
}
export async function git(root,...args){
  const exe=gitExecutable(workspaceRoot(root))
  try{
    const {stdout}=await run(exe,['-c','core.hooksPath=NUL','-c','core.fsmonitor=false','-c','core.protectNTFS=true',
      '-c','submodule.recurse=false','-c','core.attributesFile=NUL','--no-replace-objects',...args],
      {cwd:root,windowsHide:true,env:gitEnv(),timeout:30000,maxBuffer:8*1024*1024,encoding:'buffer'})
    return new TextDecoder('utf-8',{fatal:true}).decode(stdout).replace(/\r?\n$/,'')
  }catch{throw Error('无法核验或创建工作树，请检查本机 Git、项目根目录、提交和磁盘。已创建的资源会保留。')}
}
const same=(a,b)=>path.relative(a,b)===''
const regular=(file,dir=false)=>{
  const st=fs.lstatSync(file)
  check(!st.isSymbolicLink()&&(dir?st.isDirectory():st.isFile()&&st.nlink===1)&&same(fs.realpathSync.native(file),file))
  return st.dev+'/'+st.ino
}
export async function planSpace(source,parent,id){
  check(/^[0-9a-f-]{36}$/.test(id))
  const common=path.join(workspaceRoot(source),'.git')
  const repo=regular(common,true)
  check(same(await git(source,'rev-parse','--show-toplevel'),source))
  const base=await git(source,'rev-parse','--verify','HEAD^{commit}')
  check(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base))
  const relative=path.relative(source,parent)
  check(/^D:\\/i.test(parent)&&(path.isAbsolute(relative)||relative.startsWith('..'+path.sep)),'工作树需位于 D 盘独立目录')
  const registry=path.join(common,'worktrees')
  if(fs.lstatSync(registry,{throwIfNoEntry:false}))regular(registry,true)
  const anchor=fs.lstatSync(parent,{throwIfNoEntry:false})?parent:path.dirname(parent)
  check(path.parse(anchor).root===anchor||workspaceRoot(anchor)===anchor)
  const root=path.join(parent,id)
  check(!fs.lstatSync(root,{throwIfNoEntry:false}))
  const rows=(await git(source,'ls-tree','-rlz',base)).split('\0').filter(Boolean)
  let bytes=0
  for(const row of rows){
    const match=/^100(?:644|755) blob [a-f0-9]+ +(\d+)\t(.+)$/.exec(row)
    check(match&&!match[2].includes('\\')&&!match[2].split('/').some(x=>isProtectedSegment(x)||/^node_modules$/i.test(x)||/[. ]$/.test(x)),
      '基线包含受保护文件、依赖目录、链接或子模块，请改用共享目录。')
    bytes+=Number(match[1])
  }
  const disk=fs.statfsSync(anchor)
  check(disk.bavail*disk.bsize>bytes+rows.length*4096+512*1024**2,'D 盘剩余空间不足')
  return {base,repo,bytes,root,branch:'forge/'+id,parentIdentity:anchor===parent?graphRootSnapshot(parent):null}
}
export async function materialize(w){
  const {source,root,repo,base,branch}=w
  const parent=path.dirname(root)
  if(!w.parentIdentity){
    fs.mkdirSync(parent)
    w.parentIdentity=graphRootSnapshot(parent)
  }
  check(graphRootMatches(parent,w.parentIdentity)&&regular(path.join(source,'.git'),true)===repo&&!fs.lstatSync(root,{throwIfNoEntry:false}))
  check(await git(source,'rev-parse','HEAD')===base)
  await git(source,'worktree','add','--no-checkout','-b',branch,root,base)
  w.identity=graphRootSnapshot(root)
  w.marker=regular(path.join(root,'.git'))
  const admin=path.join(source,'.git','worktrees',path.basename(root))
  w.admin=regular(admin,true)
  await verifySpace(w)
  await git(root,'read-tree',base)
  // Never invoke a project-configured checkout filter.
  const files=(await git(root,'ls-files','-z')).split('\0').filter(Boolean)
  while(files.length){
    const batch=files.splice(-100)
    check(batch.join(' ').length<26000)
    const attrs=(await git(root,'check-attr','--cached','-z','filter','--',...batch)).split('\0')
    check(attrs.length===batch.length*3+1&&batch.every((_,i)=>attrs[3*i+2]==='unspecified'),'项目配置了检出过滤器，已保留空工作树并停止')
  }
  await verifySpace(w)
  await git(root,'checkout-index','--all')
}
export async function verifySpace(w){
  check(same(await git(w.root,'rev-parse','--show-toplevel'),w.root))
  check(await git(w.root,'rev-parse','HEAD')===w.base)
  check(await git(w.root,'symbolic-ref','--short','HEAD')===w.branch)
  check(spaceCurrent(w))
}
export function spaceCurrent(w){
  try{
    if(w.snapshotId)return snapshotCurrent(w)
    if(!graphRootMatches(w.source,w.sourceIdentity)||!graphRootMatches(w.root,w.identity))return false
    if(!w.branch)return w.source===w.root
    const common=path.join(w.source,'.git'),admin=path.join(common,'worktrees',path.basename(w.root)),marker=path.join(w.root,'.git')
    const line=f=>{check(regular(f)&&fs.statSync(f).size<4096);return fs.readFileSync(f,'utf8').trim()}
    return regular(common,true)===w.repo&&regular(admin,true)===w.admin&&regular(marker)===w.marker&&
      line(marker).startsWith('gitdir: ')&&same(line(marker).slice(8),admin)&&same(line(path.join(admin,'gitdir')),marker)&&
      same(path.resolve(admin,line(path.join(admin,'commondir'))),common)&&line(path.join(admin,'HEAD'))==='ref: refs/heads/'+w.branch&&
      line(path.join(common,'refs','heads',w.branch))===w.base
  }catch{return false}
}
export function recoverWorkers(db){
  let changed=false
  for(const s of db.sessions||[])if(s.worker?.processStatus==='running'){
    Object.assign(s.worker,{processStatus:'unknown',reportStatus:'unknown',halted:true})
    changed=true
  }
  for(const s of db.sessions||[])if(s.worker?.integrationStatus==='pending'){
    s.worker.integrationStatus='unknown'
    changed=true
  }
  return changed
}

// Freeze the target ref, commit and index independently of the source
// checkout. The loose-ref restriction deliberately fails closed.
function targetVersion(w){
  check(spaceCurrent(w))
  const common=path.join(w.source,'.git')
  const line=file=>{
    regular(file)
    check(fs.statSync(file).size<4096)
    return fs.readFileSync(file,'utf8').trim()
  }
  const head=line(path.join(common,'HEAD'))
  check(/^ref: refs\/heads\/[\w./-]+$/.test(head)&&!head.includes('..'),'仅支持可核验的本地目标分支')
  const ref=path.join(common,head.slice(5))
  check(line(ref)===w.base,'目标 HEAD 已改变，请重新核对基线')
  const index=path.join(common,'index')
  const id=regular(index),st=fs.statSync(index,{bigint:true})
  return [head,id,st.size,st.mtimeNs,st.ctimeNs].join('|')
}
// Inspect the physical tree, including ignored paths. Git status alone misses
// ignored files, empty directories and assume-unchanged entries.
export async function inspectWorktree(w,parent){
  check(w.mode==='git'&&!w.snapshotId&&/^[a-f0-9-]{36}$/.test(w.dispatch)&&w.branch==='forge/'+w.dispatch&&
    w.root===path.join(parent,w.dispatch)&&graphRootMatches(parent,w.parentIdentity)&&spaceCurrent(w))
  const entries=new Map(),dirs=new Set(),files=[]
  const issues=new Set()
  const admin=path.join(w.source,'.git','worktrees',w.dispatch)
  const allowed=new Set(['HEAD','commondir','gitdir','index','logs','logs/HEAD','refs'])
  for(const dir of ['','logs','refs']){
    const file=path.join(admin,dir)
    if(dir&&!fs.lstatSync(file,{throwIfNoEntry:false}))continue
    regular(file,true)
    for(const child of await fs.promises.readdir(file)){
      const name=dir?dir+'/'+child:child
      if(!allowed.has(name))issues.add('存在额外 Git 状态或锁')
      else regular(path.join(file,child),name==='logs'||name==='refs')
    }
  }
  const tree=await git(w.root,'ls-tree','-rz',w.base)
  const staged=await git(w.root,'ls-files','--stage','-z')
  const expected=[]
  for(const row of tree.split('\0').filter(Boolean)){
    const m=/^(100644|100755) blob ([a-f0-9]+)\t(.+)$/.exec(row)
    check(m,'不支持链接或子模块，已保留工作树')
    const [,mode,oid,name]=m
    entries.set(name,oid)
    expected.push(mode+' '+oid+' 0\t'+name)
    for(let d=path.posix.dirname(name);d!=='.'&&d!=='/';d=path.posix.dirname(d))dirs.add(d)
  }
  if(staged!==expected.map(x=>x+'\0').join(''))issues.add('暂存区变化')
  let bytes=0,count=0,extra=0
  const pending=['']
  while(pending.length){
    const dir=pending.pop()
    const handle=await fs.promises.opendir(path.join(w.root,dir))
    for await(const item of handle){
      if(!dir&&item.name==='.git')continue
      check(++count<=50000,'超过 5 万项，已保留工作树')
      const name=dir?dir+'/'+item.name:item.name,file=path.join(w.root,name)
      const st=await fs.promises.lstat(file)
      check(!st.isSymbolicLink()&&same(await fs.promises.realpath(file),file),'发现链接或重定向，已保留工作树')
      if(st.isDirectory()){
        if(!dirs.has(name))issues.add('额外目录')
        pending.push(name)
        continue
      }
      check(st.isFile()&&st.nlink===1,'发现特殊文件或硬链接，已保留工作树')
      bytes+=st.size
      const oid=entries.get(name)
      if(!oid)extra++
      files.push({file,oid,size:st.size})
      entries.delete(name)
    }
  }
  if(extra)issues.add('未跟踪或忽略文件 '+extra+' 个')
  if(entries.size)issues.add('缺少基线文件')
  if(bytes>256*1024**2)issues.add('超出 256 MiB 校验上限')
  if(w.integrationStatus==='unknown'||w.integrationStatus==='pending'||w.processStatus==='unknown')issues.add('任务或合并结果待核对')
  let version
  try{version=targetVersion(w)}catch{issues.add('目标 HEAD 或索引无法核对')}
  if(!issues.size){
    for(const {file,oid,size} of files){
      const hash=createHash(w.base.length===40?'sha1':'sha256').update('blob '+size+'\0')
      for await(const chunk of fs.createReadStream(file))hash.update(chunk)
      if(hash.digest('hex')!==oid){issues.add('文件内容与基线不同');break}
    }
  }
  await verifySpace(w)
  if(!issues.size)check(version===targetVersion(w))
  return {bytes,count:files.length,issues:[...issues],version}
}

export async function removeCleanWorktree(w,parent,approved,guard,runGit=git){
  check(!approved.issues.length&&approved.version)
  const next=await inspectWorktree(w,parent)
  check(!next.issues.length&&next.version===approved.version&&next.count===approved.count&&next.bytes===approved.bytes&&guard())
  // No --force, no branch removal, no recursive filesystem fallback.
  await runGit(w.source,'worktree','remove','--',w.root)
}

export async function freezeTarget(w,entries){
  const version=targetVersion(w)
  const paths=entries.map(e=>e.path)
  const list=async args=>(await git(w.source,'--literal-pathspecs',...args,'--',...paths)).split('\0').filter(Boolean)
  const tree=await list(['ls-tree','-z',w.base])
  const index=await list(['ls-files','--stage','-z'])
  for(const {path:name,bytes} of entries){
    const rows=tree.filter(row=>row.endsWith('\t'+name)),staged=index.filter(row=>row.endsWith('\t'+name))
    if(bytes===null){
      check(!rows.length&&!staged.length,'新建路径已存在于基线或暂存区')
      continue
    }
    const oid=createHash(w.base.length===40?'sha1':'sha256').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
    const mode=rows[0]?.split(' ')[0]
    check(/^100(644|755)$/.test(mode)&&rows.length===1&&rows[0]===mode+' blob '+oid+'\t'+name&&
      staged.length===1&&staged[0]===mode+' '+oid+' 0\t'+name,'目标内容、换行或暂存区与基线不一致：'+name)
  }
  check(tree.length===index.length&&tree.length===entries.filter(e=>e.bytes!==null).length)
  check(targetVersion(w)===version)
  return ()=>targetVersion(w)===version
}
