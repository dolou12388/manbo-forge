import fs from 'node:fs'
import path from 'node:path'
import {Worker} from 'node:worker_threads'
import {workspaceRoot,safePath,isProtectedSegment} from './workspace-paths.mjs'

const limits=Object.freeze({
  elapsedMs:8000, entries:10000, dirs:1500, depth:28,
  fileBytes:256*1024, readBytes:16*1024*1024, results:100, outputBytes:32*1024,
  ignoreBytes:32*1024, ignoreRules:256, activeRules:512, patternChars:512, regexLineChars:8192
})
const hardExcluded=name=>isProtectedSegment(name)||name.toLowerCase()==='node_modules'
const abortError=signal=>{signal?.throwIfAborted()}
const fold=value=>value.toLowerCase()
class SearchLimit extends Error{}
class IgnoreError extends Error{}
function bound(b,signal){
  abortError(signal)
  if(Date.now()>=b.deadline)throw new SearchLimit('达到搜索时限')
}

// Open and read only a bounded ordinary file after the path has been checked.
// Re-check path identity on the descriptor before reading; this is best effort
// against concurrent changes, not an OS sandbox.
function readChecked(root,target,max){
  if(!target.stat?.isFile()||target.stat.size>max)return null
  let fd
  try{
    fd=fs.openSync(target.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    const opened=fs.fstatSync(fd)
    const now=safePath(root,target.relative,{kind:'file'})
    if(!opened.isFile()||opened.nlink!==1||opened.size>max||
      opened.dev!==target.stat.dev||opened.ino!==target.stat.ino||
      opened.dev!==now.stat.dev||opened.ino!==now.stat.ino)return null
    // Allocate just the observed file size plus one detection byte, rather
    // than allocating the maximum for each small source file.
    const bytes=Buffer.allocUnsafe(opened.size+1)
    let total=0
    while(total<bytes.length){
      const n=fs.readSync(fd,bytes,total,bytes.length-total,null)
      if(!n)break
      total+=n
    }
    if(total!==opened.size||fs.fstatSync(fd).size!==opened.size)return null
    return bytes.subarray(0,total)
  }catch{return null}
  finally{if(fd!==undefined)fs.closeSync(fd)}
}
function asText(bytes){
  if(!bytes||bytes.includes(0))return null
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{return null}
}

// Gitignore component wildmatch with deterministic dynamic programming;
// no user-controlled regex is constructed from ignore patterns.
function compileComponent(input){
  const chars=Array.from(fold(input))
  const tokens=[]
  for(let i=0;i<chars.length;i++){
    const c=chars[i]
    if(c==='\\'){
      if(++i>=chars.length)throw new IgnoreError('忽略规则中的转义不完整')
      tokens.push({type:'literal',char:chars[i]})
    }else if(c==='*'){
      if(tokens.at(-1)?.type!=='star')tokens.push({type:'star'})
    }else if(c==='?')tokens.push({type:'one'})
    else if(c==='['){
      let j=i+1,negate=false
      if(chars[j]==='!'||chars[j]==='^'){negate=true;j++}
      const terms=[]
      const readChar=()=>{
        if(chars[j]==='\\'){j++;if(j>=chars.length)throw new IgnoreError('忽略字符类中的转义无效')}
        return chars[j++]
      }
      if(chars[j]===']')terms.push([readChar(),']'])
      while(j<chars.length&&chars[j]!==']'){
        if(chars[j]==='['&&(chars[j+1]===':'||chars[j+1]==='.'||chars[j+1]==='='))
          throw new IgnoreError('暂不支持 POSIX 忽略字符类')
        const first=readChar()
        if(chars[j]==='-'&&j+1<chars.length&&chars[j+1]!==']'){j++;terms.push([first,readChar()])}
        else terms.push([first,first])
      }
      if(j>=chars.length||!terms.length)throw new IgnoreError('忽略字符类不完整')
      tokens.push({type:'class',negate,terms})
      i=j
    }else tokens.push({type:'literal',char:c})
  }
  const literal=tokens.every(t=>t.type==='literal')?tokens.map(t=>t.char).join(''):null
  return {tokens,literal}
}
function componentMatches(component,value){
  value=fold(value)
  if(component.literal!==null)return component.literal===value
  const chars=Array.from(value)
  let prev=new Uint8Array(chars.length+1);prev[0]=1
  for(const token of component.tokens){
    const next=new Uint8Array(chars.length+1)
    if(token.type==='star'){
      next[0]=prev[0]
      for(let i=1;i<=chars.length;i++)next[i]=prev[i]||next[i-1]?1:0
    }else{
      for(let i=1;i<=chars.length;i++){
        if(!prev[i-1])continue
        const c=chars[i-1]
        let yes=token.type==='one'||(token.type==='literal'&&token.char===c)
        if(token.type==='class'){
          yes=token.terms.some(([lo,hi])=>c>=lo&&c<=hi)
          if(token.negate)yes=!yes
        }
        if(yes)next[i]=1
      }
    }
    prev=next
  }
  return !!prev[chars.length]
}
function trimUnescapedSpaces(s){
  while(s.endsWith(' ')){
    let n=0;for(let i=s.length-2;i>=0&&s[i]==='\\';i--)n++
    if(n%2)break
    s=s.slice(0,-1)
  }
  return s
}
function compileIgnore(text,base){
  const rules=[]
  const baseParts=base==='.'?[]:base.split('/').map(fold)
  for(let line of text.split(/\r\n|\n|\r/)){
    line=trimUnescapedSpaces(line)
    if(!line||line.startsWith('#'))continue
    let negated=false
    if(line.startsWith('!')){negated=true;line=line.slice(1)}
    if(!line)continue
    if(line.length>limits.patternChars||line.includes('\\/'))
      throw new IgnoreError('忽略规则过长或包含暂不支持的转义分隔符')
    let directoryOnly=false,anchored=false
    if(line.endsWith('/')){directoryOnly=true;line=line.slice(0,-1)}
    if(line.startsWith('/')){anchored=true;line=line.slice(1)}
    if(!line)continue
    const basename=!anchored&&!line.includes('/')
    const raw=line.split('/')
    if(raw.some(x=>!x))throw new IgnoreError('忽略规则路径分隔符无效')
    const parts=raw.map((component,i)=>!basename&&component==='**'?
      {globstar:true,oneOrMore:i===raw.length-1&&i>0}:compileComponent(component))
    rules.push({base:baseParts,negated,directoryOnly,basename,parts})
    if(rules.length>limits.ignoreRules)throw new IgnoreError('单个忽略文件规则数量过多')
  }
  return rules
}
function segmentsMatch(parts,value){
  // Each complete "**" component matches any number of directories; a
  // trailing "/**" needs at least one child, not the parent itself.
  let prev=new Uint8Array(value.length+1);prev[0]=1
  for(const component of parts){
    const next=new Uint8Array(value.length+1)
    if(component.globstar){
      if(!component.oneOrMore)next[0]=prev[0]
      for(let i=1;i<=value.length;i++)next[i]=next[i-1]||prev[component.oneOrMore?i-1:i]||
        (!component.oneOrMore&&prev[i-1])?1:0
    }else{
      for(let i=1;i<=value.length;i++)if(prev[i-1]&&componentMatches(component,value[i-1]))next[i]=1
    }
    prev=next
  }
  return !!prev[value.length]
}
function ignored(rules,relative,isDir,b,signal){
  const pieces=relative.split('/').map(fold)
  let result=false
  for(const rule of rules){
    bound(b,signal)
    if(rule.directoryOnly&&!isDir)continue
    if(pieces.length<=rule.base.length||!rule.base.every((p,i)=>pieces[i]===p))continue
    const value=pieces.slice(rule.base.length)
    const match=rule.basename?componentMatches(rule.parts[0],value.at(-1)):segmentsMatch(rule.parts,value)
    if(match)result=!rule.negated
  }
  return result
}
function nestedRules(root,dirRel,parents,b,signal){
  bound(b,signal)
  let target
  try{target=safePath(root,dirRel==='.'?'.gitignore':dirRel+'/.gitignore',{kind:'file',allowMissing:true})}
  catch{throw new IgnoreError('忽略规则文件不可安全访问')}
  if(!target.stat)return parents
  const remaining=limits.readBytes-b.readBytes
  if(remaining<=0)throw new SearchLimit('达到读取字节上限')
  const bytes=readChecked(root,target,Math.min(remaining,limits.ignoreBytes))
  const text=asText(bytes)
  if(text===null)throw new IgnoreError('忽略规则文件不是可安全读取的有限 UTF-8 文本')
  b.readBytes+=bytes.length
  const rules=parents.concat(compileIgnore(text,dirRel))
  if(rules.length>limits.activeRules)throw new IgnoreError('累计忽略规则数量过多')
  return rules
}

// Arbitrary JS regex runs only in an isolated worker using bounded input.
// The parent timer terminates even a catastrophic backtracking expression.
// Search tools commonly receive a leading PCRE-style global modifier from
// models/grep. Convert only an unambiguous prefix to JS flags. Scoped or
// mid-pattern groups retain the runtime's native syntax/validation.
function regexParameters(query,caseSensitive){
  let source=query
  const flags=new Set(caseSensitive?[]:['i'])
  for(;;){
    const prefix=/^\(\?([ims]*)(?:-([ims]+))?\)/.exec(source)
    if(!prefix||!prefix[1]&&!prefix[2])break
    const enabled=prefix[1],disabled=prefix[2]||''
    if(new Set(enabled+disabled).size!==enabled.length+disabled.length)throw Error('invalid modifier')
    for(const flag of enabled)flags.add(flag)
    for(const flag of disabled)flags.delete(flag)
    source=source.slice(prefix[0].length)
  }
  if(!source)throw Error('empty regex')
  return {source,flags:[...'ims'].filter(flag=>flags.has(flag)).join('')}
}
const regexWorkerSource=`
  const {parentPort,workerData}=require('node:worker_threads')
  let regex,error
  try{regex=new RegExp(workerData.source,workerData.flags)}
  catch{error='正则表达式无效'}
  parentPort.on('message',({lines,max})=>{
    if(error){parentPort.postMessage({error});return}
    const found=[]
    for(const entry of lines){
      const match=regex.exec(entry.text)
      if(match){found.push({line:entry.line,at:match.index,size:match[0].length});if(found.length>=max)break}
    }
    parentPort.postMessage({found})
  })
`
class RegexMatcher{
  constructor(spec){
    this.worker=new Worker(regexWorkerSource,{eval:true,execArgv:[],resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8,stackSizeMb:4},workerData:spec})
    this.worker.on('error',()=>{})
    this.first=true
  }
  async match(lines,max,deadline,signal){
    abortError(signal)
    const timeout=Math.min(this.first?600:400,Math.max(1,deadline-Date.now()))
    this.first=false
    const worker=this.worker
    return await new Promise((resolve,reject)=>{
      let settled=false,timer
      const finish=(err,value)=>{
        if(settled)return;settled=true
        clearTimeout(timer)
        worker.removeListener('message',onMessage)
        worker.removeListener('error',onError)
        worker.removeListener('exit',onExit)
        signal?.removeEventListener('abort',onAbort)
        err?reject(err):resolve(value)
      }
      const onMessage=value=>value?.error?finish(Error(value.error)):finish(null,value.found)
      const onError=()=>finish(Error('正则搜索工作线程失败'))
      const onExit=()=>finish(Error('正则搜索工作线程意外结束'))
      const onAbort=()=>finish(signal.reason||Error('搜索已取消'))
      worker.once('message',onMessage)
      worker.once('error',onError)
      worker.once('exit',onExit)
      signal?.addEventListener('abort',onAbort,{once:true})
      timer=setTimeout(()=>finish(new SearchLimit('正则匹配时间过长，已安全中止')),timeout)
      try{worker.postMessage({lines,max})}catch{finish(Error('无法提交正则搜索'))}
    })
  }
  async close(){try{await this.worker.terminate()}catch{}}
}
function snippet(line,at=0,size=0){
  const start=Math.max(0,at-90)
  const end=Math.min(line.length,Math.max(start+320,Math.min(at+size+60,start+640)))
  return (start?'…':'')+line.slice(start,end).replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ')+(end<line.length?'…':'')
}
function emit(out,b,line,max){
  if(out.length>=max)throw new SearchLimit('达到结果数量上限')
  const bytes=Buffer.byteLength(line)+1
  if(b.outputBytes+bytes>limits.outputBytes-1024)throw new SearchLimit('达到输出字节上限')
  out.push(line);b.outputBytes+=bytes
}
export async function searchWorkspace(workspace,args={},signal,assertScope){
  abortError(signal)
  const root=workspaceRoot(workspace)
  const {mode='text',query,path:scope='.',caseSensitive=false,maxResults=80}=args
  if(!['name','text','regex'].includes(mode)||typeof query!=='string'||
    !query.length||query.length>(mode==='regex'?256:512)||/[\0\r\n]/.test(query)||
    typeof caseSensitive!=='boolean'||!Number.isInteger(maxResults)||maxResults<1||maxResults>limits.results)
    throw Error('搜索参数无效（名称/全文/正则，最多 100 条，查询必须为非空单行文本）')
  // Validate regex syntax on the parent without running it; worker performs matches.
  let regexSpec
  if(mode==='regex'){
    try{regexSpec=regexParameters(query,caseSensitive);new RegExp(regexSpec.source,regexSpec.flags)}
    catch{throw Error('正则表达式无效；请修正模式或改用文本搜索（支持开头 (?i) 等修饰）')}
  }
  const selected=safePath(root,scope,{allowRoot:true})
  const b={deadline:Date.now()+limits.elapsedMs,entries:0,dirs:0,files:0,readBytes:0,
    ignored:0,skipped:0,skippedRules:0,longLines:0,outputBytes:0}
  const out=[]
  let matcher,stop=''
  const needle=caseSensitive?query:fold(query)
  const add=(line)=>emit(out,b,line,maxResults)
  const intervalYield=async()=>{
    if(b.entries%32===0){await new Promise(resolve=>setImmediate(resolve));assertScope?.()}
    bound(b,signal)
  }
  async function inspectFile(target){
    assertScope?.();bound(b,signal);b.files++
    if(mode==='name'){
      const file=target.relative.split('/').at(-1)
      if((caseSensitive?file:fold(file)).includes(needle))add(target.relative)
      return
    }
    const remaining=limits.readBytes-b.readBytes
    if(remaining<=0)throw new SearchLimit('达到读取字节上限')
    if(target.stat.size>limits.fileBytes){b.skipped++;return}
    if(target.stat.size>remaining)throw new SearchLimit('达到读取字节上限')
    const bytes=readChecked(root,target,Math.min(remaining,limits.fileBytes))
    if(!bytes){b.skipped++;return}
    b.readBytes+=bytes.length
    const text=asText(bytes)
    if(text===null){b.skipped++;return}
    const lines=text.split(/\r\n|\n|\r/)
    if(mode==='text'){
      for(let i=0;i<lines.length;i++){
        if(i%128===0)bound(b,signal)
        const at=(caseSensitive?lines[i]:fold(lines[i])).indexOf(needle)
        if(at>=0)add(target.relative+':'+(i+1)+': '+snippet(lines[i],at,query.length))
      }
    }else{
      const batch=[]
      const flush=async()=>{
        if(!batch.length)return
        bound(b,signal)
        const remainingResults=maxResults-out.length
        if(remainingResults<=0)throw new SearchLimit('达到结果数量上限')
        const found=await matcher.match(batch,remainingResults,b.deadline,signal)
        for(const {line,at,size} of found)add(target.relative+':'+line+': '+snippet(lines[line-1],at,size))
        batch.length=0
      }
      for(let i=0;i<lines.length;i++){
        if(lines[i].length>limits.regexLineChars){b.longLines++;continue}
        batch.push({line:i+1,text:lines[i]})
        if(batch.length===128)await flush()
      }
      await flush()
    }
  }
  async function walk(dirRel,parents,depth){
    bound(b,signal)
    if(depth>limits.depth)throw new SearchLimit('达到目录深度上限')
    assertScope?.();if(++b.dirs>limits.dirs)throw new SearchLimit('达到目录数量上限')
    let rules,target,dir
    try{
      target=safePath(root,dirRel,{kind:'directory',allowRoot:true})
      rules=nestedRules(root,dirRel,parents,b,signal)
      dir=fs.opendirSync(target.path)
    }catch(err){
      if(err instanceof SearchLimit||signal?.aborted)throw err
      if(err instanceof IgnoreError)b.skippedRules++
      else b.skipped++
      return
    }
    try{
      let ent
      while((ent=dir.readSync())!==null){
        if(++b.entries>limits.entries)throw new SearchLimit('达到路径数量上限')
        await intervalYield()
        if(hardExcluded(ent.name)||ent.isSymbolicLink()){b.ignored++;continue}
        const rel=dirRel==='.'?ent.name:dirRel+'/'+ent.name
        let item
        try{item=safePath(root,rel)}catch{b.skipped++;continue}
        if(ignored(rules,item.relative,item.stat.isDirectory(),b,signal)){b.ignored++;continue}
        if(item.stat.isDirectory())await walk(item.relative,rules,depth+1)
        else if(item.stat.isFile())await inspectFile(item)
      }
    }finally{dir.closeSync()}
  }
  try{
    if(mode==='regex')matcher=new RegexMatcher(regexSpec)
    // Enforce inherited ignore rules even when a subdirectory or a file was
    // explicitly supplied as the search scope. Like Git, ignored parents are
    // pruned: re-include a parent to allow rules inside its descendants.
    const components=selected.relative==='.'?[]:selected.relative.split('/')
    let rules=[],prefix='.'
    for(let i=0;i<components.length;i++){
      rules=nestedRules(root,prefix,rules,b,signal)
      const rel=prefix==='.'?components[i]:prefix+'/'+components[i]
      const isDir=i<components.length-1||selected.stat.isDirectory()
      if(hardExcluded(components[i])||ignored(rules,rel,isDir,b,signal)){
        b.ignored++
        stop='指定范围被忽略规则或硬性排除策略排除'
        break
      }
      prefix=rel
    }
    if(!stop){
      if(selected.stat.isDirectory())await walk(selected.relative,rules,0)
      else await inspectFile(selected)
    }
  }catch(err){
    if(err instanceof SearchLimit)stop=err.message
    else if(err instanceof IgnoreError){b.skippedRules++;stop='无法安全应用指定范围的忽略规则，已停止'}
    else throw err
  }finally{if(matcher)await matcher.close()}
  abortError(signal)
  const summary='搜索结果 '+out.length+' 条；检查 '+b.entries+' 条路径 / '+b.files+' 个文件；忽略 '+b.ignored+
    '；跳过 '+b.skipped+'（不可访问、链接、过大或非 UTF-8 文本）；忽略规则不可安全读取的目录 '+b.skippedRules+
    (b.longLines?'；正则跳过过长行 '+b.longLines:'')+(stop?'；'+stop+'（结果可能不完整）':b.skippedRules?'；部分目录无法安全应用忽略规则（结果可能不完整）':'')
  return (out.length?out.join('\n'):'未找到匹配项')+'\n'+summary
}

