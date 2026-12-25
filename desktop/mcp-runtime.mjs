import {ensure,visible,publicConfig,safeText,configure} from './mcp-config.mjs'
import {localTransport} from './mcp-stdio.mjs'
import {remoteTransport} from './mcp-http.mjs'

export const mcpNames=['list_mcp_tools','call_mcp_tool']
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
function bounded(value,limit,secrets){
  const text=JSON.stringify(value)
  ensure(text&&Buffer.byteLength(text)<=limit,'MCP 数据超出限制')
  ensure(!secrets.some(x=>x&&text.includes(x))&&!/-----BEGIN .*PRIVATE KEY|Bearer [\w.-]{10}|sk-[\w-]{12}|[\u202a-\u202e\u2066-\u2069]/i.test(text),'MCP 数据含疑似敏感或不可见内容')
  return text
}
export async function connect(c,onClose,secrets,transport=c.url?remoteTransport:localTransport){
  let seq=0,closed=false,version
  const wire=transport(c,()=>{closed=true;onClose()})
  function close(){wire.close()}
  async function request(method,params,signal){
    const id=method.startsWith('notifications/')?undefined:++seq
    const deadline=AbortSignal.timeout(method==='tools/call'?30000:10000)
    const abort=signal?AbortSignal.any([deadline,signal]):deadline
    abort.throwIfAborted()
    abort.addEventListener('abort',close,{once:true})
    try{
      const r=await wire.send({jsonrpc:'2.0',id,method,params},version)
      ensure(!closed&&!abort.aborted)
      if(id===undefined)return
      ensure(r?.jsonrpc==='2.0'&&r.id===id&&!r.error&&r.result?.constructor===Object,'MCP 响应无效')
      return r.result
    }catch{close();throw Error('MCP 请求失败或连接中断，请检查服务后手动重连')}
    finally{abort.removeEventListener('abort',close)}
  }
  try{
    const hello=await request('initialize',{protocolVersion:versions[0],capabilities:{},clientInfo:{name:'manbo-agent',version:'0.11.2'}})
    version=hello.protocolVersion
    ensure(versions.includes(version)&&hello.capabilities?.tools,'服务没有兼容的工具能力')
    const credentials=[...secrets,c.token,...Object.values(c.headers||{})]
    await request('notifications/initialized',{})
    const tools=[]
    let cursor
    for(let i=0;i<4;i++){
      const page=await request('tools/list',cursor?{cursor}:{})
      ensure(Array.isArray(page.tools)&&page.tools.length+tools.length<=64,'最多支持 64 个工具')
      for(const t of page.tools){
        ensure(typeof t.name==='string'&&/^[\w.-]{1,100}$/.test(t.name)&&!tools.some(x=>x.name===t.name)&&t.inputSchema?.type==='object','工具名重复或参数定义无效')
        const entry={name:t.name,description:String(t.description||'').slice(0,600),inputSchema:t.inputSchema}
        bounded(entry,12000,credentials)
        tools.push(entry)
      }
      cursor=page.nextCursor
      if(!cursor)break
      ensure(safeText(cursor,512))
    }
    ensure(!cursor&&!closed,'工具目录不完整')
    bounded(tools,96000,credentials)
    return {tools,close,enabled:new Set(),async call(name,args,signal){
      const r=await request('tools/call',{name,arguments:args},signal)
      ensure(!r.isError&&Array.isArray(r.content)&&r.content.every(x=>x.type==='text'&&typeof x.text==='string'),'服务返回错误或不支持的内容，请核对结果')
      return bounded({text:r.content.map(x=>x.text),structured:r.structuredContent},32000,credentials)
    }}
  }catch(e){close();throw e}
}
export class MCP {
  links=new Map()
  scope=''
  reset(scope=''){
    if(scope&&scope===this.scope)return
    for(const link of this.links.values())link.close()
    this.links.clear()
    this.scope=scope
  }
  state(db,s,scope){
    return visible(db,s).map(c=>{
      const link=this.scope===scope&&this.links.get(c.id)
      return {...publicConfig(c),connected:!!link,tools:link?link.tools.map(t=>({...t,enabled:link.enabled.has(t.name)})):[]}
    })
  }
  async manage(db,s,scope,action,v,confirm,update,save){
    this.reset(scope)
    const c=visible(db,s).find(x=>x.id===v.id)
    ensure(c||action==='mcpSave','服务不存在')
    const link=c&&this.links.get(c.id)
    if(action==='mcpSave'||action==='mcpRemove'){
      const old=db.mcpServers
      const next=action==='mcpSave'?configure(db,s,v):old.filter(x=>x!==c)
      link?.close()
      db.mcpServers=next
      if(!await save()){db.mcpServers=old;throw Error('无法保存配置')}
    }else if(action==='mcpDisconnect')link?.close()
    else if(action==='mcpToggle'){
      ensure(link&&link.tools.some(t=>t.name===v.name))
      if(v.enabled===true)link.enabled.add(v.name)
      else link.enabled.delete(v.name)
    }else{
      ensure(action==='mcpConnect')
      ensure(await confirm(c),'已取消连接')
      link?.close()
      const connection=await connect(c,()=>{this.links.delete(c.id);update()},[db.key,db.account?.refresh])
      connection.config=c
      this.links.set(c.id,connection)
    }
  }
  async execute(j,msg,item,ask,scope){
    ensure(scope===this.scope,'当前会话没有连接 MCP 服务')
    const {server,tool,arguments_json}=msg.args
    const markExternal=()=>{j.guidance.mark();j.answer.localGuidance=true}
    if(msg.name==='list_mcp_tools'){
      const entries=[]
      for(const [id,link] of this.links){
        if(server&&id!==server)continue
        for(const t of link.tools)if(link.enabled.has(t.name))entries.push({server:id,service:link.config.name,scope:link.config.root?'project':'global',...t})
      }
      const start=Number.isSafeInteger(msg.args.offset)&&msg.args.offset>=0?msg.args.offset:0
      const page=[]
      for(const t of entries.slice(start,start+8)){
        if(Buffer.byteLength(JSON.stringify([...page,t]))>24000)break
        page.push(t)
      }
      if(page.length)markExternal()
      item.phase='completed';item.status='已读取工具目录'
      return JSON.stringify({tools:page,next:start+page.length<entries.length?start+page.length:null})
    }
    const link=this.links.get(server)
    ensure(link?.enabled.has(tool),'当前服务未连接或工具未启用')
    const c=link.config
    markExternal()
    ensure(typeof arguments_json==='string'&&arguments_json.length<=16000)
    let args
    try{args=JSON.parse(arguments_json)}catch{throw Error('MCP 参数必须为 JSON 对象')}
    ensure(args?.constructor===Object)
    let count=0
    function validate(value,depth){
      ensure(++count<=1024&&depth<=16,'MCP 参数过于复杂')
      if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){
        ensure(!/^(authorization|password|api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|secret|private[_-]?key)$/i.test(key),'请勿在 MCP 参数中传递凭证')
        validate(child,depth+1)
      }
      if(typeof value==='number')ensure(Number.isFinite(value))
    }
    validate(args,0)
    bounded(args,16000,[...j.secrets,c.token,...Object.values(c.headers||{})])
    item.label=c.name+' / '+tool
    const target=c.url||c.command
    const ok=await ask({kind:'mcp',title:item.label,cwd:target,timeoutSeconds:30,
      detail:JSON.stringify(args,null,2),risk:'参数将发送给该服务。服务可自行访问文件或网络，操作不可由 Manbo 自动撤销。'})
    if(!ok){item.phase='not_executed';item.status='已拒绝';return '用户拒绝，未调用 MCP 工具。不要重试。'}
    ensure(this.links.get(server)===link&&link.enabled.has(tool),'连接已改变，请核对')
    try{
      const output=await link.call(tool,args,j.controller.signal)
      item.phase='completed';item.status='已完成'
      return output
    }catch{throw Error('MCP 调用未确认，结果未知。请核对实际状态，不要重试。')}
  }
}
