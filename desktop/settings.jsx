import {UpdateSettings} from './update-settings.jsx'
import {InteractionPanel} from './interaction-panel.jsx'
import {AgentTeamSettings} from './agent-roster.jsx'
import React,{useRef,useEffect} from 'react'
import {engines} from './search-engines.mjs'
import {Avatar} from './account-menu.jsx'
import {UserRound,Search,ArrowLeft,SlidersHorizontal,Users,Plug,Puzzle,Wallet,Monitor,Info} from 'lucide-react'

const pages=[['profile','个人资料',UserRound,'账户'],['account','使用情况和计费',Wallet,'账户','余额 用量'],['general','常规',SlidersHorizontal,'应用','权限 模型 工作区 网页搜索 必应 百度 Bing Baidu DuckDuckGo 自动 会话 标题 摘要'],['team','协同',Users,'应用','多 Agent 多agent 协作 子任务 成员 角色 能力 分工 助手 调度 模型'],['interaction','浏览器与电脑',Monitor,'应用','浏览器 页面 导航 电脑操控 窗口 授权 browser computer use'],['updates','版本与更新',Info,'应用','关于 版本 更新 安装 下载 自动升级 update version installer'], ['skills','技能与项目指令',Puzzle,'集成','skills agents.md'],['mcp','MCP 服务',Plug,'集成']]
export function SettingsPage({page,navigate,close,session,state,run,team,setTeam,onOpenBrowser,children}){
  const [query,filter]=React.useState(''),[titleSaving,setTitleSaving]=React.useState(false)
  async function toggleTitleGeneration(enabled){
    if(titleSaving)return
    setTitleSaving(true)
    try{await run('autoSessionTitles',enabled)}finally{setTitleSaving(false)}
  }
  const matches=pages.filter(([id,label,,group,tags])=>[id,label,group,tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const ref=useRef()
  useEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const models=state.models
  const options=models.map(m=><option key={m} value={m}>{m}</option>)
  return <dialog ref={ref} aria-label="设置" className="preferences" onCancel={e=>{e.preventDefault();close()}}>
    <nav aria-label="设置分类">
      {state.busy&&<button onClick={close}>{state.awaiting?'等待审批 · 返回对话':'任务运行中 · 返回对话'}</button>} 
      <button id="settings-back" onClick={close}><ArrowLeft/>返回应用</button>
      <label className="pref-search"><Search/><input placeholder="搜索设置" aria-label="搜索设置" value={query} onChange={e=>filter(e.target.value)}/></label>
      {!matches.length&&<p>没有匹配的设置</p>}
      {matches.map(([id,label,Icon,group],i)=><React.Fragment key={id}>
        {matches[i-1]?.[3]!==group&&<h3>{group}</h3>}
        <button id={id+'-open'} aria-current={page===id?'page':undefined} onClick={()=>navigate(id)}><Icon/>{label}</button></React.Fragment>)}
    </nav>
    <div className="pref-scroll" key={page}><div className="pref-content">
      {page==='profile'&&<section className="pref-profile">
        <Avatar name={state.account}/><h1>{state.account||'API Key'}</h1>
        <p>{state.account?'ManboAPI 账户':'密钥登录'}</p>
        <div className="profile-counts">{[[state.projects.length,'项目'],[state.sessions.length,'会话'],[state.sessions.reduce((sum,s)=>sum+s.messageCount,0),'消息']].map(([n,label])=><div key={label}><b>{n}</b>{label}</div>)}</div>
        <button onClick={()=>navigate('account')}><Wallet/>查看余额和消费记录</button>
      </section>}
      {page==='general'&&<>
        <h1>常规</h1>
        {typeof state.autoSessionTitles==='boolean'&&<>
          <label className="pref-row">自动总结会话标题<input type="checkbox" id="auto-session-titles" aria-describedby="auto-session-titles-note" checked={state.autoSessionTitles} disabled={titleSaving} onChange={e=>toggleTitleGeneration(e.target.checked)}/></label>
          <p id="auto-session-titles-note">新会话首次成功回复后，使用会话模型和首条请求的有限文本，额外生成一次简短标题（可能产生少量模型费用）。手动改名优先，直接检索不会增加模型请求。</p>
        </>}
        <label className="pref-row">全局网页搜索<select id="search-engine" value={state.searchEngine} disabled={!!state.tasks.length} onChange={e=>run('searchEngine',e.target.value)}>
          {Object.entries(engines).map(([id,e])=><option key={id} value={id}>{e.label}</option>)}
        </select></label>
        <p>所有会话的 /search 和主 Agent 共用这个引擎。用 /bing、/baidu 或 /ddg 可临时切换。直接命令不调用模型，搜索词会发送给所选网站。</p>
        <label className="pref-row">当前会话模型<select value={session.model} disabled={!!state.busy||!models.length} onChange={e=>run('model',e.target.value)}>{options}</select></label>
        <div className="pref-row">工作空间<span>{session.root||'独立聊天'}</span></div>
        <label className="pref-row">当前权限（全局默认）<select id="global-permission" value={state.permission?.globalMode||'default'} onChange={e=>run('globalPermission',e.target.value)}>
          <option value="default">默认权限</option><option value="full">完整访问权限</option>
        </select></label>
        <p>适用于当前账号未设置独立权限的所有对话。对话输入框中的权限设置仅覆盖该对话，可随时恢复“跟随全局默认”。{state.permission?.overrideMode&&state.permission.overrideMode!=='inherit'?' 当前对话使用独立配置。':''} 高风险操作及 MCP、浏览器和电脑操控始终需要批准。</p>
      </>}
      {page==='updates'&&<UpdateSettings state={state} run={run}/>}
      {page==='interaction'&&<InteractionPanel key={session.id} state={state} run={run} onOpenBrowser={onOpenBrowser}/>}
      {page==='team'&&<AgentTeamSettings {...{state,session,team,setTeam,run}}/>}
      {children}
    </div></div>
  </dialog>
}
export function freshTeam(){
  return {auto:false,route:'',model:'',limit:3,enabled:false,peerCollaboration:false,tasks:[{task:'分析现状和需求，给出有依据的解决方案。'},{task:'独立检查风险、边界情况和验证方法。'}]}
}
