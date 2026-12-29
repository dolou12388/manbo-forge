import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {systemSkillMetadata,isSystemSkill,systemSkillText} from './system-skills.mjs'
import {workspaceRoot,safePath} from './workspace-paths.mjs'

// Agent Skills specification: https://agentskills.io/specification
// Deliberately bounded, non-executing YAML subset. No dependency on the SDK's
// skill discovery, and no filesystem access outside the explicitly passed
// Manbo/global or current-project roots.
export const skillLimits=Object.freeze({
  entriesPerSource:256, skillsPerSource:64, headerBytes:16*1024,
  skillBytes:96*1024, resourceBytes:64*1024, headerLines:256, issues:128
})
const namePattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const descriptorControl=/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const allowedFields=new Set(['name','description','license','compatibility','metadata','allowed-tools'])
const validName=s=>typeof s==='string'&&s.length>=1&&s.length<=64&&namePattern.test(s)
const secretResourceName=/^(?:credentials?|secrets?|passwords?|api[-_]?keys?|(?:access|refresh|auth)[-_]?tokens?|tokens?|auth)(?:\.(?:json|ya?ml|txt|env|ini|toml|csv|dat|db|cfg))?$/i
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase()
class SkillError extends Error{}
function requireSkill(condition,message){if(!condition)throw new SkillError(message)}
function failMessage(error,fallback){return error instanceof SkillError?error.message:fallback}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const dirIdentity=s=>({dev:s.dev,ino:s.ino})
const fileIdentity=s=>({...dirIdentity(s),size:s.size,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs})
const sameDir=(a,b)=>!!a&&!!b&&a.dev===b.dev&&a.ino===b.ino
const sameFile=(a,b)=>sameDir(a,b)&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs
function decode(bytes,kind='文件'){
  try{
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    requireSkill(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text),kind+'不是安全的 UTF-8 文本')
    return text
  }catch(err){
    if(err instanceof SkillError)throw err
    throw new SkillError(kind+'不是有效的 UTF-8 文本')
  }
}

