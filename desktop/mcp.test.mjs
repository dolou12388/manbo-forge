import {test,expect} from 'bun:test'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {configure,publicConfig,visible} from './mcp-config.mjs'
import {connect,MCP} from './mcp-runtime.mjs'
import {publicV4,remoteTransport} from './mcp-http.mjs'
import {normalizeStore} from './runtime-state.mjs'

const config={name:'demo',scope:'project',url:'https://example.org/mcp',token:'demo-secret',headers:{'X-Test':'secret-header'}}
const project={root:'D:\\alpha'}
const demo=()=>({profile:'demo',schemaVersion:5,key:'offline-fixture-key',sessions:[],projects:[],profiles:{}})
test('profile project and rootless scope, stable metadata, secrets hidden',()=>{
  const db=demo()
  db.mcpServers=configure(db,project,config)
  db.mcpServers=configure(db,project,{...config,scope:'global'})
  normalizeStore(db)
  expect(visible(db,project)).toHaveLength(2)
  expect(visible(db,{})).toHaveLength(1)
  expect(visible(db,{root:'D:\\beta'})).toHaveLength(1)
  expect(JSON.stringify(db.mcpServers.map(publicConfig))).not.toContain('secret')
  expect(visible({...db,profile:'other'},project)).toHaveLength(0)
  expect(()=>configure(db,project,config)).toThrow()
  expect(()=>configure(db,{},config)).toThrow()
  const c=db.mcpServers[0]
  const next=configure(db,project,{...publicConfig(c),url:'https://other.example.org/',keep:true})
  expect(next[0].token).toBe('')
  expect(next[0].headers).toEqual({})
})
test('invalid targets and inherited authorization overrides are rejected',()=>{
  for(const url of ['http://example.org','https://example.org/?token=abc','https://user@example.com','https://localhost']){
    expect(()=>configure(demo(),project,{...config,url})).toThrow()
  }
  for(const command of ['npx','cmd.exe','C:\\Windows\\System32\\cmd.exe','\\\\host\\share\\app.exe']){
    expect(()=>configure(demo(),project,{name:'x',scope:'global',command,args:[]})).toThrow()
  }
  for(const key of ['Authorization','Host','Cookie','X-Forwarded-Host']){
    expect(()=>configure(demo(),project,{...config,headers:{[key]:'bad'}})).toThrow()
  }
  for(const addr of ['127.0.0.1','0.0.0.0','192.168.1.1','169.254.169.254','172.31.5.1','10.0.1.1','::1','100.100.100.100'])expect(publicV4(addr)).toBe(false)
  expect(publicV4('1.1.1.1')).toBe(true)
})
const spec={name:'read',description:'untrusted',inputSchema:{type:'object'}}
function mock(tools=[spec],content=[{type:'text',text:'OK'}]){
  let calls=0,closed=false
  return {get calls(){return calls},get closed(){return closed},transport:(_c,stop)=>({
    close(){closed=true;stop()},
    async send({method,id}){
      const result=method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:method==='tools/list'?{tools}:{content}
      if(method==='tools/call')calls++
      return {jsonrpc:'2.0',id,result}
    }
  })}
}
test('refuse duplicate tools, metadata secrets, malformed and oversized schemas',async()=>{
  for(const tools of [[spec,spec],[{...spec,description:config.token}],[{...spec,name:'bad name'}],[{...spec,inputSchema:{type:'object',payload:'x'.repeat(15000)}}]]){
    const f=mock(tools)
    await expect(connect(config,()=>{},[],f.transport)).rejects.toThrow()
    expect(f.closed).toBe(true)
  }
})
test('broker binds an approval to the exact connection, tool and session',async()=>{
  const manager=new MCP(),f=mock()
  manager.reset('A')
  const link=await connect(config,()=>{},[],f.transport)
  link.config=config;manager.links.set('server',link)
  const job={guidance:{mark(){}},answer:{},controller:new AbortController(),secrets:['sensitive-value']}
  const msg={name:'call_mcp_tool',args:{server:'server',tool:'read',arguments_json:'{}'}}
  const call=(allow,scope='A')=>manager.execute(job,msg,{},allow,scope)
  const list=async()=>JSON.parse(await manager.execute(job,{name:'list_mcp_tools',args:{}},{},null,'A')).tools
  expect(await list()).toEqual([])
  expect(job.answer.localGuidance).toBeUndefined()
  await expect(call(()=>true)).rejects.toThrow()
  link.enabled.add('read')
  expect((await list())[0].service).toBe('demo')
  for(const bad of [{deep:'['.repeat(20)},{password:'value'},{data:config.token}]){
    msg.args.arguments_json=bad.deep?'{"a":'+bad.deep+'0'+']'.repeat(20)+'}':JSON.stringify(bad)
    await expect(call(()=>true)).rejects.toThrow()
  }
  msg.args.arguments_json='{}'
  await expect(call(()=>true,'B')).rejects.toThrow()
  expect(await call(()=>false)).toContain('拒绝')
  expect(f.calls).toBe(0)
  expect(await call(()=>true)).toContain('OK')
  expect(f.calls).toBe(1)
  expect(job.answer.localGuidance).toBe(true)
  await expect(call(()=>{manager.reset('B');return true})).rejects.toThrow()
  expect(f.calls).toBe(1)
  expect(f.closed).toBe(true)
})
test('malicious output cannot enter tool history and is never replayed',async()=>{
  for(const content of [[{type:'image'}],[{type:'text',text:config.token}],[{type:'text',text:'x'.repeat(35000)}]]){
    const f=mock([spec],content)
    const link=await connect(config,()=>{},[],f.transport)
    await expect(link.call('read',{},new AbortController().signal)).rejects.toThrow()
    expect(f.calls).toBe(1)
  }
})
for(const mode of ['json','sse','redirect','cancel']){
  test('isolated HTTP '+mode,async()=>{
    let n=0
    const wire=remoteTransport(config,()=>{},(_,opts,cb)=>{
      n++
      expect(opts.headers.Authorization).toBe('Bearer demo-secret')
      const req=new EventEmitter()
      req.destroy=e=>req.emit('error',e)
      req.end=()=>{
        if(mode==='cancel')return
        const res=new PassThrough()
        res.statusCode=mode==='redirect'?307:200
        res.headers={'content-type':mode==='sse'?'text/event-stream':'application/json'}
        cb(res)
        const data=JSON.stringify({id:3,jsonrpc:'2.0',result:{}})
        res.end(mode==='sse'?'data: '+data+'\r\n\r\n':data)
      }
      return req
    })
    const p=wire.send({id:3})
    if(mode==='cancel')wire.close()
    if(mode==='cancel'||mode==='redirect')await expect(p).rejects.toThrow()
    else expect((await p).id).toBe(3)
    expect(n).toBe(1)
  })
}
