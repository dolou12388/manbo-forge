import {randomUUID} from 'node:crypto'
import path from 'node:path'
export function ensure(ok,message='MCP 数据格式无效'){
  if(!ok)throw Error(message)
}
export function safeText(s,max=4096){
  return typeof s==='string'&&s.length<=max&&!/[\0-\x08\x0b-\x1f\u202a-\u202e\u2066-\u2069]/.test(s)
}
export function visible(db,s){
  return !db.key||!s?[]:(db.mcpServers||[]).filter(c=>c.owner===db.profile&&(!c.root||c.root===s.root))
}
export function publicConfig({id,name,root,command,args,url,token,headers}){
  return {id,name,scope:root?'project':'global',command,args,url,secured:!!token||!!Object.keys(headers||{}).length}
}
export function configure(db,s,v){
  const entries=visible(db,s)
  const old=entries.find(c=>c.id===v.id)
  ensure(db.key&&s&&(!v.id||old)&&['project','global'].includes(v.scope))
  const root=v.scope==='project'?s.root:''
  ensure(v.scope==='global'||root,'请先选择项目')
  ensure(typeof v.name==='string'&&/^[\p{L}\p{N}_.-]{1,48}$/u.test(v.name),'名称限 1–48 个文字、数字、点、横线或下划线')
  ensure(!entries.some(c=>c!==old&&c.root===root&&c.name===v.name),'当前范围已有同名服务')
  const c={id:old?.id||randomUUID(),owner:db.profile,root,name:v.name}
  if(v.url){
    ensure(safeText(v.url,1024)&&!/[?#@\\\s]/.test(v.url),'地址不能含凭证、查询或片段')
    const u=new URL(v.url)
    ensure(u.protocol==='https:'&&u.hostname.includes('.')&&!u.username&&!u.password,'仅支持 HTTPS 域名')
    c.url=u.href
    c.token=v.keep&&old?.url===c.url?old.token:v.token||''
    c.headers=v.keep&&old?.url===c.url?old.headers:v.headers||{}
    ensure(typeof c.token==='string'&&/^[!-~]{0,4096}$/.test(c.token))
    ensure(c.headers?.constructor===Object&&Object.keys(c.headers).length<=8)
    for(const [k,val] of Object.entries(c.headers)){
      ensure(/^X-[a-z0-9-]{1,56}$/i.test(k)&&!/^X-(Forwarded|Real-IP|HTTP|Original|Rewrite)/i.test(k)&&typeof val==='string'&&/^[ -~]{1,2048}$/.test(val),'仅支持安全 X- 请求头')
    }
  }else{
    ensure(typeof v.command==='string'&&/^[A-Za-z]:\\[^"<>|?*:\r\n]+\.exe$/i.test(v.command)&&safeText(v.command),'请选择本机绝对路径 .exe')
    ensure(!/^(cmd|powershell|pwsh|wscript|cscript|mshta|npx|npm|bunx|winget|uvx)\.exe$/i.test(path.win32.basename(v.command)),'不支持 Shell 或包安装器')
    ensure(Array.isArray(v.args)&&v.args.length<=32&&v.args.every(x=>safeText(x,1024)&&!x.includes('\n')),'参数必须为字符串数组')
    ensure(!/token|password|secret|api[_-]?key|Bearer |sk-[\w-]{10}/i.test(JSON.stringify(v.args)),'请勿将凭证放入启动参数')
    c.command=v.command;c.args=v.args
  }
  const all=db.mcpServers||[]
  ensure(old||all.length<100,'服务数已达上限')
  return old?all.map(x=>x===old?c:x):[...all,c]
}
