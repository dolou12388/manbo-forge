// Memory-only, session and model scoped interaction lease. Each prepared
// operation is one-shot and individually approved by the trusted main process.
export const browserNames=Object.freeze(['browser_open','browser_read','browser_follow','browser_click','browser_type','browser_select','browser_scroll','browser_key','browser_back','browser_forward','browser_reload','browser_tab','browser_screenshot','browser_click_at','browser_request_takeover'])
export const computerNames=Object.freeze(['computer_observe','computer_click','computer_type','computer_scroll'])
export const interactionNames=Object.freeze([...browserNames,...computerNames])
export const visionNames=Object.freeze(['browser_screenshot','browser_click_at'])
const allowedKeys={browser_open:['url'],browser_read:[],browser_follow:['ref'],browser_click:['ref'],browser_type:['ref','text'],browser_select:['ref','option'],browser_scroll:['direction'],browser_key:['key'],browser_back:[],browser_forward:[],browser_reload:[],browser_tab:['action','tab'],browser_screenshot:[],browser_click_at:['ref','x','y'],browser_request_takeover:['reason'],computer_observe:[],computer_click:['ref'],computer_type:['ref','text'],computer_scroll:['ref','direction']}
const labels={browser_open:'打开网页',browser_read:'读取网页',browser_follow:'打开网页链接',browser_click:'点击网页元素',browser_type:'输入网页内容',browser_select:'选择网页选项',browser_scroll:'滚动网页',browser_key:'网页按键',browser_back:'网页后退',browser_forward:'网页前进',browser_reload:'刷新网页',browser_tab:'网页标签操作',browser_screenshot:'网页截图',browser_click_at:'点击网页坐标',browser_request_takeover:'请求用户接管浏览器',computer_observe:'观察选中窗口',computer_click:'点击窗口控件',computer_type:'填写窗口控件',computer_scroll:'滚动窗口控件'}
const bounded=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v)
const keys=new Set(['Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End','Escape'])
export function checkInteractionArgs(name,args){
  const fields=allowedKeys[name]
  if(!fields||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length!==fields.length||fields.some(k=>!Object.hasOwn(args,k)))throw Error('浏览器或电脑工具参数无效')
  for(const k of fields){
    if(k==='direction'){if(!['up','down'].includes(args[k]))throw Error('滚动方向无效')}
    else if(k==='ref'||k==='option'){if(!bounded(args[k],160))throw Error('控件或网页引用无效')}
    else if(k==='key'){if(!keys.has(args[k]))throw Error('按键无效')}
    else if(k==='action'){if(!['new','switch','close'].includes(args[k]))throw Error('标签操作无效')}
    else if(k==='x'||k==='y'){if(!Number.isSafeInteger(args[k])||args[k]<0||args[k]>16384)throw Error('网页坐标无效')}
    else if(!bounded(args[k],k==='url'||k==='tab'&&args.action==='new'?2048:k==='tab'?160:500))throw Error('操作输入无效或过长')
  }
  return Object.freeze({...args})
}
export const interactionLabel=name=>labels[name]||'交互操作'
export class InteractionBroker{
  #owner='';#epoch=0;#browserEpoch=0;#computerEpoch=0;#browserAllowed=true;#vision=false;#windows=[];#controller=new AbortController();#browserController=new AbortController();#plans=new WeakMap()
  constructor(browser,computer){this.browser=browser;this.computer=computer}
  #invalidateBrowser(){
    this.#browserController.abort()
    this.#browserController=new AbortController()
    this.#browserEpoch++
  }
  reset(){
    this.#controller.abort()
    this.#controller=new AbortController()
    this.#invalidateBrowser()
    this.#epoch++
    this.#owner='';this.#vision=false;this.#windows=[]
    this.#plans=new WeakMap()
    this.browser.reset()
    this.computer.clearAll()
  }
  reconcile(scope){if(this.#owner&&this.#owner!==scope)this.reset()}
  #bind(scope){if(typeof scope!=='string'||!scope)throw Error('请先选择有效的已登录会话');this.reconcile(scope);this.#owner=scope}
  setPolicy(allowed){
    if(typeof allowed!=='boolean')throw Error('浏览器全局策略无效')
    if(allowed===this.#browserAllowed)return
    this.#browserAllowed=allowed;this.#invalidateBrowser()
    if(!allowed){this.#vision=false;this.browser.reset()}
  }
  setViewport(scope,value){
    if(this.#owner!==scope||!scope||!this.#browserAllowed)return
    this.browser.setViewport?.(scope,value)
  }
  setObscured(value){this.browser.setObscured?.(value===true)}
  view(scope){
    const match=!!scope&&scope===this.#owner
    // Availability does not bind resources, and has no browser/proxy startup
    // effect. Only the selected primary turn can acquire its own lease.
    const candidate=this.browser.state(match?scope:'')
    const b=match?candidate:{open:false,origin:'',canBack:false,canForward:false,tabs:[],activeTab:null,takeover:false,visible:false,nativeVisible:false,embedded:!!candidate?.embedded,hostObscured:!!candidate?.hostObscured,viewportEpoch:candidate?.viewportEpoch||0}
    const c=this.computer.status({owner:match?scope:''})
    return {browser:{...b,allowed:this.#browserAllowed,enabled:!!scope&&this.#browserAllowed,vision:match&&this.#browserAllowed&&this.#vision},computer:{...c,enabled:match&&!!c.selected,windows:match?this.#windows:[]}}
  }
  admission(scope){
    if(scope)this.#bind(scope)
    const v=this.view(scope)
    return Object.freeze({scope,epoch:this.#epoch,browserEpoch:this.#browserEpoch,computerEpoch:this.#computerEpoch,browser:v.browser.enabled&&!v.browser.takeover,browserVision:v.browser.enabled&&!v.browser.takeover&&v.browser.vision,computer:v.computer.enabled})
  }
  valid(admission,scope,kind){
    if(!admission||admission.scope!==scope||this.#owner!==scope||admission.epoch!==this.#epoch||admission[kind]!==true)return false
    const view=this.view(scope)
    return kind==='browser'?admission.browserEpoch===this.#browserEpoch&&view.browser.enabled&&!view.browser.takeover:kind==='computer'&&admission.computerEpoch===this.#computerEpoch&&view.computer.enabled
  }
  async manage(scope,type,value){
    this.#bind(scope)
    switch(type){
      case 'interactionBrowserEnable':
        this.setPolicy(value)
        return
      case 'interactionBrowserVision':
        if(typeof value!=='boolean'||!this.#browserAllowed||this.browser.state(scope).takeover)throw Error('请先启用浏览器并结束用户接管')
        if(this.#vision!==value){this.#invalidateBrowser();this.#vision=value}
        return
      case 'interactionBrowser':{
        if(!this.#browserAllowed)throw Error('请先在设置中允许使用内置浏览器')
        if(!value||!['open','back','forward','reload','focus','hide','close','newTab','switchTab','closeTab','takeover','release'].includes(value.action))throw Error('浏览器操作无效')
        const {action}=value
        if(['open','newTab'].includes(action)&&!bounded(value.url,2048))throw Error('网址无效')
        if(['switchTab','closeTab'].includes(action)&&!bounded(value.tab,160))throw Error('标签页无效')
        if(['takeover','release','close'].includes(action))this.#invalidateBrowser()
        if(action==='close')this.#vision=false
        await this.browser.manual(scope,action,['switchTab','closeTab'].includes(action)?value.tab:value.url)
        return
      }
      case 'interactionComputerList':{
        const epoch=this.#epoch
        const rows=await this.computer.list({owner:scope})
        if(epoch!==this.#epoch||scope!==this.#owner)throw Error('会话已变化，未保留窗口清单')
        this.#windows=Array.isArray(rows)?rows:[]
        return
      }
      case 'interactionComputerSelect':
        if(typeof value?.targetId!=='string'||!this.#windows.some(w=>(w.targetId||w.id)===value.targetId))throw Error('请从刚刷新出的窗口清单中选择')
        await this.computer.select({owner:scope,targetId:value.targetId})
        this.#computerEpoch++;this.#windows=[]
        return
      case 'interactionComputerClear':
        this.computer.clear({owner:scope});this.#computerEpoch++;this.#windows=[]
        return
      default:throw Error('交互操作无效')
    }
  }
  async prepare(admission,scope,name,args){
    const kind=browserNames.includes(name)?'browser':computerNames.includes(name)?'computer':null
    if(!kind||!this.valid(admission,scope,kind))throw Error('本轮交互授权不可用：请在当前会话启用浏览器或选择窗口；用户接管后需新一轮任务')
    if(visionNames.includes(name)&&(!admission.browserVision||!this.#vision))throw Error('尚未明确启用当前模型的网页截图能力')
    const params=checkInteractionArgs(name,args)
    const plan=kind==='browser'?await this.browser.prepare(scope,name,params):await this.computer.prepare({owner:scope,action:name.slice(9),...params})
    if(!this.valid(admission,scope,kind))throw Error('会话或交互授权已变化')
    const summary=typeof plan.summary==='string'?{title:labels[name],detail:plan.summary}:plan.summary
    if(!summary||typeof summary.detail!=='string'||!summary.detail||summary.detail.length>8000)throw Error('操作目标无法安全预览')
    const handle=Object.freeze({kind,title:labels[name],detail:summary.detail,...(name==='browser_read'&&plan.readOrigin?{readOrigin:plan.readOrigin}:{})})
    this.#plans.set(handle,{kind,plan,admission,scope,name})
    return handle
  }
  async execute(handle,{approved,scope,signal,approveNetwork}={}){
    const entry=this.#plans.get(handle)
    if(!entry||approved!==true)throw Error('交互操作尚未获得逐项批准')
    this.#plans.delete(handle)
    if(entry.scope!==scope||!this.valid(entry.admission,scope,entry.kind))throw Error('会话或交互授权已变化，未执行')
    const combined=AbortSignal.any([this.#controller.signal,...(entry.kind==='browser'?[this.#browserController.signal]:[]),...(signal?[signal]:[])])
    combined.throwIfAborted()
    const guardedApprover=async(details,options)=>{
      if(combined.aborted||!this.valid(entry.admission,scope,'browser')||typeof approveNetwork!=='function')return false
      const result=await approveNetwork(details,{signal:AbortSignal.any([combined,...(options?.signal?[options.signal]:[])])})
      return result===true&&!combined.aborted&&!options?.signal?.aborted&&this.valid(entry.admission,scope,'browser')
    }
    const result=entry.kind==='browser'?await this.browser.execute(entry.plan,{signal:combined,approveNetwork:guardedApprover}):await this.computer.execute(entry.plan,{approved:true,signal:combined})
    combined.throwIfAborted()
    if(entry.name==='browser_request_takeover'&&this.browser.state(scope).takeover){this.#invalidateBrowser();return result}
    if(!this.valid(entry.admission,scope,entry.kind))throw Error('交互范围已变化，请核对实际结果')
    return result
  }
}
