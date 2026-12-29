// Windows-only: import reviewed, bounded, inert text snapshots; never run their contents.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {workspaceRoot,safePath} from './workspace-paths.mjs'
import {inspectSkillDocument,readInstallFile,skillLimits} from './skills-catalog.mjs'

const must=(value,message)=>{if(!value)throw Error(message)}
const maxEntries=40,maxBytes=384*1024
const resourceDirs=new Set(['references','examples','templates','assets'])
const allowed=/\.(?:txt|md|csv|json|yaml|yml)$/i
const otherAgent=/(?:^|[\\/])(?:\.codex|\.claude|\.opencode)(?:[\\/]|$)/i
const folderId=st=>[st.dev,st.ino,st.birthtimeMs].join(':')
const descendant=(root,p)=>{const rel=path.relative(root,p);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)}
function allowedTree(p,protectedRoots=[]){
  must(!otherAgent.test(p)&&!protectedRoots.filter(Boolean).some(root=>descendant(root,p)),'请选择独立技能目录，不可使用受保护目录或其他 Agent 目录')
}
function nameAllowed(name){
  must(typeof name==='string'&&name.length<=64&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)&&!/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(name),'名称请使用小写字母、数字或连字符')
}
function packageFrom(name,files){
  nameAllowed(name)
  const bytes=files.get('SKILL.md');must(bytes,'请选择包含 SKILL.md 的技能目录')
  const meta=inspectSkillDocument(bytes,name)
  return {...meta,files}
}
export function draftPackage(draft){
  must(draft&&Object.keys(draft).every(k=>['name','description','body'].includes(k)),'技能草稿无效')
  const {name,description,body}=draft;nameAllowed(name)
  must(typeof description==='string'&&description.trim()&&description.length<=1024&&!/[\r\n]/.test(description),'请填写单行技能描述，最多 1024 个字符')
  must(typeof body==='string'&&body.trim()&&Buffer.byteLength(body)<=skillLimits.skillBytes,'技能正文为空或过长')
  const content='---\nname: '+name+'\ndescription: '+JSON.stringify(description.trim())+'\n---\n\n'+body.trim()+'\n'
  return packageFrom(name,new Map([['SKILL.md',Buffer.from(content)]]))
}
export function importPackage(selected,protectedRoots=[]){
  return scanPackage(selected,path.basename(selected),protectedRoots)
}
function scanPackage(selected,name,protectedRoots=[]){
  // Don't canonicalize through a symlink first: workspaceRoot checks the actual selected chain.
  const root=workspaceRoot(selected)
  nameAllowed(name);allowedTree(root,protectedRoots)
  const rootId=folderId(fs.lstatSync(root)),files=new Map()
  let count=0,total=0
  function walk(relative,depth){
    must(depth<=5,'技能资源目录过深')
    const dir=safePath(root,relative||'.',{kind:'directory',allowRoot:!relative}),id=folderId(dir.stat)
    const stream=fs.opendirSync(dir.path)
    try{
      for(let e;(e=stream.readSync())!==null;){
        must(++count<=maxEntries,'技能目录条目过多')
        const rel=(relative?relative+'/':'')+e.name
        must(rel.length<=256&&!e.name.startsWith('.'),'不导入隐藏文件或过长路径')
        const found=safePath(root,rel)
        if(found.stat.isDirectory()){
          must(resourceDirs.has(rel.split('/')[0]),'仅导入 references、examples、templates、assets 下的文本资源')
          walk(rel,depth+1);continue
        }
        must(rel==='SKILL.md'||(allowed.test(rel)&&!rel.toLowerCase().endsWith('/skill.md')&&rel.toLowerCase()!=='skill.md'),'目录中有不支持的文件；只导入 SKILL.md 与文本资源')
        total+=found.stat.size;must(total<=maxBytes,'技能目录超过 384 KiB')
        files.set(rel,readInstallFile(root,rel))
      }
    }finally{stream.closeSync()}
    must(folderId(safePath(root,relative||'.',{kind:'directory',allowRoot:!relative}).stat)===id,'所选目录已变化，请重新选择')
  }
  walk('',0)
  must(folderId(fs.lstatSync(workspaceRoot(root)))===rootId,'所选目录已变化')
  return packageFrom(name,files)
}
function digest(p){
  const h=createHash('sha256')
  for(const [rel,bytes] of [...p.files].sort(([a],[b])=>a<b?-1:a>b?1:0))h.update(JSON.stringify([rel,bytes.length])).update(bytes)
  return h.digest('hex')
}
function roomInCatalog(base){
  const stream=fs.opendirSync(base)
  let entries=0,dirs=0
  try{for(let e;(e=stream.readSync())!==null;){
    must(++entries<skillLimits.entriesPerSource,'技能目录条目已达上限')
    if(e.isDirectory()&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.name))must(++dirs<skillLimits.skillsPerSource,'此范围内的技能数量已达上限')
  }}finally{stream.closeSync()}
}
export function skillTarget({scope,globalRoot,projectRoot,protectedRoots=[]},name){
  nameAllowed(name);must(scope==='project'||scope==='global','技能保存范围无效')
  if(scope==='project'){must(projectRoot,'请先选择有效项目');allowedTree(projectRoot,[globalRoot,...protectedRoots])}
  const root=workspaceRoot(scope==='global'?path.dirname(globalRoot):projectRoot)
  const rel=scope==='global'?path.basename(globalRoot):'.agents/skills'
  let prefix='',missing=false
  const ancestry=[folderId(fs.lstatSync(root))]
  for(const segment of rel.split('/')){
    prefix+= (prefix?'/':'')+segment
    if(missing)continue
    const dir=safePath(root,prefix,{kind:'directory',allowMissing:true})
    if(dir.stat)ancestry.push(folderId(dir.stat));else missing=true
  }
  if(!missing){
    const dest=safePath(root,rel+'/'+name,{allowMissing:true});must(!dest.stat,'已存在同名技能，未覆盖')
    roomInCatalog(safePath(root,rel,{kind:'directory'}).path)
  }
  return {root,rel,name,ancestry:ancestry.join('|'),path:path.join(root,rel,name)}
}
function writePackage(target,p){
  const {root,rel}=target;let prefix=''
  for(const seg of rel.split('/')){
    prefix+=(prefix?'/':'')+seg
    const found=safePath(root,prefix,{kind:'directory',allowMissing:true})
    if(!found.stat)fs.mkdirSync(found.path)
    safePath(root,prefix,{kind:'directory'})
  }
  const base=safePath(root,rel,{kind:'directory'}),baseId=folderId(base.stat)
  // Stage on the same volume. Win32 rename cannot replace an existing directory.
  const stage='.forge-skill-'+randomUUID()
  const pending=safePath(base.path,stage,{allowMissing:true});must(!pending.stat,'暂存目录冲突')
  fs.mkdirSync(pending.path);const stageId=folderId(safePath(base.path,stage,{kind:'directory'}).stat)
  const staged=[]
  const check=()=>{
    must(folderId(safePath(root,rel,{kind:'directory'}).stat)===baseId&&folderId(safePath(base.path,stage,{kind:'directory'}).stat)===stageId,'技能安装目录已变化')
  }
  try{
    for(const [file,bytes] of p.files){
      check()
      let sub=''
      for(const seg of file.split('/').slice(0,-1)){
        sub+=(sub?'/':'')+seg
        const d=safePath(pending.path,sub,{kind:'directory',allowMissing:true})
        if(!d.stat){fs.mkdirSync(d.path);staged.push([sub,'directory',folderId(safePath(pending.path,sub,{kind:'directory'}).stat)])}
      }
      const dest=safePath(pending.path,file,{kind:'file',allowMissing:true});must(!dest.stat,'资源重名')
      const fd=fs.openSync(dest.path,'wx')
      try{
        const id=folderId(fs.fstatSync(fd));staged.push([file,'file',id])
        fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)
        must(folderId(safePath(pending.path,file,{kind:'file'}).stat)===id,'暂存文件已变化')
      }finally{fs.closeSync(fd)}
    }
    check()
    must(digest(scanPackage(pending.path,p.name))===digest(p),'暂存文件校验失败')
    check()
    const dest=safePath(base.path,p.name,{allowMissing:true});must(!dest.stat,'已存在同名技能，未覆盖')
    fs.renameSync(pending.path,dest.path)
    return dest.path
  }catch(err){
    // Remove only verified objects created by this call, never recursively delete.
    for(const [r,k,id] of staged.reverse())try{
      check();const f=safePath(pending.path,r,{kind:k})
      if(folderId(f.stat)===id)(k==='file'?fs.unlinkSync:fs.rmdirSync)(f.path)
    }catch{}
    try{check();fs.rmdirSync(pending.path)}catch{}
    throw err
  }
}
// User-only flow. No path from the renderer, no network, no implicit tool calls.
export async function changeSkillFiles({mode,draft,scope,context,pick,confirm}){
  must(['create','install'].includes(mode)&&['project','global'].includes(scope),'技能操作无效')
  const start={...context()};must(start.identity,'请选择有效会话')
  const check=()=>{const now=context();must(now?.identity===start.identity,'会话或运行状态已变化，未写入技能');return now}
  let source='',pkg
  if(mode==='install'){
    source=await pick();check();if(!source)return {canceled:true}
    pkg=importPackage(source,[start.globalRoot,...start.protectedRoots])
  }else pkg=draftPackage(draft)
  const target=skillTarget({...start,scope},pkg.name)
  const preview={name:pkg.name,description:pkg.description,resources:[...pkg.files.keys()].filter(k=>k!=='SKILL.md'),target:target.path,scope,mode}
  if(!await confirm(preview))return {canceled:true}
  const now=check(),current=skillTarget({...now,scope},pkg.name)
  must(current.path===target.path&&current.ancestry===target.ancestry,'目标目录已变化，请重新确认')
  if(source)must(digest(importPackage(source,[start.globalRoot,...start.protectedRoots]))===digest(pkg),'来源已变更，请重新预览并确认')
  writePackage(target,pkg)
  return {name:pkg.name,scope}
}
