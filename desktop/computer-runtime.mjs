import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const actions=new Set(['observe','click','type','scroll'])
const labels={notepad:'记事本',calculator:'计算器'}
const titles={observe:'观察窗口控件',click:'点击控件',type:'输入文字',scroll:'滚动文档'}
const messages={FOCUS:'请在批准后切回所选窗口；未到达前台、已锁屏或有弹窗，本次未执行。', TARGET:'目标窗口已关闭、被替换或不再支持。请重新选择。', STALE:'窗口、文档或控件已经变化。请重新观察并审批。', UNSUPPORTED:'当前窗口不支持这个操作。', CANCELLED:'操作已取消；如果已开始，请观察目标再决定下一步。', NATIVE:'Windows 控件接口不可用，未确认操作结果，请勿自动重试。'}
function fail(code){throw Error(messages[code]||code)}
const safeStr=(v,n)=>typeof v==='string' && v.length>0 && v.length<=n
const allowedText=t=>safeStr(t,512)&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(t)
const idOK=x=>typeof x==='string'&&/^\d{1,20}$/.test(x)
const privateTarget=t=>({kind:t.kind,hwnd:t.hwnd,pid:t.pid,birth:t.birth,cls:t.cls})
const publicTarget=t=>t?{id:t.id,app:labels[t.kind],label:t.label}:null
function checkOwner(owner){if(!safeStr(owner,1024))throw Error('会话标识无效')}
function nativeCall(helperPath,request,signal){
 return new Promise((resolve,reject)=>{
  if(process.platform!=='win32')return reject(Error('Computer Use 仅支持 Windows'))
  if(signal?.aborted)return reject(Error(messages.CANCELLED))
  const helper=path.resolve(helperPath)
  if(!fs.statSync(helper).isFile())throw Error('找不到 Computer Use 控件桥')
  const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  // Only our packaged local file is executed. No execution-policy override, shell, command strings or user data in argv.
  const p=spawn(shell,['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',helper],{windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']})
  let done=false,size=0;const chunks=[]
  const settle=(fn,v)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);fn(v)}
  const cancel=()=>{try{p.kill()}catch{};settle(reject,Error(messages.CANCELLED))}
  const timer=setTimeout(()=>{try{p.kill()}catch{};settle(reject,Error(messages.NATIVE))},16000)
  signal?.addEventListener('abort',cancel,{once:true})
  p.stdout.on('data',b=>{size+=b.length;if(size>80*1024){p.kill();settle(reject,Error(messages.NATIVE));return}chunks.push(b)})
  p.on('error',()=>settle(reject,Error(messages.NATIVE)))
  p.stdin.on('error',()=>{})
  p.on('close',code=>{if(done)return;try{const r=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''));if(code!==0||r?.ok!==true)throw Error(messages[r?.error]||messages.NATIVE);settle(resolve,r.data)}catch(e){settle(reject,Error(Object.values(messages).includes(e.message)?e.message:messages.NATIVE))}})
  p.stdin.end(JSON.stringify(request),'utf8')
 })
}

