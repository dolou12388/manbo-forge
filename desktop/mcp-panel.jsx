import React,{useState} from 'react'
import {X,Plus,Plug} from 'lucide-react'

export function McpPanel({state,run,close,project}){
  const [draft,set]=useState(null),[busy,wait]=useState(false),[error,fail]=useState('')
  function edit(v){
    fail('')
    set({...v,args:JSON.stringify(v.args||[]),headers:'',token:'',keep:!!v.secured,remote:!!v.url})
  }
  function field(key){return {value:draft[key]||'',onChange:e=>set({...draft,[key]:e.target.value})}}
  async function act(type,value){
    wait(true);fail('')
    try{if(await run('mcp'+type,value))set(null);else fail('操作未完成，请检查配置和服务状态。')}
    finally{wait(false)}
  }
  function submit(e){
    e.preventDefault()
    try{
      const {id,name,scope,url,command,remote,token,keep}=draft
      const data=remote?{url,token,keep,headers:JSON.parse(draft.headers||'{}')}:{command,args:JSON.parse(draft.args)}
      if(remote&&!url)throw Error()
      act('Save',{id,name,scope,...data})
    }catch{fail('请检查地址和 JSON 格式')}
  }
  return <div className="shade"><article className="mcp-box" role="dialog" aria-label="MCP 服务">
    <h2><Plug/>MCP 服务<button disabled={busy} title="关闭" onClick={close}><X/></button></h2>
    {error&&<p className="error">{error}</p>}
    {draft?<form onSubmit={submit}>
      {!draft.id&&<details><summary>导入单项 JSON</summary>
        <textarea placeholder={'{"name":"Example","command":"D:\\\\App\\\\example.exe","args":[]}'} {...field('json')}/>
        <button type="button" onClick={()=>{try{
          const {name,command,args,url}=JSON.parse(draft.json)
          if(!name||(!command&&!url))throw Error()
          edit({name,command,args,url,scope:draft.scope})
        }catch{fail('需要 name、command 和 args，或 name 和 url')}}}>填入表单</button></details>}
      <label>名称<input required maxLength={48} {...field('name')}/></label>
      <label>可用范围<select {...field('scope')}><option value="global">当前身份 · 全局</option>{project&&<option value="project">当前项目</option>}</select></label>
      <label>连接方式<select value={draft.remote?'http':'stdio'} onChange={e=>set({...draft,remote:e.target.value==='http',keep:false})}><option value="stdio">本地 stdio</option><option value="http">远程 Streamable HTTP</option></select></label>
      {draft.remote?<><label>HTTPS 地址<input required type="url" {...field('url')}/></label>
        {draft.secured&&<label><input type="checkbox" checked={draft.keep} onChange={e=>set({...draft,keep:e.target.checked})}/>保留原凭证（仅限原地址）</label>}
        {!draft.keep&&<><label>Bearer Token（可选）<input type="password" autoComplete="off" {...field('token')}/></label>
        <label>自定义 X- 请求头（JSON 对象）<input type="password" autoComplete="off" {...field('headers')}/></label></>}
      </>:<><label>本机程序绝对路径<input required placeholder="D:\App\Example\server.exe" {...field('command')}/></label>
      <label>启动参数（JSON 字符串数组）<textarea required {...field('args')}/></label>
      <small>使用独立临时目录。脚本请写绝对路径，参数中不要填写密钥。</small></>}
      <footer><button type="button" disabled={busy} onClick={()=>{set(null);fail('')}}>取消</button><button className="primary" disabled={busy}>保存配置</button></footer>
    </form>:<>
      <p>连接仅在当前会话生效。逐项启用工具，每次调用均需审批。</p>
      {state.mcp.map(c=><section key={c.id}>
        <b>{c.name} · {c.scope==='global'?'全局':'项目'}</b>
        <small>{c.connected?'已连接 · '+c.tools.length+' 个工具':'未连接'} · {c.url||c.command}</small>
        <div className="mcp-actions">
          <button disabled={busy} onClick={()=>act(c.connected?'Disconnect':'Connect',{id:c.id})}>{c.connected?'断开':'连接并发现工具'}</button>
          <button disabled={busy} onClick={()=>edit(c)}>编辑</button>
          <button disabled={busy} onClick={()=>{if(window.confirm('移除 '+c.name+' 的配置并断开连接？'))act('Remove',{id:c.id})}}>移除</button>
        </div>
        {c.tools.map(t=><details key={t.name}><summary><input type="checkbox" disabled={busy} checked={t.enabled} onChange={e=>act('Toggle',{id:c.id,name:t.name,enabled:e.target.checked})}/>{t.name}</summary>
        <p>{t.description}</p><pre>{JSON.stringify(t.inputSchema,null,2)}</pre></details>)}
      </section>)}
      <footer><button className="primary" disabled={busy} onClick={()=>edit({scope:project?'project':'global'})}><Plus/>添加服务</button></footer>
    </>}
  </article></div>
}
