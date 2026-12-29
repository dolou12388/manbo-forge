// Structural admission for a deliberately small, read-only assertion language.
// Never use a filename, model claim, textual scan or the Node permission flag
// alone to authorize executing a mutable script. Unsupported JS goes to normal
// per-call approval. This is not a general JavaScript sandbox.
import {parse} from 'acorn'
import path from 'node:path'
import {readCheckFile,verificationExecutable} from './verification-intent.mjs'

const checks=new WeakMap(),used=new WeakSet()
export const verificationProof=Symbol('host verified check')
const fail=()=>{throw Error('not a supported verification')}
const need=ok=>{if(!ok)fail()}
const lit=(n,val)=>n?.type==='Literal'&&n.value===val
const id=(n,val)=>n?.type==='Identifier'&&n.name===val
const dot=(n,key)=>n?.type==='MemberExpression'&&!n.computed&&!n.optional&&id(n.property,key)
const plain=n=>n?.type==='Identifier'&&/^[a-zA-Z][a-zA-Z0-9_]{0,50}$/.test(n.name)&&!['require','module','exports','console','process','global','globalThis','eval','arguments','Function','Object','constructor','prototype'].includes(n.name)
const scalar=t=>['number','string','boolean'].includes(t)
const numericOps=new Set(['+','-','*','/','%']),cmp=new Set(['===','!==','>','<','>=','<='])
const filePattern=/^[a-z0-9][a-z0-9_-]{0,60}\.(?:md|txt|csv|cjs)$/i
const privateName=/(?:auth|credential|secret|password|token|private|deploy|release|publish|security|policy|keyring)/i
function analyze(source,{library,loadModule,readDocument}){
  need(!source.startsWith('#!'))
  const body=parse(source,{ecmaVersion:2022,sourceType:'script',allowHashBang:false}).body
  need(body.length>0&&body.length<=48)
  const env=new Map()
  let nodes=0,asserts=0
  const step=()=>need(++nodes<=384)
  function expr(n,e){
    step();need(n&&!n.optional)
    if(n.type==='Literal'){need(['number','string','boolean'].includes(typeof n.value)&&!n.regex&&!n.bigint&&!(typeof n.value==='string'&&n.value.length>512));return typeof n.value}
    if(n.type==='Identifier'){need(e.has(n.name));return e.get(n.name)}
    if(n.type==='UnaryExpression'){const a=expr(n.argument,e);if(n.operator==='!')return 'boolean';need(['-','+'].includes(n.operator)&&a==='number');return a}
    if(n.type==='LogicalExpression'){need(['&&','||'].includes(n.operator)&&scalar(expr(n.left,e))&&scalar(expr(n.right,e)));return 'boolean'}
    if(n.type==='BinaryExpression'){
      const a=expr(n.left,e),b=expr(n.right,e);need(scalar(a)&&scalar(b))
      if(cmp.has(n.operator))return 'boolean'
      if(n.operator==='+'&&(a==='string'||b==='string'))return 'string'
      need(numericOps.has(n.operator)&&a==='number'&&b==='number');return 'number'
    }
    if(n.type==='ArrayExpression'){need(n.elements.length<=16&&n.elements.every(x=>x?.type==='Literal'&&expr(x,e)==='string'));return 'strings'}
    if(n.type==='MemberExpression'){
      const a=expr(n.object,e)
      if(dot(n,'length')){need(a==='strings'||a==='string');return 'number'}
      need(n.computed&&n.property.type==='Literal'&&Number.isSafeInteger(n.property.value)&&n.property.value>=0&&n.property.value<16384&&(a==='strings'||a==='string'));return 'string'
    }
    need(n.type==='CallExpression'&&n.arguments.length<=6&&n.arguments.every(a=>a.type!=='SpreadElement'))
    const f=n.callee,args=n.arguments
    if(id(f,'require')){
      need(!library&&args.length===1&&args[0].type==='Literal'&&typeof args[0].value==='string')
      const ref=args[0].value
      if(['node:assert/strict','node:fs','node:crypto'].includes(ref))return ref
      need(ref.startsWith('./')&&filePattern.test(ref.slice(2))&&ref.endsWith('.cjs')&&!privateName.test(ref.slice(2)))
      return loadModule(ref.slice(2))
    }
    if(f.type==='Identifier'){
      const t=expr(f,e);need(/^pure[1-4]$/.test(t)&&args.length===Number(t.slice(-1))&&args.every(a=>expr(a,e)==='number'));return 'number'
    }
    need(f.type==='MemberExpression'&&!f.computed&&!f.optional&&f.property.type==='Identifier')
    const k=f.property.name,a=expr(f.object,e)
    if(a==='node:fs'&&k==='readFileSync'){
      const p=args[0]
      need(!library&&args.length===2&&lit(args[1],'utf8')&&p?.type==='BinaryExpression'&&p.operator==='+'&&id(p.left,'__dirname')&&p.right.type==='Literal'&&typeof p.right.value==='string'&&p.right.value.startsWith('/'))
      const file=p.right.value.slice(1);need(filePattern.test(file)&&!file.endsWith('.cjs')&&!privateName.test(file));readDocument(file);return 'string'
    }
    if(a==='node:crypto'&&k==='createHash'){need(args.length===1&&lit(args[0],'sha256'));return 'hash'}
    if(a==='hash'&&k==='update'){need(args.length===1&&expr(args[0],e)==='string');return 'hash'}
    if(a==='hash'&&k==='digest'){need(args.length===1&&lit(args[0],'hex'));return 'string'}
    const types=args.map(x=>expr(x,e))
    if(a==='node:assert/strict'){
      need((k==='ok'&&types.length>=1&&types.length<=2&&scalar(types[0]))||(['equal','strictEqual'].includes(k)&&types.length>=2&&types.length<=3&&types.slice(0,2).every(scalar)))
      if(types.length===(k==='ok'?2:3))need(types.at(-1)==='string')
      asserts++;return 'void'
    }
    if(a==='string'&&['startsWith','endsWith','includes','split'].includes(k)){need(types.length===1&&types[0]==='string'&&(k==='includes'||args[0].type==='Literal'));return k==='split'?'strings':'boolean'}
    if(a==='string'&&k==='slice'){need(types.length>=1&&types.length<=2&&types.every(t=>t==='number'));return 'string'}
    if(a==='strings'&&k==='splice'){need(types.length===2&&args.every(arg=>arg.type==='Literal'&&Number.isSafeInteger(arg.value)));return 'strings'}
    if(a==='strings'&&k==='join'){need(types.length===1&&args[0].type==='Literal'&&types[0]==='string');return 'string'}
    fail()
  }
  function statement(n,e,allowLoop=true){
    step()
    if(n.type==='VariableDeclaration'){
      need(n.kind==='const'&&n.declarations.length===1)
      const d=n.declarations[0];need(plain(d.id)&&!e.has(d.id.name));const t=expr(d.init,e);need(t!=='void');e.set(d.id.name,t);return
    }
    if(n.type==='ForOfStatement'){
      const d=n.left?.declarations?.[0]?.id
      need(allowLoop&&!n.await&&n.left.type==='VariableDeclaration'&&n.left.kind==='const'&&n.left.declarations.length===1&&plain(d)&&!e.has(d.name)&&n.right.type==='ArrayExpression'&&expr(n.right,e)==='strings')
      const e2=new Map(e);e2.set(d.name,'string')
      for(const s of n.body.type==='BlockStatement'?n.body.body:[n.body])statement(s,e2,false)
      return
    }
    need(n.type==='ExpressionStatement')
    if(n.directive==='use strict')return
    const v=n.expression
    if(v.type==='CallExpression'&&dot(v.callee,'log')&&id(v.callee.object,'console')){
      need(v.arguments.length===1&&v.arguments[0].type==='Literal'&&typeof v.arguments[0].value==='string'&&/^[A-Za-z0-9 _.-]{1,100}$/.test(v.arguments[0].value));return
    }
    need(expr(v,e)==='void')
  }
  if(library){
    const list=body.filter(s=>s.directive!=='use strict')
    const exp=list[0]?.expression,fn=exp?.right
    need(list.length===1&&exp?.type==='AssignmentExpression'&&exp.operator==='='&&dot(exp.left,'exports')&&id(exp.left.object,'module')&&fn?.type==='ArrowFunctionExpression'&&!fn.async&&fn.expression&&fn.params.length>0&&fn.params.length<=4)
    for(const p of fn.params){need(plain(p)&&!env.has(p.name));env.set(p.name,'number')}
    need(expr(fn.body,env)==='number');return 'pure'+fn.params.length
  }
  for(const s of body)statement(s,env)
  need(asserts>0)
}

