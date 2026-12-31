import {useRouteMotion} from './route-motion.mjs'
import {ClickDiagnosticSettings} from './click-diagnostic-ui.jsx'
import {UpdateSettings} from './update-settings.jsx'
import {ContextMemorySettings} from './context-ui.jsx'
import {ArchiveSettings} from './library.jsx'
import {InteractionPanel} from './interaction-panel.jsx'
import {AgentTeamSettings} from './agent-roster.jsx'
import React,{useRef,useEffect} from 'react'
import {engines} from './search-engines.mjs'
import {Avatar} from './account-menu.jsx'
import {UserRound,Search,ArrowLeft,SlidersHorizontal,RefreshCw,Users,Plug,Puzzle,Wallet,Monitor,Info,Bookmark,Archive} from 'lucide-react'

const pages=[['profile','个人资料',UserRound,'账户'],['account','使用情况和计费',Wallet,'账户','余额 用量 兑换码 商城 奖励 赠送'],['archive','归档',Archive,'账户','归档 恢复 清空 删除 archive'],['general','常规',SlidersHorizontal,'应用','协议 Chat Responses 权限 模型 工作区 无项目会话 默认目录 文件夹 网页链接 HTML 打开方式 系统默认浏览器 内置浏览器 网页搜索 必应 百度 Bing Baidu DuckDuckGo 自动 会话 标题 摘要 任务 进度 弹窗 通知 提醒 图片 生图 图像 生成 编辑 image'],['context','上下文与记忆',Bookmark,'应用','上下文 压缩 token 预算 项目记忆 context memory'],['team','子代理',Users,'应用','多 Agent 多agent 协作 子任务 成员 角色 能力 分工 助手 调度 模型'],['interaction','浏览器与电脑',Monitor,'应用','浏览器 页面 导航 电脑操控 窗口 授权 browser computer use'],['updates','版本与更新',Info,'应用','关于 版本 更新日志 发行说明 安装 下载 自动升级 update version installer changelog release notes'], ['skills','技能与项目指令',Puzzle,'集成','skills agents.md'],['mcp','MCP 服务',Plug,'集成']]
export function SettingsPage({page,navigate,close,session,state,run,team,setTeam,onOpenBrowser,children}){
  const [query,filter]=React.useState(''),[titleSaving,setTitleSaving]=React.useState(false),[noticeSaving,setNoticeSaving]=React.useState(false),[browserSaving,setBrowserSaving]=React.useState(false)
  async function toggleTitleGeneration(enabled){
    if(titleSaving)return
    setTitleSaving(true)
    try{await run('autoSessionTitles',enabled)}finally{setTitleSaving(false)}
  }
  async function toggleTaskNotices(enabled){
    if(noticeSaving)return
    setNoticeSaving(true)
    try{await run('taskNotifications',enabled)}finally{setNoticeSaving(false)}
  }
  const [studioLoading,loadStudio]=React.useState(false),studioRefreshId=useRef(0)
  const studio=state.imageStudio,studioBusy=!!state.tasks.length
  async function reloadStudio(){
    if(studioBusy||!studio?.enabled)return
    const id=++studioRefreshId.current;loadStudio(true)
    try{await run('imageStudioRefresh')}finally{if(id===studioRefreshId.current)loadStudio(false)}
  }
  useEffect(()=>{
    if(page==='general'&&studio?.enabled&&!studioBusy)void reloadStudio()
    else{studioRefreshId.current++;loadStudio(false)}
  },[page,!!studio?.enabled,studioBusy])
  const studioMissing=studio?.preferred&&!studio.models.some(m=>m.id===studio.preferred)
  const studioHint=studioBusy?'任务结束后可切换':studioLoading&&!studio?.models.length?'正在获取可用模型…':studio?.status==='legacy'?'当前设备尚未授权生图，可使用有权限的 API Key。':studio?.status==='error'?'获取模型失败，请刷新。':studio?.status==='ready'&&!studio.models.length?'当前凭证无可用生图模型。':studio?.status==='ready'&&studioMissing?'指定模型不可用，请重新选择。':studio?.status==='idle'&&!studio.models.length?'尚未获取可用模型，请刷新。':''
  const matches=pages.filter(([id,label,,group,tags])=>[id,label,group,tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const ref=useRef(),surface=useRouteMotion('setting:'+page,{enter:true,offset:2})
  React.useLayoutEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const models=state.models
  const options=models.map(m=><option key={m} value={m}>{m}</option>)
  return <dialog ref={ref} aria-label="设置" className="preferences" onCancel={e=>{e.preventDefault();close()}}>
    <nav aria-label="设置分类">
      <div className="pref-nav-top">
        <button id="settings-back" onClick={close} title={state.busy?(state.awaiting?'等待审批 · 返回对话':'任务运行中 · 返回对话'):'返回应用'}><ArrowLeft/>{state.busy?(state.awaiting?'返回待审批对话':'返回任务'):'返回应用'}</button>
        <label className="pref-search"><Search/><input placeholder="搜索设置" aria-label="搜索设置" value={query} onChange={e=>filter(e.target.value)}/></label>
      </div>
      <div className="pref-nav-links">
        {!matches.length&&<p>没有匹配的设置</p>}
        {matches.map(([id,label,Icon,group],i)=><React.Fragment key={id}>
          {matches[i-1]?.[3]!==group&&<h3>{group}</h3>}
          <button id={id+'-open'} aria-current={page===id?'page':undefined} onClick={()=>navigate(id)} title={label}><Icon/><span>{label}</span></button></React.Fragment>)}
      </div>
    </nav>
    <div className={"pref-scroll"+(page==="skills"?" skills-page":"")} key={page}><div ref={surface} className="pref-content">
      {page==='profile'&&<section className="pref-profile">
        <Avatar name={state.account}/><h1>{state.account||'API Key'}</h1>
        <p>{state.account?'ManboAPI 账户':'密钥登录'}</p>
        <div className="profile-counts">{[[state.projects.length,'项目'],[state.sessions.length,'会话'],[state.sessions.reduce((sum,s)=>sum+s.messageCount,0),'消息']].map(([n,label])=><div key={label}><b>{n}</b>{label}</div>)}</div>
        <button onClick={()=>navigate('account')}><Wallet/>查看余额和消费记录</button>
      </section>}
      {page==='general'&&<section className="pref-general">
        <h1>常规</h1>
        <section className="pref-setting-group" aria-labelledby="pref-defaults">
          <h2 id="pref-defaults">默认设置</h2>
          {state.browserOpenMode&&<div className="pref-row pref-setting-row">
            <label htmlFor="browser-open-mode">HTML 与网页链接打开方式</label>
            <select id="browser-open-mode" value={state.browserOpenMode} disabled={browserSaving} onChange={async e=>{if(browserSaving)return;setBrowserSaving(true);try{await run('browserOpenMode',e.target.value)}finally{setBrowserSaving(false)}}}>
              <option value="embedded">内置浏览器（默认）</option><option value="system">系统默认浏览器</option>
            </select>
          </div>}
          {state.chatProtocol&&<div className="pref-row pref-setting-row"><div className="pref-setting-info"><label htmlFor="chat-protocol">对话协议</label>{state.chatProtocol.reason&&<small id="chat-protocol-reason">{state.chatProtocol.reason}</small>}</div><select id="chat-protocol" aria-describedby={state.chatProtocol.reason?'chat-protocol-reason':undefined} value={state.chatProtocol.mode} disabled={state.chatProtocol.busy} onChange={e=>run('chatProtocol',e.target.value)}><option value="chat">Chat Completions（默认）</option><option value="responses" disabled={!state.chatProtocol.available}>Responses</option></select></div>}
          {state.imageStudio&&<><div className="pref-row pref-setting-row">
            <label htmlFor="image-studio-enabled">允许 Agent 生成和编辑图片</label>
            <input id="image-studio-enabled" className="pref-toggle" type="checkbox" checked={state.imageStudio.enabled} disabled={!state.imageStudio.enabled&&!!state.tasks.length} onChange={e=>run('imageStudioEnabled',e.target.checked)}/>
          </div>{state.imageStudio.enabled&&<div className="pref-row pref-setting-row">
            <div className="pref-setting-info"><label htmlFor="image-studio-model">生图模型</label>{studioHint&&<small id="image-studio-status" role="status">{studioHint}</small>}</div>
            <div className="studio-model-control"><select id="image-studio-model" value={studio.preferred} disabled={studioBusy} aria-describedby={studioHint?'image-studio-status':undefined} onChange={e=>run('imageStudioPreference',e.target.value)}>
            <option value="">自动选择</option>{studioMissing&&<option value={studio.preferred} disabled>{studio.preferred}（{studio.status==='ready'?'不可用':'待核验'}）</option>}
            {studio.models.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select>
            <button type="button" id="image-studio-refresh" aria-label="刷新生图模型" title="刷新生图模型" disabled={studioLoading||studioBusy} onClick={reloadStudio}><RefreshCw size={15}/></button></div>
          </div>}</>}
          {state.chatDirectory&&<div className="pref-row pref-setting-row chat-directory-row">
            <div className="pref-setting-info"><strong>无项目会话默认目录</strong>
              <small title={state.chatDirectory}>{state.chatDirectory}</small>
              <small>每个独立会话使用单独的子目录。更改后，已有文件保留在原处。</small>
            </div>
            <div className="chat-directory-actions">
              {state.customChatDirectory&&<button type="button" onClick={()=>run('chatDirectory','reset')}>恢复默认</button>}
              <button type="button" id="choose-chat-directory" onClick={()=>run('chatDirectory','choose')}>选择目录</button>
            </div>
          </div>}
          {typeof state.autoSessionTitles==='boolean'&&<div className="pref-row pref-setting-row">
            <div className="pref-setting-info"><label htmlFor="auto-session-titles">自动总结会话标题</label><small id="auto-session-titles-note">首次成功回复后，用会话模型和首条请求的有限文本生成标题，可能产生额外模型费用。手动改名优先，直接检索不生成标题。</small></div>
            <input className="pref-toggle" type="checkbox" id="auto-session-titles" aria-describedby="auto-session-titles-note" checked={state.autoSessionTitles} disabled={titleSaving} onChange={e=>toggleTitleGeneration(e.target.checked)}/>
          </div>}
          {typeof state.taskNotifications==='boolean'&&<div className="pref-row pref-setting-row">
            <div className="pref-setting-info"><label htmlFor="task-notifications">任务进度提醒</label><small id="task-notifications-note">提醒任务开始、关键进度、待审批和结束。后台使用系统通知，不显示任务正文。</small></div>
            <input className="pref-toggle" type="checkbox" id="task-notifications" aria-describedby="task-notifications-note" checked={state.taskNotifications} disabled={noticeSaving} onChange={e=>toggleTaskNotices(e.target.checked)}/>
          </div>}
          <div className="pref-row pref-setting-row">
            <div className="pref-setting-info"><label htmlFor="search-engine">网页搜索引擎</label><small id="search-engine-note">用于 /search 和主 Agent。直接命令不调用模型，搜索词会发送至所选网站。</small></div>
            <select id="search-engine" aria-describedby="search-engine-note" title="可用 /bing、/baidu、/ddg 临时切换" value={state.searchEngine} disabled={!!state.tasks.length} onChange={e=>run('searchEngine',e.target.value)}>
              {Object.entries(engines).map(([id,e])=><option key={id} value={id}>{e.label}</option>)}
            </select>
          </div>
          <div className="pref-row pref-setting-row">
            <div className="pref-setting-info"><label htmlFor="global-permission">默认权限</label><small id="global-permission-note">适用于未单独设置的会话。完整访问直接执行本机开发操作，仅用于可信项目。{state.permission?.overrideMode&&state.permission.overrideMode!=='inherit'?' 当前会话使用独立权限。':''}</small></div>
            <select id="global-permission" aria-describedby="global-permission-note" title="适用于未设置独立权限的会话" value={state.permission?.globalMode||'default'} onChange={e=>run('globalPermission',e.target.value)}>
              <option value="default">默认权限</option><option value="full">完整访问权限</option>
            </select>
          </div>
          <ClickDiagnosticSettings key={state.rendererScope} scope={state.rendererScope}/>
        </section>
        <section className="pref-setting-group" aria-labelledby="pref-session">
          <h2 id="pref-session">当前会话</h2>
          <label className="pref-row pref-setting-row">模型<select aria-label="当前会话模型" value={session.model} disabled={!!state.busy||!models.length} onChange={e=>run('model',e.target.value)}>{options}</select></label>
          <div className="pref-row pref-setting-row">工作空间<span title={session.root||'独立聊天'}>{session.root||'独立聊天'}</span></div>
        </section>
      </section>}
      {page==='archive'&&<ArchiveSettings state={state} run={run}/>}
      {page==='context'&&<ContextMemorySettings state={state} session={session} run={run}/>}
      {page==='updates'&&<UpdateSettings state={state} run={run}/>}
      {page==='interaction'&&<InteractionPanel key={session.id} state={state} run={run} onOpenBrowser={onOpenBrowser}/>}
      {page==='team'&&<AgentTeamSettings {...{state,session,team,setTeam,run}}/>}
      {children}
    </div></div>
  </dialog>
}
export function freshTeam(){
  return {auto:false,route:'',model:'',limit:3,budget:128000,enabled:false,peerCollaboration:false,tasks:[{task:'分析现状和需求，给出有依据的解决方案。'},{task:'独立检查风险、边界情况和验证方法。'}]}
}
