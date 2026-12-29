// Foreground read-only checks explicitly named by the human. No command inferred
// from a file, assistant message, filename convention or package metadata.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {safePath} from './workspace-paths.mjs'
const name='(?:check|verify|test)(?:[-_][a-z0-9]+){0,4}\\.cjs'
const exact=new RegExp('^node(?:\\.exe)? ('+name+')$','i')
const instruction=new RegExp('(?:^|[。；，,;：:\\n]\\s*)(?:请|再|然后|最后|修改后|修改完成后|修复后|完成后|改完|改完后|之后|并|并且|then\\s+|please\\s+)*(?:执行|运行|run\\s+)(?:项目中已有的|项目内的|项目中的|已有的)?\\s*\x60?(node(?:\\.exe)? '+name+')\x60?(?=\\s*(?:[。，,；;！!\\n]|$))','iu')
const identity=s=>[s.dev,s.ino,s.birthtimeNs,s.mtimeNs,s.size].map(String).join(':')
export function readCheckFile(root,file,max){
  const p=safePath(root,file,{kind:'file'}).path,s=fs.lstatSync(p,{bigint:true})
  if(!s.isFile()||s.nlink!==1n||!s.ino||s.size<1n||s.size>BigInt(max))throw Error('size or file identity')
  const fd=fs.openSync(p,'r')
  try{
    if(identity(fs.fstatSync(fd,{bigint:true}))!==identity(s))throw Error('file changed')
    const bytes=Buffer.alloc(Number(s.size))
    if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||identity(fs.fstatSync(fd,{bigint:true}))!==identity(s)||safePath(root,file,{kind:'file'}).path!==p||identity(fs.lstatSync(p,{bigint:true}))!==identity(s))throw Error('file changed')
    const source=bytes.toString('utf8')
    if(!Buffer.from(source,'utf8').equals(bytes)||source.includes('\0'))throw Error('expected UTF-8 text')
    return {source,stamp:identity(s)+'#'+createHash('sha256').update(bytes).digest('hex')}
  }finally{fs.closeSync(fd)}
}
export function captureVerificationIntent(root,text){
  if(typeof text!=='string'||text.length>5000||!root||/[?？]|\x60{3}|(?:不要|不得|切勿|禁止|别|不必|无需|do not|don't|never)\s*(?:再|自动|直接|实际)?\s*(?:运行|执行|run)|(?:如果|假如|whether|unless|\bif\b)/iu.test(text))return null
  const mention=instruction.exec(text)
  if(!mention)return null
  const cmd=mention[1]
  if((text.match(new RegExp('node(?:\\.exe)?\\s+'+name,'gi'))||[]).length!==1)return null
  const entry=exact.exec(cmd)?.[1]
  if(!entry)return null
  try{return Object.freeze({root,command:cmd,entry,stamp:readCheckFile(root,entry,12*1024).stamp})}catch{return null}
}
export function verificationExecutable(root,env){
  // As with Git, choose the configured native binary, never a project command
  // shim or the current directory. Do not skip an existing shadow binary.
  for(const raw of String(env.Path||'').split(path.delimiter)){
    const dir=raw.replace(/^"|"$/g,'')
    if(!/^[a-z]:\\/i.test(dir))return null
    const file=path.join(dir,'node.exe')
    if(!fs.existsSync(file))continue
    const real=fs.realpathSync.native(file),inside=path.relative(root,real)
    if(real.toLowerCase()!==file.toLowerCase()||(!inside.startsWith('..'+path.sep)&&!path.isAbsolute(inside))||!fs.statSync(real).isFile()||fs.lstatSync(real).nlink!==1)return null
    return {path:real,stamp:identity(fs.statSync(real,{bigint:true}))}
  }
  return null
}
