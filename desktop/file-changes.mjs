import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {createTwoFilesPatch} from 'diff'
import {absoluteFileName,receiptAccess} from './external-files.mjs'
import {workspaceRoot,safePath} from './workspace-paths.mjs'

export const maxFileBytes=96*1024
const maxFiles=8,maxEdits=16,maxReceiptBytes=24*1024*1024
export const changeVersion=1
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const check=(ok,message)=>{if(!ok)throw Error(message)}
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
function identity(s){return {dev:s.dev,ino:s.ino,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs,mode:s.mode}}
function equalIdentity(a,b){return !!a&&!!b&&a.dev===b.dev&&a.ino===b.ino&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.mode===b.mode}
const ownerRoot=root=>typeof root==='string'?root:root.owner
function bound(root,access){return access?{owner:root,access}:root}
function resolveFile(root,name,opts){
  if(typeof root!=='string'){root.access.assertLive();if(absoluteFileName(name))return root.access.resolve(name,opts)}
  return safePath(ownerRoot(root),name,opts)
}
export function snapshot(root,name,allowMissing=true){
  const target=resolveFile(root,name,{kind:'file',allowMissing})
  if(!target.stat)return {relative:target.relative,path:target.path,bytes:null,info:null}
  check(target.stat.size<=maxFileBytes,'只支持 96 KiB 以内的 UTF-8 文本文件')
  // Use an open handle and compare its identity with path checks before/after
  // reading. This reduces path/replace races; it is not an OS write lock.
  const fd=fs.openSync(target.path,'r')
  try{
    const a=fs.fstatSync(fd), bytes=fs.readFileSync(fd), b=fs.fstatSync(fd)
    const current=resolveFile(root,name,{kind:'file'})
    check(a.isFile()&&a.nlink===1&&bytes.length<=maxFileBytes&&equalIdentity(identity(target.stat),identity(a))&&
      equalIdentity(identity(a),identity(b))&&equalIdentity(identity(b),identity(current.stat)),
      '文件在读取期间已变化，请重新读取')
    check(!bytes.includes(0),'不支持二进制文件')
    utf8.decode(bytes)
    return {relative:target.relative,path:target.path,bytes,info:{sha256:sha(bytes),length:bytes.length,identity:identity(b)}}
  }finally{fs.closeSync(fd)}
}
function textBytes(value,label='文本'){
  check(typeof value==='string'&&!value.includes('\0'),'无效'+label)
  const b=Buffer.from(value,'utf8')
  check(b.length<=maxFileBytes&&utf8.decode(b)===value,label+'过长或不是有效 UTF-8')
  return b
}
function same(expected,actual,exact=true){
  return expected===null?actual===null:!!actual&&expected.sha256===actual.sha256&&expected.length===actual.length&&
    (!exact||equalIdentity(expected.identity,actual.identity))
}
function info(bytes){return bytes===null?null:{sha256:sha(bytes),length:bytes.length}}
function withData(s){return s.info===null?null:{...s.info,data:s.bytes.toString('base64')}}
function sameBytes(a,b){return a===null?b===null:b!==null&&a.equals(b)}
function restoreBytes(entry){
  if(entry===null)return null
  check(typeof entry.data==='string','撤销原始内容不可用')
  const b=Buffer.from(entry.data,'base64')
  check(b.length===entry.length&&sha(b)===entry.sha256&&b.length<=maxFileBytes&&!b.includes(0),'撤销记录校验失败')
  utf8.decode(b)
  return b
}
function assertUnchanged(root,e,expected){
  const current=snapshot(root,e.relative,true)
  if(!same(expected,current.info,true))throw new Conflict('文件已变化，取消操作：'+e.relative)
  return current
}
class Conflict extends Error{constructor(message){super(message);this.name='Conflict'}}
class JournalFailure extends Error{constructor(){super('操作日志未能安全保存；不会继续写入或自动重试');this.name='JournalFailure'}}
function validateReceipt(receipt){
  check(receipt?.version===changeVersion&&Array.isArray(receipt.files)&&receipt.files.length<=maxFiles,'变更记录格式错误')
}
export function storedReceiptBytes(changes){
  return (changes||[]).reduce((sum,r)=>sum+(r.files||[]).reduce((n,f)=>n+(f.before?.data?.length||0),0),0)
}
export function guardReceiptCapacity(changes,receipt){
  const others=(changes||[]).filter(x=>x.id!==receipt.id)
  check(storedReceiptBytes(others)+storedReceiptBytes([receipt])<=(receipt.kind==='undo'?maxReceiptBytes:16*1024*1024),'本会话撤销历史空间不足，请新建会话后继续')
}
export function discardBackups(receipt){
  for(const file of receipt.files||[])if(file.before)delete file.before.data
}
function makeReceipt(root,plans,kind,sourceId){
  return {version:changeVersion,id:randomUUID(),root:ownerRoot(root),kind,sourceId,createdAt:Date.now(),state:'prepared',
    files:plans.map(p=>({path:p.relative,...(absoluteFileName(p.relative)?root.access.proof(p.relative):{}),before:withData(p.before),after:info(p.after),state:'planned'}))}
}
// A numbered read uses LF between displayed lines. In a uniform CRLF
// file only, translate LF fragments back before exact matching and diffing.
// Mixed line endings and delete operations must still match byte for byte.
function editFragments(source,oldText,newText){
  if(source.includes('\r\n')&&!/\r(?!\n)|(?<!\r)\n/.test(source)){
    const windows=text=>text.includes('\r')?text:text.replaceAll('\n','\r\n')
    return [windows(oldText),windows(newText)]
  }
  return [oldText,newText]
}
function buildPlan(root,tool,args,observedFiles){
  const inputs=tool==='write_file'?[{path:args.path,operation:'write',newText:args.content}]:
    tool==='edit_file'?[{path:args.path,operation:'replace',oldText:args.oldText,newText:args.newText}]:args.edits
  check(Array.isArray(inputs)&&inputs.length>0&&inputs.length<=maxEdits,'补丁需要 1 至 '+maxEdits+' 项精确修改')
  const map=new Map()
  for(const edit of inputs){
    check(edit&&typeof edit==='object'&&!Array.isArray(edit)&&typeof edit.path==='string','修改项格式错误')
    const operation=edit.operation||'replace'
    check(['replace','create','delete','write'].includes(operation)&&(tool==='write_file'||operation!=='write'),'不支持的补丁操作')
    const initial=snapshot(root,edit.path,true),key=initial.relative.toLowerCase()
    if(operation==='write'&&observedFiles?.has(key)&&observedFiles.get(key)!==(initial.info?.sha256??null)){
      throw new Conflict('文件自上次读取后已变化，未覆盖：'+initial.relative+'。请重新读取完整文件，保留其他修改，优先使用 edit_file 局部替换。')
    }
    let p=map.get(key)
    if(!p){
      check(map.size<maxFiles,'单个补丁最多涉及 '+maxFiles+' 个文件')
      p={relative:initial.relative,before:initial,after:initial.bytes,operations:[]};map.set(key,p)
    }else{
      check(operation==='replace'&&p.operations.every(o=>o==='replace'),'同一文件只允许连续精确替换')
      check(same(p.before.info,initial.info,true),'准备修改时文件发生变化')
    }
    if(operation==='replace'){
      check(p.after!==null,'要编辑的文件不存在')
      const old=edit.oldText,newText=edit.newText
      check(typeof old==='string'&&old.length>0,'精准编辑必须提供非空、唯一匹配的原片段')
      textBytes(old,'原片段');textBytes(newText,'新片段')
      const source=utf8.decode(p.after),[match,replacement]=editFragments(source,old,newText)
      const index=source.indexOf(match)
      check(index!==-1,'找不到精确原片段：'+p.relative+'；请先读取文件并保留原换行')
      check(source.indexOf(match,index+1)===-1,'原片段出现多次：'+p.relative+'；请提供足够上下文以唯一匹配')
      p.after=textBytes(source.slice(0,index)+replacement+source.slice(index+match.length),'编辑结果')
    }else if(operation==='create'){
      check(p.after===null,'文件已存在，不能创建：'+p.relative)
      p.after=textBytes(edit.newText,'新文件')
    }else if(operation==='delete'){
      check(p.after!==null,'要删除的文件不存在')
      check(textBytes(edit.oldText,'删除前完整文本').equals(p.after),'删除必须提供与文件完全一致的原文本：'+p.relative)
      p.after=null
    }else p.after=textBytes(edit.newText,'文件内容')
    p.operations.push(operation)
  }
  return [...map.values()].filter(p=>!sameBytes(p.before.bytes,p.after))
}
function prepareUndo(root,original){
  validateReceipt(original)
  check(original.root===ownerRoot(root)&&original.state==='applied'&&original.kind!=='undo'&&!original.undoPending,'该变更当前不能撤销')
  return original.files.map(file=>{
    const current=snapshot(root,file.path,true)
    if(!same(file.after,current.info,true))throw new Conflict('撤销冲突：文件已在其他操作中改变或被替换：'+file.path+'，未修改任何文件')
    return {relative:current.relative,before:current,after:restoreBytes(file.before),operations:['undo']}
  })
}
function diffFor(p){
  const before=p.before.bytes===null?'':utf8.decode(p.before.bytes),after=p.after===null?'':utf8.decode(p.after)
  const patch=createTwoFilesPatch(p.relative,p.relative,before,after,p.before.bytes===null?'新建':'修改前',p.after===null?'删除':'修改后',{context:4,timeout:600})
  check(patch&&Buffer.byteLength(patch)<=256*1024,'差异过大，请拆分修改')
  return patch
}
// Single-file rename is atomic on the selected filesystem; no portable
// compare-and-swap exists for external editors. Recheck immediately before
// rename/unlink, and never overwrite a create target using rename.
function replaceFile(root,p,expected,to){
  const current=assertUnchanged(root,p,expected)
  if(to===null){fs.unlinkSync(current.path);return}
  const parent=path.dirname(current.path),tmp=path.join(parent,'.manbo-tmp-'+randomUUID())
  let fd=null,created=false
  try{
    fd=fs.openSync(tmp,'wx',current.info?.identity.mode??0o666);created=true
    fs.writeFileSync(fd,to);fs.fsyncSync(fd);fs.closeSync(fd);fd=null
    const reread=assertUnchanged(root,p,expected)
    if(expected===null){
      // Publish a new file without ever replacing an externally created target.
      fs.linkSync(tmp,reread.path)
      fs.unlinkSync(tmp);created=false
    }else{
      fs.renameSync(tmp,reread.path);created=false
    }
  }finally{
    if(fd!==null)try{fs.closeSync(fd)}catch{}
    if(created)try{fs.unlinkSync(tmp)}catch{}
  }
}
async function transact(root,plans,kind,ask,signal,hooks={},sourceId){
  if(!plans.length)return {text:'内容相同',receipt:null}
  const diffs=plans.map(diffFor),receipt=makeReceipt(root,plans,kind,sourceId)
  diffs.forEach((patch,i)=>{
    const body=patch.slice(patch.indexOf('@@ '))
    receipt.files[i].stats={added:(body.match(/^\+/gm)||[]).length,removed:(body.match(/^-/gm)||[]).length}
  })
  const durable=async()=>{if(hooks.checkpoint){try{if(await hooks.checkpoint(receipt)===false)throw new JournalFailure()}catch(e){if(e instanceof JournalFailure)throw e;throw new JournalFailure()}}}
  const safeFinalize=async()=>{try{await durable()}catch(e){if(e instanceof JournalFailure)throw e;throw new JournalFailure()}}
  await durable()
  receipt.state='approving';await durable()
  for(let i=0;i<plans.length;i++){
    const p=plans[i],f=receipt.files[i]
    const approval={kind:'file',...(absoluteFileName(p.relative)?{external:true}:{}),title:p.relative,detail:diffs[i],create:p.before.bytes===null,delete:p.after===null,
      transaction:{id:receipt.id,index:i+1,total:plans.length,undo:kind==='undo'}}
    if(signal.aborted||!await ask(typeof root==='string'?approval:root.access.approval(approval))){
      receipt.state='rejected'
      for(const file of receipt.files)file.state='not_applied'
      discardBackups(receipt);await durable()
      return {text:'用户拒绝，未写入。整个变更未执行，请勿重试。',receipt}
    }
    f.state='approved';await durable()
  }
  try{
    signal.throwIfAborted()
    for(const p of plans)assertUnchanged(root,p,p.before.info)
  }catch(e){
    receipt.state='conflict'
    for(const file of receipt.files)file.state='not_applied'
    discardBackups(receipt);await durable()
    return {text:'变更取消，未执行任何写入：'+e.message,receipt}
  }
  receipt.state='applying';await durable()
  const applied=[]
  let currentIndex=-1,operationAttempted=false
  try{
    for(let i=0;i<plans.length;i++){
      currentIndex=i;operationAttempted=false
      signal.throwIfAborted()
      const p=plans[i],f=receipt.files[i]
      assertUnchanged(root,p,p.before.info)
      f.state='writing';await durable()
      signal.throwIfAborted()
      assertUnchanged(root,p,p.before.info)
      // The host can revoke stale project-guidance consent before the
      // first physical side effect, after all awaited approval/journal
      // writes. Once applying, the original transaction settles normally.
      if((typeof root!=='string'||kind==='integration')&&i>0&&hooks.beforeEffects&&hooks.beforeEffects()!==true)throw new Conflict('完整访问授权或项目说明已变化，未继续写入')
      if(i===0&&hooks.beforeEffects&&hooks.beforeEffects()!==true){
        receipt.state='conflict'
        for(const file of receipt.files)file.state='not_applied'
        discardBackups(receipt);await durable()
        return {text:kind==='integration'?'合并预览已失效，未写入，请重新核对。':'项目说明已变化，未执行任何写入；请重新审查说明和审批。',receipt}
      }
      operationAttempted=true
      replaceFile(root,p,p.before.info,p.after)
      const after=snapshot(root,p.relative,true)
      check(same(f.after,after.info,false),'写入后内容校验失败：'+p.relative)
      f.after=after.info;f.state='applied';applied.push(i);operationAttempted=false
      await durable()
    }
    receipt.state='applied';await durable()
    return {text:'变更已完成：'+plans.map(p=>p.relative).join('、'),receipt}
  }catch(e){
    // A failed durability boundary or failed filesystem call can leave a
    // partially performed operation. Never speculate or replay it.
    if(e instanceof JournalFailure){
      if(currentIndex>=0&&receipt.files[currentIndex].state==='writing')receipt.files[currentIndex].state='unknown'
      receipt.state='unknown';try{await durable()}catch{}
      throw e
    }
    if(operationAttempted&&currentIndex>=0){
      const p=plans[currentIndex],f=receipt.files[currentIndex]
      // If a filesystem call threw, only declare no change when the exact
      // pre-image identity and contents are still present.
      try{
        const now=snapshot(root,p.relative,true)
        if(same(p.before.info,now.info,true))f.state='not_applied'
        else f.state='unknown'
      }catch{f.state='unknown'}
    }else if(currentIndex>=0&&receipt.files[currentIndex].state==='writing')receipt.files[currentIndex].state='not_applied'
    for(const f of receipt.files)if(f.state==='planned'||f.state==='approved')f.state='not_applied'
    let uncertain=receipt.files.some(f=>f.state==='unknown')
    // Revert known completed entries only if their exact post-image still
    // exists; these are the same user-approved transaction's rollback.
    try{
      receipt.state='rolling_back';await durable()
      for(const i of applied.reverse()){
        const p=plans[i],f=receipt.files[i]
        try{
          assertUnchanged(root,p,f.after)
          f.state='rolling_back';await durable()
          replaceFile(root,p,f.after,p.before.bytes)
          const restored=snapshot(root,p.relative,true)
          check(same(p.before.info,restored.info,false),'回滚内容无法验证')
          f.state='rolled_back';await durable()
        }catch(rollbackError){
          if(rollbackError instanceof JournalFailure)throw rollbackError
          f.state='unknown';uncertain=true;await durable()
        }
      }
      receipt.state=uncertain?'partial':applied.length?'rolled_back':'conflict'
      if(!uncertain)discardBackups(receipt)
      await safeFinalize()
    }catch{
      receipt.state='unknown';try{await durable()}catch{}
      throw new JournalFailure()
    }
    return {text:uncertain?'变更部分完成或结果未知，请核对工作区；不会自动重试。':
      applied.length?'变更失败，已校验并回滚本次已写入的文件。':'变更取消，未执行任何写入：'+e.message,receipt}
  }
}
export async function applyFileChanges(workspace,tool,args,ask,signal,hooks){
  signal.throwIfAborted()
  const root=bound(workspaceRoot(workspace),hooks?.fileAccess),plans=buildPlan(root,tool,args,hooks?.observedFiles)
  const result=await transact(root,plans,tool,ask,signal,hooks)
  if(result.receipt?.state==='applied'&&hooks?.observedFiles){
    // Don't silently bless unrelated manual changes after a narrow edit.
    const seen=hooks.observedFiles
    for(const file of result.receipt.files){
      const key=file.path.toLowerCase()
      if(!seen.has(key)||seen.get(key)===(file.before?.sha256??null))seen.set(key,file.after?.sha256??null)
    }
  }
  if(result.receipt?.state==='applied'&&tool==='write_file')result.text='已写入 '+plans[0].relative
  if(result.receipt?.state==='applied'&&tool==='edit_file')result.text='已编辑 '+plans[0].relative
  if(result.receipt&&!['applied','rejected'].includes(result.receipt.state))throw Object.assign(Error(result.text),{changeReceipt:result.receipt})
  return result
}
export async function undoFileChange(workspace,original,ask,signal,hooks){
  signal.throwIfAborted()
  const owner=workspaceRoot(workspace),root=bound(owner,receiptAccess(owner,[original],hooks?.externalAlive)),plans=prepareUndo(root,original)
  const result=await transact(root,plans,'undo',ask,signal,hooks,original.id)
  if(result.receipt?.state==='applied')result.text='已撤销变更：'+plans.map(p=>p.relative).join('、')
  return result
}
// A user-confirmed message retraction is one journaled net transaction, never
// a loop of individual undos. Each same-path chain must join by exact saved
// file identity and contents; the newest post-image must still be on disk.
// An already manually undone change may appear as a later, proven undo receipt.
export const maxRetractionFiles=32
export function prepareTurnRollback(workspace,receipts,externalAlive){
  const owner=workspaceRoot(workspace),chains=new Map()
  check(Array.isArray(receipts)&&receipts.length<=128,'本轮变更记录超过安全回撤上限')
  const access=receiptAccess(owner,receipts,externalAlive),root=bound(owner,access)
  for(const r of receipts){
    validateReceipt(r)
    check(r.root===owner&&['applied','undone'].includes(r.state),'本轮变更记录不完整')
    const found=new Set()
    for(const f of r.files){
      check(f.state==='applied'&&typeof f.path==='string','本轮存在未确认的文件变更')
      const target=snapshot(root,f.path,true),key=target.relative.toLowerCase()
      check(!found.has(key),'本轮变更记录含重复文件')
      found.add(key)
      const before=restoreBytes(f.before)
      const prior=chains.get(key)
      if(prior){check(same(prior.latest,f.before,true),'同一文件的变更链不连续：'+target.relative);prior.latest=f.after}
      else {check(chains.size<maxRetractionFiles,'一次安全回撤最多涉及 '+maxRetractionFiles+' 个文件');chains.set(key,{relative:target.relative,original:before,latest:f.after})}
    }
  }
  const plans=[],unchanged=[],unchangedChecks=[]
  for(const chain of chains.values()){
    const current=snapshot(root,chain.relative,true)
    if(!same(chain.latest,current.info,true))throw new Conflict('撤回冲突：文件已在本轮之后改变或被替换：'+chain.relative+'，不会修改任何文件')
    // Even net-zero chains are validated, so an already-undone file is not
    // silently accepted if an external editor changed it after that undo.
    if(sameBytes(current.bytes,chain.original)){unchanged.push(chain.relative);unchangedChecks.push({path:chain.relative,...(absoluteFileName(chain.relative)?access.proof(chain.relative):{}),after:current.info})}
    else plans.push({relative:chain.relative,before:current,after:chain.original,operations:['turn_retract']})
  }
  const files=plans.map(p=>{
    const diff=diffFor(p),body=diff.slice(diff.indexOf('@@ '))
    return {path:p.relative,operation:p.after===null?'remove':p.before.bytes===null?'recreate':'restore',diff,stats:{added:(body.match(/^\+/gm)||[]).length,removed:(body.match(/^-/gm)||[]).length}}
  })
  check(Buffer.byteLength(JSON.stringify(files))<=768*1024,'本轮撤回差异过大，不能完整安全预览')
  const fingerprint=sha(JSON.stringify({root:owner,chains:[...chains.values()].map(c=>[c.relative,c.latest,info(c.original)]),files}))
  return {root:owner,plans,files,unchanged,unchangedChecks,fingerprint,...(access?{access}:{})}
}
export async function applyTurnRollback(prepared,ask,signal,hooks){
  signal.throwIfAborted()
  const root=workspaceRoot(prepared.root)
  check(root===prepared.root&&Array.isArray(prepared.plans)&&prepared.plans.length<=maxRetractionFiles,'撤回范围无效')
  return transact(bound(root,prepared.access),prepared.plans,'turn_retract',ask,signal,hooks)
}
export function verifyTurnRollback(workspace,receipt,unchanged=[],externalAlive){
  const owner=workspaceRoot(workspace)
  check(receipt?.version===changeVersion&&receipt.kind==='turn_retract'&&receipt.state==='applied'&&receipt.root===owner&&Array.isArray(receipt.files)&&receipt.files.length>0&&receipt.files.length<=maxRetractionFiles,'撤回记录未能确认全部恢复')
  const root=bound(owner,receiptAccess(owner,[receipt,{files:unchanged}],externalAlive))
  const seen=new Set()
  for(const f of receipt.files){
    const now=snapshot(root,f.path,true),key=now.relative.toLowerCase()
    check(!seen.has(key)&&f.state==='applied'&&same(f.after,now.info,true),'已恢复的文件之后发生变化：'+now.relative)
    seen.add(key)
  }
  check(Array.isArray(unchanged)&&unchanged.length+seen.size<=maxRetractionFiles,'已恢复的文件清单不完整')
  for(const f of unchanged){
    const now=snapshot(root,f.path,true),key=now.relative.toLowerCase()
    check(!seen.has(key)&&same(f.after,now.info,true),'此前已撤销的文件之后发生变化：'+now.relative)
    seen.add(key)
  }
  return true
}
export function readTextFile(workspace,name,startLine,endLine,observedFiles,fileAccess){
  const root=bound(workspaceRoot(workspace),fileAccess),s=snapshot(root,name,false)
  const text=utf8.decode(s.bytes)
  const key=s.relative.toLowerCase()
  if(startLine===undefined&&endLine===undefined){
    observedFiles?.set(key,s.info.sha256)
    return text
  }
  const lines=text.split(/\r\n|\n|\r/)
  const first=startLine??1,last=endLine??Math.min(lines.length,first+199)
  check(Number.isInteger(first)&&Number.isInteger(last)&&first>0&&last>=first&&last-first<1000&&first<=lines.length,'行号范围无效（一次最多 1000 行）')
  if(observedFiles&&!observedFiles.has(key))observedFiles.set(key,s.info.sha256)
  return '文件 '+s.relative+'，第 '+first+'-'+Math.min(last,lines.length)+' / '+lines.length+' 行（显示行号，不属于原文本）\n'+lines.slice(first-1,last).map((l,i)=>(first+i)+': '+l).join('\n')
}

