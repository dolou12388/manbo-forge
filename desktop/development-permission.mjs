import {safePath} from './workspace-paths.mjs'

// Typed, host-checked local developer actions. A tool-supplied risk label,
// working directory or claimed permission must not authorize an operation.
// Narrow literal operands deliberately exclude PowerShell expansion, aliases,
// chain operators, URLs except loopback health endpoints, and device paths.
const segment=/^[A-Za-z0-9_\u3400-\u9fff][A-Za-z0-9_.\-\u3400-\u9fff]*$/
const fileParts=value=>{
  if(typeof value!=='string'||value.length>768)return null
  const parts=value.replace(/^\.\//,'').split('/')
  return parts.length<=32&&parts.every(p=>segment.test(p)&&!/^(?:auth|secrets?|tokens?|passwords?|credentials?)(?:[._-]|$)/i.test(p))?parts:null
}
function operand(cwd,value,kind){
  const parts=fileParts(value)
  if(!parts)return false
  try{return !!safePath(cwd,parts.join('/'),{kind}).stat}catch{return false}
}
const readOption='(?: -(?:TotalCount|First) (?:[1-9]\\d{0,2}|1000))?'
const read=new RegExp('^(?:Get-Content) -LiteralPath ([^ ]+)'+readOption+'$','i')
const testFile=/(?:[./_-](?:test|spec)s?\.[cm]?js$)|(?:^(?:tests?|specs?)\/.+\.[cm]?js$)/i
const checkExt=/\.[cm]?js$/i
const testSuite=/^(?:tests?|specs?)(?:\/|$)|(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.py)$/i
function checkedFlags(args,allowed){
  return new Set(args).size===args.length&&args.every(v=>allowed.includes(v))
}
export function localDevelopmentAction(command,cwd,{projectTask}={}){
  if(typeof command!=='string'||command!==command.trim()||command.length>2048)return null
  // Compose validated actions, not arbitrary shell text. Bound the number of
  // steps; exclude all other operators and leading/trailing empty segments.
  if(command.includes(';')&&!/[\r\n]/.test(command)){
    const steps=command.split(';').map(s=>s.trim())
    if(steps.length>=2&&steps.length<=6&&steps.every(s=>s&&localDevelopmentAction(s,cwd,{projectTask})))return 'composed'
    return null
  }
  const projection=/^(.+) \| (Select-Object -(?:First|Last) (?:[1-9]\d{0,2}|1000)|Measure-Object)$/.exec(command)
  if(projection&&!projection[1].includes('|')&&['directory','read','toolchain'].includes(localDevelopmentAction(projection[1],cwd)))return 'read'
  if(/[\x00-\x1f\x7f`$"'<>|&;(){}*?\\]/.test(command))return null
  if(/^(?:pwd|Get-Location -Verbose)$/i.test(command))return 'directory'
  const readMatch=read.exec(command)
  if(readMatch&&operand(cwd,readMatch[1],'file'))return 'read'
  if(command==='go version')return 'toolchain'
  if(/^(?:node(?:\.exe)?|bun(?:\.exe)?|git(?:\.exe)?|python(?:3|\.exe)?|go|dotnet|cargo) --version$/i.test(command))return 'toolchain'
  const tokens=command.split(' ')
  if(tokens.some(v=>!v))return null
  if(/^node(?:\.exe)?$/i.test(tokens[0])&&tokens.length>=3&&tokens.length<=8){
    if(tokens[1]==='--check'&&tokens.length===3&&checkExt.test(tokens[2])&&operand(cwd,tokens[2],'file'))return 'check'
    if(tokens[1]==='--test'&&tokens.slice(2).every(p=>testFile.test(p)&&operand(cwd,p,'file')))return 'test'
  }
  const py=/^(?:python(?:3|\.exe)? -m pytest|pytest)(?: (.+))?$/i.exec(command)
  if(py&&py[1]){
    const args=py[1].split(' '),flags=args.filter(v=>v.startsWith('-')),files=args.filter(v=>!v.startsWith('-'))
    if(checkedFlags(flags,['-q','-v','-x','--disable-warnings'])&&files.length<=6&&files.every(v=>testSuite.test(v)&&operand(cwd,v,'any')))return 'test'
  }
  // The package author names the task; do not limit eligibility to test/build/etc.
  // Check actual pre/task/post bodies on disk (including the referenced file).
  const lifecycle=/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)? run ([a-z0-9][a-z0-9:_-]{0,63})$/.exec(command)
  if(lifecycle&&!/(?:^|[:_-])(?:deploy|release|publish|push|upload|delete|clean|auth|secret|token|install)(?:$|[:_-])/i.test(lifecycle[1])&&projectTask?.(cwd,lifecycle[1]))return 'projectTask'
  // No user data, hostname lookup, credential forwarding or arbitrary URL.
  // HEAD only, reserved loopback address, explicit no redirects and a bounded timeout.
  const head=/^Invoke-WebRequest -UseBasicParsing -Method Head -MaximumRedirection 0 -TimeoutSec ([1-9]|10) -Uri http:\/\/127\.0\.0\.1:([1-9]\d{3,4})(\/(?:healthz?|readyz?)?\/?)$/i.exec(command)
  if(head&&Number(head[2])>=1024&&Number(head[2])<=65535)return 'localHealth'
  return null
}
export function developmentReason(action){
  return {composed:'执行已核对的项目开发步骤',directory:'查看工作目录',read:'读取已核对的项目文件',toolchain:'查看开发工具版本',check:'检查项目代码语法',test:'执行指定的项目测试',projectTask:'执行项目清单中的开发任务',localHealth:'检查本机开发服务状态'}[action]||''
}