// The child only sees these captured, integrity-checked UTF-8 bytes. No
// project modules are loaded from disk, including after the final recheck.
// The parser is the admission boundary: this small loader is not a VM sandbox.
function runCopies(p,loadBuiltin){
  const strict=loadBuiltin('node:assert/strict'),crypto=loadBuiltin('node:crypto'),path=loadBuiltin('node:path')
  const compiled=new Map()
  function load(file){
    if(compiled.has(file))return compiled.get(file)
    const m={exports:{}}
    const local=name=>{
      if(name==='node:assert/strict')return strict
      if(name==='node:crypto')return {createHash:k=>crypto.createHash(k)}
      if(name==='node:fs')return {readFileSync:(f,enc)=>{const key=path.relative(p.root,f);if(enc!=='utf8'||!Object.hasOwn(p.docs,key))throw Error('未登记的验证输入');return p.docs[key]}}
      const key=name.slice(2)
      if(!name.startsWith('./')||!Object.hasOwn(p.code,key))throw Error('未登记的验证模块')
      return load(key)
    }
    new Function('module','require','__dirname',"'use strict';\n"+p.code[file]+'\n')(m,local,p.root)
    compiled.set(file,m.exports);return m.exports
  }
  try{load(p.entry)}catch(error){process.stderr.write(String(error?.message||'verification failed').slice(0,2048)+'\n');process.exitCode=1}
}