// Integrate only journaled UTF-8 postimages. Never import a worker's arbitrary
// working directory, terminal output, deletion, or an unverified intermediate edit.
export function prepareIntegration(target,worker,changes){
  workspaceRoot(target);workspaceRoot(worker)
  const files=new Map()
  for(const change of changes){
    if(!['applied','rejected','conflict','rolled_back'].includes(change.state)||change.undoPending)throw Error('变更含撤销或未结算记录，请手动核对')
    if(change.state!=='applied')continue
    check(change.kind!=='undo','撤销后的工作树需手动核对')
    for(const f of change.files){
      const key=f.path.toLowerCase(),prior=files.get(key)
      check(f.state==='applied'&&f.after&&(!prior||prior.path===f.path&&same(prior.after,f.before)),'不支持删除或不连续的文件变更')
      files.set(key,{path:f.path,before:prior?prior.before:f.before,after:f.after})
    }
  }
  check(files.size>0&&files.size<=maxFiles,'合并需要 1 至 8 个有回执的文件')
  const plans=[]
  for(const f of files.values()){
    const before=snapshot(target,f.path),output=snapshot(worker,f.path,false)
    check(same(f.before,before.info,false),'目标文件已有其他修改：'+f.path)
    check(same(f.after,output.info),'工作树文件已偏离回执：'+f.path)
    if(!sameBytes(before.bytes,output.bytes))plans.push({relative:f.path,before,after:output.bytes,operations:['integration']})
  }
  check(plans.length,'没有可合并的差异')
  return {
    entries:plans.map(p=>({path:p.relative,bytes:p.before.bytes})),
    apply(ask,signal,hooks){
      return transact(target,plans,'integration',ask,signal,{...hooks,beforeEffects(){
        try{
          for(const f of files.values())assertUnchanged(worker,{relative:f.path},f.after)
          return hooks.beforeEffects()
        }catch{return false}
      }})
    }
  }
}