// Composer @ picker: bounded name/path metadata only. The existing ignore
// policy may read .gitignore as policy, never source-file content. Empty
// queries browse a single directory; nonempty queries search relative names.
const referenceLimits=Object.freeze({elapsedMs:1200,entries:1600,dirs:160,depth:12,results:60,pathChars:360})
const referenceExcluded=name=>hardExcluded(name)||/^(?:credentials?|secrets?|passwords?|api[-_]?keys?|(?:access|refresh|auth)[-_]?tokens?|tokens?)(?:$|[._-])/i.test(name)
export function referencePath(root,relative,kind,signal,deadline=Date.now()+referenceLimits.elapsedMs){
  const b={deadline,readBytes:0}
  bound(b,signal)
  if(relative.length>referenceLimits.pathChars)throw Error('引用路径过长')
  const item=safePath(root,relative,{kind,allowRoot:true})
  const parts=item.relative==='.'?[]:item.relative.split('/')
  if(parts.length>referenceLimits.depth||parts.some(referenceExcluded))throw Error('引用路径不安全')
  let prefix='.',rules=[]
  for(let i=0;i<parts.length;i++){
    rules=nestedRules(root,prefix,rules,b,signal)
    const rel=prefix==='.'?parts[i]:prefix+'/'+parts[i]
    if(ignored(rules,rel,i<parts.length-1||item.stat.isDirectory(),b,signal))throw Error('引用被项目忽略规则排除')
    prefix=rel
  }
  return {item,rules,b}
}
export async function browseWorkspaceReferences(root,{query='',parent='.',accept=()=>true}={},signal){
  const L=referenceLimits
  const {item:selected,rules,b}=referencePath(root,parent,'directory',signal)
  const out=[];let visited=0,dirs=0,truncated=false,stop=false
  const needle=query.trim().toLowerCase().replaceAll('\\','/')
  const walk=async(relative,ancestors,depth)=>{
    if(stop)return
    if(depth>=L.depth){truncated=true;return}
    if(++dirs>L.dirs){truncated=true;stop=true;return}
    bound(b,signal)
    let dir,currentRules
    try{
      const checked=safePath(root,relative,{kind:'directory',allowRoot:true})
      currentRules=nestedRules(root,relative,ancestors,b,signal)
      dir=fs.opendirSync(checked.path)
    }catch(err){if(err instanceof SearchLimit||signal?.aborted)throw err;truncated=true;return}
    try{
      let entry
      const children=[]
      while(!stop&&(entry=dir.readSync())!==null){
        if(++visited>L.entries){truncated=true;stop=true;break}
        if(visited%16===0)await new Promise(ok=>setImmediate(ok))
        bound(b,signal)
        if(referenceExcluded(entry.name)||entry.isSymbolicLink())continue
        const candidate=relative==='.'?entry.name:relative+'/'+entry.name
        if(candidate.length>L.pathChars||!accept(candidate))continue
        let child
        try{child=safePath(root,candidate)}catch{continue}
        const folder=child.stat.isDirectory()
        if(ignored(currentRules,child.relative,folder,b,signal))continue
        if(!needle||child.relative.toLowerCase().includes(needle)){
          if(out.length>=L.results){truncated=true;stop=true;break}
          out.push({kind:folder?'folder':'file',relative:child.relative,dev:child.stat.dev,ino:child.stat.ino})
        }
        if(needle&&folder)children.push(child.relative)
      }
      // Traverse only when a user explicitly types a nonempty name search.
      for(const child of children){if(stop)break;await walk(child,currentRules,depth+1)}
    }finally{dir.closeSync()}
  }
  try{await walk(selected.relative,rules,selected.relative==='.'?0:selected.relative.split('/').length)}
  catch(err){if(err instanceof SearchLimit)truncated=true;else throw err}
  abortError(signal)
  out.sort((a,b)=>(a.kind==='folder'?0:1)-(b.kind==='folder'?0:1)||a.relative.localeCompare(b.relative))
  return {items:out,truncated}
}