export function prepareVerification(intent,root,cwd,command,env){
  if(!intent||intent.root!==root||cwd!==root||intent.command!==command||used.has(intent))return null
  try{
    const runtime=verificationExecutable(root,env);need(runtime)
    const records=new Map(),caps=new Map(),code=Object.create(null),docs=Object.create(null)
    const capture=(file,max,target)=>{
      if(records.has(file))return target[file]
      need(records.size<8)
      const data=readCheckFile(root,file,max);records.set(file,data.stamp);caps.set(file,max);target[file]=data.source
      return data.source
    }
    const entry=capture(intent.entry,12288,code);need(records.get(intent.entry)===intent.stamp)
    analyze(entry,{library:false,loadModule:file=>{need(file!==intent.entry);return analyze(capture(file,12288,code),{library:true})},readDocument:file=>capture(file,64*1024,docs)})
    const stdin='('+runCopies.toString()+')('+JSON.stringify({root,entry:intent.entry,code,docs})+',require)'
    need(Buffer.byteLength(stdin)<=192*1024)
    const proof=Object.freeze({})
    checks.set(proof,{root,command,cwd,take:()=>{
      if(used.has(intent))return null
      used.add(intent) // one authorization is consumed even on a race
      const current=verificationExecutable(root,env)
      if(!current||current.path!==runtime.path||current.stamp!==runtime.stamp)return null
      for(const [name,s] of records)if(readCheckFile(root,name,caps.get(name)).stamp!==s)return null
      return {exe:runtime.path,cwd:path.dirname(runtime.path),stdin}
    }})
    return proof
  }catch{return null}
}
export function matchesVerification(info,scope){
  const p=checks.get(info?.[verificationProof])
  return !!p&&info.kind==='shell'&&info.managedTerminal!==true&&p.root===scope.root&&p.cwd===info.cwd&&p.command===info.detail
}
export function consumeVerification(proof){
  try{return checks.get(proof)?.take()??null}catch{return null}
}