// Local-only session leases and opaque, one-shot approvals. Renderer and worker never get native HWNDs, process IDs,
// window titles, native control keys, document fingerprints, pointers or helper configuration.
export function createComputerRuntime({helperPath,now=Date.now,invoke}={}){
 const caller=invoke||((req,signal)=>nativeCall(helperPath||fileURLToPath(new URL('./computer-uia.ps1',import.meta.url)),req,signal))
 const owners=new Map(),plans=new WeakMap()
 let running=null
 function status({owner}={}){const target=typeof owner==="string" && owner ? owners.get(owner)?.target : null;return {supported:process.platform==='win32'||!!invoke,selected:!!target,target:publicTarget(target),busy:!!running}}
 function clear({owner}){checkOwner(owner);const s=owners.get(owner);if(s){s.abort.abort();owners.delete(owner)}return status({owner})}
 function clearAll(){for(const owner of Array.from(owners.keys()))clear({owner})}
 function state(owner){checkOwner(owner);let s=owners.get(owner);if(!s){s={abort:new AbortController(),listId:0,candidates:new Map(),target:null,refs:new Map(),snapshot:'',revision:0};owners.set(owner,s)}return s}
 async function list({owner}){
  const s=state(owner),id=++s.listId;s.candidates.clear()
  const result=await caller({action:'list'},s.abort.signal)
  if(s.abort.signal.aborted||id!==s.listId||owners.get(owner)!==s)fail('CANCELLED')
  if(!Array.isArray(result))fail('NATIVE')
  const nums={};for(const t of result.slice(0,32)){
   if(!t||!Object.hasOwn(labels,t.kind)||!idOK(t.hwnd)||!idOK(t.birth)||!Number.isSafeInteger(t.pid)||t.pid<1||!safeStr(t.cls,100))continue
   const n=nums[t.kind]=(nums[t.kind]||0)+1,id=randomUUID()
   s.candidates.set(id,{...privateTarget(t),id,label:labels[t.kind]+' · 窗口 '+n,until:now()+60000})
  }
  return [...s.candidates.values()].map(publicTarget)
 }
 function select({owner,targetId}){
  const s=state(owner),t=s.candidates.get(targetId)
  if(!t||t.until<now())throw Error('候选已过期，请手动刷新')
  s.abort.abort();s.abort=new AbortController();s.listId++;s.revision++;s.refs.clear();s.snapshot='';s.target=t;s.candidates.clear()
  return status({owner})
 }
 function prepare(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('参数无效')
  const {owner,action,ref,text,direction}=input
  if(!actions.has(action))throw Error('不支持的电脑操作')
  for(const k of Object.keys(input))if(input[k]!==undefined&&!['owner','action',...(action!=='observe'?['ref']:[]),...(action==='type'?['text']:[]),...(action==='scroll'?['direction']:[])].includes(k))throw Error('不支持的参数')
  const s=state(owner),t=s.target;if(!t)throw Error('请先手动选择窗口')
  const control=action==='observe'?null:s.refs.get(ref)
  if(action!=='observe'&&(!control||!control.actions.includes(action)||control.until<now()))fail('STALE')
  if(action==='type'&&!allowedText(text))throw Error('仅支持 1–512 字的单行普通文字，不接受控制符')
  if(action==='scroll'&&!['up','down'].includes(direction))throw Error('滚动方向无效')
  const detail=[t.label,control?.label,action==='type'?'在当前选区插入（选中内容将被替换）：'+text:null,action==='scroll'?(direction==='up'?'向上翻页':'向下翻页'):null,'批准后请于 8 秒内切回此窗口。'].filter(Boolean).join(' · ')
  const plan=Object.freeze({summary:Object.freeze({title:titles[action],detail})})
  plans.set(plan,{s,owner,t,revision:s.revision,action,ref,control,text,direction,until:Math.min(now()+120000,control?.until??Infinity)})
  return plan
 }
 async function execute(plan,{approved,signal}={}){
  const p=plans.get(plan);plans.delete(plan)
  if(!p||approved!==true)throw Error('需要该次操作的明确批准')
  const {s,owner,t,action,control}=p
  if(signal?.aborted||s.abort.signal.aborted||owners.get(owner)!==s||s.target!==t||s.revision!==p.revision||p.until<now()||control&&s.refs.get(p.ref)!==control)fail('STALE')
  if(running)throw Error('已有电脑操作进行中，请完成后重试')
  // One snapshot cannot authorize two queued effects. Any attempt consumes prior refs, even on timeout/failure.
  const snapshot=s.snapshot
  s.refs.clear();s.snapshot='';s.revision++
  const op=new AbortController(),sessionSignal=s.abort.signal
  const abort=()=>op.abort()
  for(const sig of [signal,sessionSignal])sig?.addEventListener('abort',abort,{once:true})
  running=op
  try {
   if(op.signal.aborted)fail('CANCELLED')
   const req={action,target:privateTarget(t),...(control?{key:control.key,snapshot}:{}),...(action==='type'?{text:p.text}:{}),...(action==='scroll'?{direction:p.direction}:{})}
   const result=await caller(req,op.signal)
   if(op.signal.aborted||owners.get(owner)!==s||s.target!==t)fail('CANCELLED')
   if(action!=='observe'){if(result?.performed!==true)fail('NATIVE');return {performed:true,action}}
   if(!safeStr(result?.snapshot,160)||!Array.isArray(result.controls))fail('NATIVE')
   s.snapshot=result.snapshot
   const controls=[]
   for(const c of result.controls.slice(0,48)){
    if(!safeStr(c?.key,320)||!safeStr(c?.label,72)||!safeStr(c?.role,24)||!Array.isArray(c.actions))continue
    const choices=[...new Set(c.actions.filter(a=>['click','type','scroll'].includes(a)))],ref=randomUUID()
    if(choices.length)s.refs.set(ref,{key:c.key,role:c.role,label:c.label,actions:choices,until:now()+120000})
    controls.push({...(choices.length?{ref}:{}),role:c.role,label:c.label,actions:choices})
   }
   return {target:t.label,controls,note:'仅显示支持的控件；不返回文档正文、窗口标题或桌面截图。控件引用在一次操作或两分钟后失效。'}
  } finally {for(const sig of [signal,sessionSignal])sig?.removeEventListener('abort',abort);if(running===op)running=null}
 }
 async function run(args){const {approved,signal,...input}=args;return execute(prepare(input),{approved,signal})}
 return Object.freeze({list,select,status,clear,clearAll,prepare,execute,run})
}