// Read only from a checked regular single-link file descriptor, and verify
// path/file identity before and after the bounded read. This is a checked
// local path boundary, not a claim of OS-level isolation from local races.
function checkedFile(root,relative,maxBytes,reader,expected){
  let fd
  try{
    const before=safePath(root,relative,{kind:'file'})
    const identity=fileIdentity(before.stat)
    if(relative.endsWith('/SKILL.md'))requireSkill(before.relative.split('/').at(-1)==='SKILL.md','技能主文件必须命名为 SKILL.md')
    requireSkill(before.stat.size<=maxBytes,'技能文件或资源超过读取上限')
    if(expected)requireSkill(sameFile(identity,expected),'技能已变更，请刷新技能目录后重试')
    fd=fs.openSync(before.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    const opened=fs.fstatSync(fd)
    requireSkill(opened.isFile()&&opened.nlink===1&&sameFile(fileIdentity(opened),identity),'技能文件身份已变更')
    let now=safePath(root,relative,{kind:'file'})
    requireSkill(samePath(now.path,before.path)&&sameFile(fileIdentity(now.stat),identity),'技能文件路径已变更')
    const result=reader(fd,identity)
    const after=fs.fstatSync(fd)
    now=safePath(root,relative,{kind:'file'})
    requireSkill(after.isFile()&&after.nlink===1&&sameFile(fileIdentity(after),identity)&&
      samePath(now.path,before.path)&&sameFile(fileIdentity(now.stat),identity),'技能读取期间发生变更，请刷新目录')
    return {result,identity}
  }catch(err){
    if(err instanceof SkillError)throw err
    throw new SkillError('技能文件无法安全访问')
  }finally{if(fd!==undefined)fs.closeSync(fd)}
}
function readExact(fd,size,max){
  requireSkill(Number.isSafeInteger(size)&&size>=0&&size<=max,'技能文件或资源超过读取上限')
  const bytes=Buffer.allocUnsafe(size)
  let offset=0
  while(offset<size){
    const n=fs.readSync(fd,bytes,offset,size-offset,offset)
    requireSkill(n>0,'技能文件读取不完整')
    offset+=n
  }
  return bytes
}

// Find YAML frontmatter boundaries in bytes. Discovery reads incrementally
// and stops with at most one small chunk of body read-ahead; body content is
// neither decoded nor retained in the catalog.
function headerBoundary(bytes,eof=false){
  let offset=0,firstEnd=-1,lineCount=0
  while(offset<bytes.length){
    const newline=bytes.indexOf(10,offset)
    if(newline<0&&!eof)return null
    const end=newline<0?bytes.length:newline
    let line=bytes.subarray(offset,end)
    if(line.at(-1)===13)line=line.subarray(0,line.length-1)
    let marker=line.toString('latin1')
    if(lineCount===0&&line.length>=3&&line[0]===0xef&&line[1]===0xbb&&line[2]===0xbf)
      marker=line.subarray(3).toString('latin1')
    const delimiter=/^---[ \t]*$/.test(marker)
    if(lineCount===0){
      requireSkill(delimiter&&newline>=0,'SKILL.md 缺少开头 YAML frontmatter')
      firstEnd=newline+1
    }else if(delimiter){
      const bodyOffset=newline<0?end:newline+1
      requireSkill(bodyOffset<=skillLimits.headerBytes,'技能元数据超过读取上限')
      return {header:bytes.subarray(firstEnd,offset),bodyOffset,digest:hash(bytes.subarray(0,bodyOffset))}
    }
    lineCount++
    requireSkill(lineCount<=skillLimits.headerLines+2,'技能元数据行数超过上限')
    offset=newline<0?bytes.length:newline+1
  }
  if(eof)throw new SkillError('SKILL.md 缺少结束 YAML frontmatter')
  return null
}
function readHeader(fd,size){
  const max=Math.min(size,skillLimits.headerBytes)
  const bytes=Buffer.allocUnsafe(max)
  let offset=0
  while(offset<max){
    const n=fs.readSync(fd,bytes,offset,Math.min(512,max-offset),offset)
    requireSkill(n>0,'技能元数据读取不完整')
    offset+=n
    const boundary=headerBoundary(bytes.subarray(0,offset),offset===size)
    if(boundary)return boundary
  }
  throw new SkillError('技能元数据缺少结束符或超过读取上限')
}

function indent(line){
  const prefix=line.match(/^[ \t]*/u)[0]
  requireSkill(!prefix.includes('\t'),'YAML 元数据不允许 Tab 缩进')
  return prefix.length
}
const blank=line=>/^[ ]*$/.test(line)
const comment=line=>/^ *#/.test(line)
function plainComment(text){
  if(text.trimStart().startsWith('#'))return ''
  return text.replace(/[ \t]+#.*$/,'').trimEnd()
}
function splitFields(lines,parentIndent){
  const groups=[]
  let current=null
  for(const line of lines){
    if(blank(line)||comment(line)){
      if(current)current.children.push(line)
      continue
    }
    const n=indent(line)
    if(n===parentIndent){
      const match=/^([A-Za-z0-9_.-]{1,128}):(?:[ ]+(.*)|$)/u.exec(line.slice(parentIndent))
      requireSkill(match,'YAML 元数据字段格式无效')
      current={key:match[1],raw:match[2]||'',children:[]}
      groups.push(current)
    }else{
      requireSkill(n>parentIndent&&current,'YAML 元数据缩进无效')
      current.children.push(line)
    }
  }
  return groups
}
function validatePlain(value){
  requireSkill(!/^[%&*!\[\]{},|>@`]/u.test(value)&&!/^[-?:](?:\s|$)/u.test(value)&&
    !/:(?:\s|$)/u.test(value),'不支持 YAML 锚点、别名、标签、集合或非字符串字段')
  return value
}
function quotedEnd(text){
  const quote=text[0]
  for(let i=1;i<text.length;i++){
    if(quote==='"'&&text[i]==='\\'){i++;continue}
    if(text[i]===quote){
      if(quote==="'"&&text[i+1]==="'"){i++;continue}
      return i
    }
  }
  return -1
}
const yamlEscapes=Object.freeze({
  '0':'\0',a:'\x07',b:'\b',t:'\t',n:'\n',v:'\x0b',f:'\f',r:'\r',e:'\x1b',
  ' ':' ','"':'"','/':'/','\\':'\\',N:'\u0085',_:'\u00a0',L:'\u2028',P:'\u2029'
})
function parseQuoted(text){
  const quote=text[0],end=quotedEnd(text)
  requireSkill(end>=0,'YAML 引号字符串未闭合')
  const tail=text.slice(end+1)
  requireSkill(!tail.trim()||/^\s+#/.test(tail),'YAML 引号字符串后存在无效字符')
  const contents=text.slice(1,end)
  if(quote==="'")return contents.replace(/''/g,"'")
  let result=''
  for(let i=0;i<contents.length;i++){
    const char=contents[i]
    if(char!=='\\'){result+=char;continue}
    const escape=contents[++i]
    if(Object.hasOwn(yamlEscapes,escape)){result+=yamlEscapes[escape];continue}
    const digits=escape==='x'?2:escape==='u'?4:escape==='U'?8:0
    requireSkill(digits>0,'YAML 双引号字符串或转义无效')
    const hex=contents.slice(i+1,i+1+digits)
    requireSkill(hex.length===digits&&/^[\da-f]+$/i.test(hex),'YAML Unicode 转义无效')
    const point=parseInt(hex,16)
    requireSkill(point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff),'YAML Unicode 转义无效')
    result+=String.fromCodePoint(point);i+=digits
  }
  return result
}
function quotedScalar(raw,children,parentIndent){
  let text=raw.trim(),pending=0,closed=quotedEnd(text)>=0
  for(const line of children){
    if(closed){
      requireSkill(blank(line)||comment(line),'YAML 引号字符串后存在无效续行')
      continue
    }
    if(blank(line)){pending++;continue}
    requireSkill(indent(line)>parentIndent,'YAML 引号字符串缩进无效')
    // A backslash-newline continuation needs additional YAML semantics;
    // reject that rare form rather than silently changing the value.
    if(text[0]==='"')requireSkill(!/(?:^|[^\\])(?:\\\\)*\\$/.test(text),'暂不支持 YAML 双引号反斜杠跨行续写')
    text+=(pending?'\n'.repeat(pending):' ')+line.trim()
    pending=0;closed=quotedEnd(text)>=0
  }
  return parseQuoted(text)
}
function parseBlock(indicator,children,parentIndent){
  const style=indicator[0],suffix=indicator.slice(1)
  requireSkill(/^(?:[-+][1-9]?|[1-9][-+]?|)$/.test(suffix),'YAML 块字符串标记无效')
  const digit=Number(suffix.match(/[1-9]/)?.[0]||0)
  const chomp=suffix.match(/[-+]/)?.[0]||''
  const content=[]
  let ended=false
  for(const line of children){
    if(comment(line)&&indent(line)<=parentIndent){ended=true;continue}
    if(ended&&!blank(line))throw new SkillError('YAML 块字符串缩进无效')
    if(!ended)content.push(line)
  }
  const first=content.find(line=>!blank(line))
  if(first===undefined)return ''
  const width=digit?parentIndent+digit:indent(first)
  requireSkill(width>parentIndent,'YAML 块字符串缺少缩进')
  const lines=content.map(line=>{
    if(blank(line))return {text:'',more:false}
    const n=indent(line)
    requireSkill(n>=width,'YAML 块字符串缩进无效')
    return {text:line.slice(width),more:n>width}
  })
  let value=''
  if(style==='|')value=lines.map(line=>line.text).join('\n')+'\n'
  else{
    let hasContent=false,previousMore=false
    for(let i=0;i<lines.length;i++){
      const line=lines[i]
      value+=line.text
      if(line.text){hasContent=true;previousMore=line.more}
      const next=lines[i+1]
      if(!next){value+='\n';break}
      if(line.text&&next.text&&!line.more&&!next.more)value+=' '
      else if(!line.text&&next.text&&hasContent&&!previousMore&&!next.more){
        // A run of N blank lines between ordinary folded paragraphs
        // preserves N newlines rather than N+1.
      }else value+='\n'
    }
  }
  if(chomp==='-')return value.replace(/\n+$/,'')
  if(chomp!=='+')return value.replace(/\n*$/,'\n')
  return value
}
function scalar(raw,children,parentIndent){
  const first=plainComment(raw.trim())
  if(first[0]==='|'||first[0]==='>')return parseBlock(first,children,parentIndent)
  if(raw.trimStart().startsWith('"')||raw.trimStart().startsWith("'"))
    return quotedScalar(raw.trim(),children,parentIndent)
  if(!first){const i=children.findIndex(line=>!blank(line)&&!comment(line));if(i>=0&&/^["']/.test(children[i].trim()))return quotedScalar(children[i].trim(),children.slice(i+1),parentIndent)}
  const pieces=[]
  if(first)pieces.push(validatePlain(first))
  let pending=0
  for(const line of children){
    if(blank(line)){if(pieces.length)pending++;continue}
    if(comment(line))continue
    requireSkill(indent(line)>parentIndent,'YAML 字符串缩进无效')
    const piece=plainComment(line.trim())
    if(!piece)continue
    if(pieces.length)pieces.push(pending?'\n'.repeat(pending):' ')
    pieces.push(validatePlain(piece));pending=0
  }
  const joined=pieces.join('')
  if(joined.startsWith('"')||joined.startsWith("'"))return parseQuoted(joined)
  return joined
}
function parseMetadata(group){
  const raw=plainComment(group.raw.trim())
  const children=group.children.filter(line=>!blank(line)&&!comment(line))
  if(raw==='{}'){
    requireSkill(children.length===0,'YAML metadata 格式无效')
    return
  }
  requireSkill(!raw&&children.length>0,'YAML metadata 必须为平坦字符串映射')
  const level=indent(children[0])
  requireSkill(level>0,'YAML metadata 缩进无效')
  const seen=new Set()
  for(const nested of splitFields(group.children,level)){
    requireSkill(!seen.has(nested.key)&&!['__proto__','prototype','constructor','<<'].includes(nested.key),
      'YAML metadata 存在重复或不安全字段')
    seen.add(nested.key)
    const value=scalar(nested.raw,nested.children,level)
    requireSkill(typeof value==='string'&&value.length<=2048&&!descriptorControl.test(value),'YAML metadata 字符串无效')
  }
}
function metadataFrom(boundary,folder){
  const text=decode(boundary.header,'技能元数据')
  requireSkill(!/\r(?!\n)/u.test(text),'技能元数据换行格式无效')
  const lines=text.split(/\r?\n/)
  // The final empty split slot is not an actual additional YAML blank line.
  if(lines.at(-1)==='')lines.pop()
  requireSkill(lines.length<=skillLimits.headerLines,'技能元数据行数超过上限')
  const seen=new Set(),values={}
  for(const group of splitFields(lines,0)){
    requireSkill(allowedFields.has(group.key),'存在不支持的技能元数据字段')
    requireSkill(!seen.has(group.key),'技能元数据存在重复字段')
    seen.add(group.key)
    if(group.key==='metadata'){parseMetadata(group);continue}
    const value=scalar(group.raw,group.children,0)
    requireSkill(typeof value==='string'&&value.length<=2048&&!descriptorControl.test(value),'技能元数据字符串无效')
    values[group.key]=value
  }
  requireSkill(validName(values.name)&&values.name===folder,'技能名称须匹配目录名，且符合小写字母、数字和连字符规范')
  requireSkill(typeof values.description==='string'&&values.description.trim().length>0&&values.description.length<=1024,
    '技能描述须为 1–1024 字符的非空文字')
  if(seen.has('compatibility'))requireSkill(values.compatibility.trim().length>0&&values.compatibility.length<=500,'技能兼容性说明无效')
  // license, compatibility, metadata and especially allowed-tools are inert
  // documentation only. They never authorize a tool or script.
  return {name:values.name,description:values.description}
}

// Install/creation use exactly the runtime parser before publishing any file.
export function inspectSkillDocument(bytes,folder){
  requireSkill(Buffer.isBuffer(bytes)&&bytes.length<=skillLimits.skillBytes,'技能文件超过读取上限')
  const boundary=headerBoundary(bytes.subarray(0,skillLimits.headerBytes),bytes.length<=skillLimits.headerBytes)
  requireSkill(boundary,'技能元数据超过读取上限')
  const metadata=metadataFrom(boundary,folder),body=decode(bytes.subarray(boundary.bodyOffset),'技能正文')
  requireSkill(!!body.trim(),'技能正文不能为空')
  return {...metadata,body}
}
export function readInstallFile(root,relative){
  const primary=relative==='SKILL.md',limit=primary?skillLimits.skillBytes:skillLimits.resourceBytes
  requireSkill(primary||!relative.split('/').some(part=>secretResourceName.test(part)),'不允许安装受保护的凭证文件')
  return checkedFile(root,relative,limit,(fd,identity)=>{
    const bytes=readExact(fd,identity.size,limit)
    decode(bytes,'技能文件')
    return bytes
  }).result
}
function sourceDirectory(source,requestedRoot){
  if(!requestedRoot)return null
  let root
  try{root=workspaceRoot(requestedRoot)}
  catch(err){
    if(source==='global'&&err?.code==='ENOENT')return null
    throw new SkillError('技能根目录无法安全访问')
  }
  const rootStat=fs.lstatSync(root)
  requireSkill(rootStat.isDirectory()&&!rootStat.isSymbolicLink(),'技能根目录无法安全访问')
  let baseRelative='.'
  if(source==='project'){
    for(const p of ['.agents','.agents/skills']){
      let found
      try{found=safePath(root,p,{kind:'directory',allowMissing:true})}
      catch{throw new SkillError('项目技能目录无法安全访问')}
      if(!found.stat)return null
    }
    baseRelative='.agents/skills'
  }
  const base=safePath(root,baseRelative,{kind:'directory',allowRoot:true})
  return {root,rootIdentity:dirIdentity(rootStat),baseRelative,basePath:base.path,baseIdentity:dirIdentity(base.stat)}
}
function readEntries(base){
  let fd
  try{
    fd=fs.opendirSync(base.basePath)
    const entries=[]
    let e
    while((e=fd.readSync())!==null){
      if(entries.length>=skillLimits.entriesPerSource)
        throw new SkillError('技能目录条目超过扫描上限，未继续扫描该来源')
      entries.push(e)
    }
    return entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  }catch(err){
    if(err instanceof SkillError)throw err
    throw new SkillError('技能目录无法安全读取')
  }finally{if(fd)fd.closeSync()}
}
function makeRelative(base,name){return base==='.'?name:base+'/'+name}
function addIssue(catalog,source,name,message){
  if(catalog.issues.length>=skillLimits.issues){
    catalog.issues[skillLimits.issues-1]={source,message:'技能发现问题超过显示上限，其他问题未列出'}
    return
  }
  catalog.issues.push({source,...(validName(name)?{name}:{}),message})
}
function discoverSource(catalog,source,requestedRoot){
  if(!requestedRoot)return
  let base,entries
  try{
    base=sourceDirectory(source,requestedRoot)
    if(!base)return
    entries=readEntries(base)
  }catch(err){
    addIssue(catalog,source,null,failMessage(err,'技能目录无法安全访问'));return
  }
  if(source==='project')catalog._projectRoot=base.root
  let count=0
  for(const entry of entries){
    if(!entry.isDirectory()&&!entry.isSymbolicLink())continue
    const name=entry.name
    if(!validName(name)){addIssue(catalog,source,null,'已跳过不符合技能目录命名规范的条目');continue}
    if(count>=skillLimits.skillsPerSource){
      addIssue(catalog,source,null,'技能数量超过扫描上限，后续条目未继续扫描');break
    }
    const dirRelative=makeRelative(base.baseRelative,name)
    const skillRelative=dirRelative+'/SKILL.md'
    try{
      const skillDir=safePath(base.root,dirRelative,{kind:'directory'})
      const checked=checkedFile(base.root,skillRelative,skillLimits.skillBytes,(fd,identity)=>readHeader(fd,identity.size))
      const parsed=metadataFrom(checked.result,name)
      catalog.skills.push({id:source+':'+name,name,description:parsed.description,source,
        relative:skillRelative,shadowed:false,effective:true,
        _ref:{root:base.root,rootIdentity:base.rootIdentity,baseRelative:base.baseRelative,
          basePath:base.basePath,baseIdentity:base.baseIdentity,dirRelative,dirPath:skillDir.path,
          dirIdentity:dirIdentity(skillDir.stat),skillRelative,fileIdentity:checked.identity,headerDigest:checked.result.digest}})
      count++
    }catch(err){addIssue(catalog,source,name,failMessage(err,'技能文件无法安全访问'))}
  }
}
export function discoverFileSkills(globalRoot,projectRoot=''){
  const catalog={skills:[],issues:[],_projectRoot:projectRoot||''}
  discoverSource(catalog,'global',globalRoot)
  discoverSource(catalog,'project',projectRoot)
  const projectNames=new Set(catalog.skills.filter(s=>s.source==='project').map(s=>s.name))
  for(const entry of catalog.skills)if(entry.source==='global'&&projectNames.has(entry.name)){
    entry.shadowed=true;entry.effective=false
  }
  catalog.skills.sort((a,b)=>a.name===b.name?(a.source==='project'?-1:1):a.name<b.name?-1:1)
  return catalog
}
// System entries lead both the picker and bounded model catalog. They cannot
// shadow or be shadowed through a path: loading requires the exact source ID.
export function discoverSkills(globalRoot,projectRoot=''){
  const catalog=discoverFileSkills(globalRoot,projectRoot)
  catalog.skills.unshift(...systemSkillMetadata)
  return catalog
}
function redactLocalPaths(text,ref){
  let clean=String(text??'')
  // Do not disclose private absolute catalog locations even if a skill
  // accidentally mentions them in its metadata description.
  const known=[ref?.dirPath,ref?.basePath,ref?.root].filter(Boolean).sort((a,b)=>b.length-a.length)
  for(const absolute of known)for(const spelling of [absolute,absolute.replace(/\\/g,'/')]){
    const escaped=spelling.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&')
    clean=clean.replace(new RegExp(escaped,'gi'),'[本机路径]')
  }
  return clean.replace(/(^|[^A-Za-z0-9:])(?:[A-Za-z]:[\\/]|\\\\|\/\/)[^\s"'`<>|,;)]*/gu,'$1[本机路径]')
}
export function publicSkillCatalog(catalog){
  return {
    skills:(catalog?.skills||[]).map(({id,name,description,source,relative,shadowed,effective,_ref})=>
      ({id,name,description:redactLocalPaths(description,_ref),source,relative,shadowed:!!shadowed,effective:!!effective})),
    issues:(catalog?.issues||[]).map(({source,name,message})=>({source,...(name?{name}:{}),message:redactLocalPaths(message)}))
  }
}
function effectiveSkill(catalog,id){
  requireSkill(typeof id==='string'&&id.length<=80,'技能标识无效')
  requireSkill(Array.isArray(catalog?.skills),'技能目录无效')
  const matches=catalog.skills.filter(s=>s?.id===id)
  requireSkill(matches.length===1,'未找到当前技能目录中的技能')
  const skill=matches[0]
  requireSkill(skill.effective===true&&skill.shadowed!==true,'同名项目技能已覆盖此全局技能')
  if(skill.source==='system'){
    requireSkill(isSystemSkill(skill),'系统技能标识无效');return skill
  }
  requireSkill(validName(skill.name)&&['project','global'].includes(skill.source)&&
    skill.id===skill.source+':'+skill.name,'技能标识无效')
  return skill
}
function revalidate(skill){
  const ref=skill._ref
  try{
    requireSkill(ref&&typeof ref.root==='string','技能目录引用无效')
    const root=workspaceRoot(ref.root)
    requireSkill(samePath(root,ref.root)&&sameDir(dirIdentity(fs.lstatSync(root)),ref.rootIdentity),'技能根目录已变更，请刷新技能目录')
    const baseRelative=skill.source==='project'?'.agents/skills':'.'
    const dirRelative=makeRelative(baseRelative,skill.name)
    const skillRelative=dirRelative+'/SKILL.md'
    requireSkill(ref.baseRelative===baseRelative&&ref.dirRelative===dirRelative&&ref.skillRelative===skillRelative,
      '技能目录引用无效')
    const base=safePath(root,baseRelative,{kind:'directory',allowRoot:true})
    const dir=safePath(root,dirRelative,{kind:'directory'})
    requireSkill(samePath(base.path,ref.basePath)&&sameDir(dirIdentity(base.stat),ref.baseIdentity)&&
      samePath(dir.path,ref.dirPath)&&sameDir(dirIdentity(dir.stat),ref.dirIdentity),
      '技能目录已变更，请刷新技能目录')
    const file=safePath(root,skillRelative,{kind:'file'})
    requireSkill(sameFile(fileIdentity(file.stat),ref.fileIdentity),'技能已变更，请刷新技能目录后重试')
    return {root,dir,relative:skillRelative}
  }catch(err){
    if(err instanceof SkillError)throw err
    throw new SkillError('技能目录无法安全访问，请刷新技能目录')
  }
}
function validateHeader(boundary,skill){
  const actual=metadataFrom(boundary,skill.name)
  requireSkill(boundary.digest===skill._ref.headerDigest&&actual.description===skill.description,
    '技能元数据已变更，请刷新技能目录')
}
export function loadSkill(catalog,id){
  const skill=effectiveSkill(catalog,id)
  if(skill.source==='system')return systemSkillText(skill)
  const {root,relative}=revalidate(skill)
  const checked=checkedFile(root,relative,skillLimits.skillBytes,(fd,identity)=>{
    const bytes=readExact(fd,identity.size,skillLimits.skillBytes)
    const boundary=headerBoundary(bytes.subarray(0,Math.min(bytes.length,skillLimits.headerBytes)),bytes.length<=skillLimits.headerBytes)
    requireSkill(boundary,'技能元数据超过读取上限')
    validateHeader(boundary,skill)
    return decode(bytes.subarray(boundary.bodyOffset),'技能正文')
  },skill._ref.fileIdentity)
  revalidate(skill)
  return '【技能 '+skill.id+'｜'+(skill.source==='project'?'当前项目':'Manbo 全局')+'；仅提供指令文本，不授予执行权限】\n'+checked.result
}
export function readSkillResource(catalog,id,relative){
  const skill=effectiveSkill(catalog,id)
  requireSkill(skill.source!=='system','系统技能为内置指引，没有附加资源')
  requireSkill(typeof relative==='string'&&relative.length>0&&relative.length<=512&&relative.split(/[\\/]/).length<=12&&
    !relative.split(/[\\/]/).some(part=>secretResourceName.test(part))&&relative.toLowerCase()!=='skill.md','技能资源路径无效或属于受保护的凭证文件')
  const current=revalidate(skill)
  // A resource from a stale skill activation is not allowed, even if its
  // relative name still resolves; refresh and explicitly load the skill.
  checkedFile(current.root,current.relative,skillLimits.skillBytes,(fd,identity)=>{
    const boundary=readHeader(fd,identity.size);validateHeader(boundary,skill)
  },skill._ref.fileIdentity)
  const dirRoot=current.dir.path
  let file
  try{file=safePath(dirRoot,relative,{kind:'file'})}
  catch{throw new SkillError('技能资源无法安全访问')}
  requireSkill(file.relative.toLowerCase()!=='skill.md','请使用加载技能功能读取 SKILL.md')
  const checked=checkedFile(dirRoot,file.relative,skillLimits.resourceBytes,(fd,identity)=>
    decode(readExact(fd,identity.size,skillLimits.resourceBytes),'技能资源'))
  const after=revalidate(skill)
  requireSkill(samePath(after.dir.path,dirRoot)&&sameDir(dirIdentity(after.dir.stat),skill._ref.dirIdentity),
    '技能目录已变更，请刷新技能目录')
  return '【技能资源 '+skill.id+' / '+file.relative+'｜只读文本】\n'+checked.result
}
