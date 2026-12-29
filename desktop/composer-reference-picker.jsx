import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
// Use FileText rather than lucide's File: Bun's classic renderer bundle
// must not shadow the browser's File constructor used by paste/drop.
import {ArrowLeft,ChevronRight,FileText,Folder,LoaderCircle,Paperclip,Plug,Puzzle,Search,X,AlertCircle} from 'lucide-react'
import {addReference,applyPromptSelection,localCommands,promptTrigger,referenceBinding,safeReferenceCandidate} from './prompt-references.mjs'
import {compositionKey} from './composition-key.mjs'

const icon={file:FileText,folder:Folder,skill:Puzzle,mcp:Plug,command:Search}
const kinds={file:'文件',folder:'目录',skill:'技能',mcp:'MCP 工具',command:'搜索命令'}
const rowKey=r=>r.kind==='command'?r.label:r.token
const emptyResult={key:null,items:[],loading:false,truncated:false,error:''}
const signature=(binding,trigger)=>binding&&trigger?JSON.stringify([binding,trigger.start,trigger.marker,trigger.query]):null
const message=e=>typeof e==='string'&&e.trim()?e.slice(0,160):'候选项暂不可用。'

// Selection is a local draft of broker-issued tokens only. Changing the
// active session, root, model, owner or archive state invalidates the tokens;
// never resurrect a previous selection after returning to that conversation.
export function useReferenceDraft(state,session){
  const binding=referenceBinding(state,session)
  const live=useRef({binding,entries:[],error:''})
  const [,paint]=useState(0)
  if(live.current.binding!==binding)live.current={binding,entries:[],error:''}
  function change(fn){
    if(live.current.binding!==binding)return false
    live.current=fn(live.current);paint(n=>n+1);return true
  }
  function add(item){
    if(!binding||live.current.binding!==binding)return false
    const current=live.current.entries
    if(item.kind==='skill'&&!current.some(r=>r.token===item.token||r.kind===item.kind&&r.label===item.label&&r.detail===item.detail)&&current.filter(r=>r.kind==='skill').length>=3){
      change(old=>({...old,error:'本轮最多选择 3 项技能。'}));return false
    }
    const result=addReference(current,item)
    if(result.error){change(old=>({...old,error:result.error}));return false}
    change(old=>({...old,entries:result.entries,error:''}));return true
  }
  const consume=(scope,tokens)=>{
    // A queued result from session A must not clear session B's new draft.
    if(live.current.binding!==scope)return
    const set=new Set(tokens)
    live.current={...live.current,entries:live.current.entries.filter(e=>!set.has(e.token)),error:''};paint(n=>n+1)
  }
  return {binding,entries:live.current.entries,error:live.current.error,add,consume,
    remove:token=>change(old=>({...old,entries:old.entries.filter(r=>r.token!==token),error:''})),
    clear:()=>change(old=>({...old,entries:[],error:''})),
    fail:error=>change(old=>({...old,error:message(error)}))}
}

export function usePromptPicker({state,session,text,input,draft,referenceDraft,enabled}){
  const binding=referenceDraft.binding
  const [cursor,setCursor]=useState({start:0,end:0}),[composing,setComposing]=useState(false),[focused,setFocused]=useState(false)
  const [dismissed,setDismissed]=useState(null),[navigation,setNavigation]=useState(null),[result,setResult]=useState(emptyResult),[activeKey,setActiveKey]=useState(null)
  const wrapper=useRef(null),list=useRef(null),scope=useRef(binding),triggerRef=useRef(null),serial=useRef(0),pendingCaret=useRef(null),compositionField=useRef(null)
  scope.current=binding
  const trigger=enabled&&focused&&!composing?promptTrigger(text,cursor.start,cursor.end):null
  triggerRef.current=trigger
  const triggerKey=signature(binding,trigger),open=!!triggerKey&&triggerKey!==dismissed
  const navKey=trigger&&binding?JSON.stringify([binding,trigger.start,trigger.marker]):null
  const stack=navigation?.key===navKey&&trigger?.kind==='workspace'?navigation.stack:[]
  const parent=stack.at(-1),canWorkspace=!!session?.root&&!!session?.projectId
  const queryKey=open&&trigger?JSON.stringify([triggerKey,parent?.token||null]):null
  const rows=(open&&trigger?(()=>{
    const local=localCommands(trigger),real=result.key===queryKey?result.items:[]
    const exact=local.filter(r=>r.label.slice(1)===trigger.query.toLowerCase())
    return [...exact,...real,...local.filter(r=>!exact.includes(r))]
  })():[])
  const activeIndex=Math.max(0,rows.findIndex(r=>rowKey(r)===activeKey)),active=rows[activeIndex]
  const activeDescendant=active?'prompt-option-'+activeIndex:undefined

  function readCursor(el){
    if(!el)return
    const start=el.selectionStart??el.value.length,end=el.selectionEnd??start
    setCursor(old=>old.start===start&&old.end===end?old:{start,end})
  }
  function dismiss(){
    if(triggerKey)setDismissed(triggerKey)
    setNavigation(null);setActiveKey(null)
  }
  // Restore the selection immediately after the controlled draft commits,
  // not on a later animation frame that could race the user's next edit.
  useLayoutEffect(()=>{
    const next=pendingCaret.current
    if(!next)return
    pendingCaret.current=null
    const el=input.current
    if(next.binding===binding&&el===next.element&&text===next.text&&el?.value===next.text){
      el.focus({preventScroll:true});el.setSelectionRange(next.caret,next.caret)
    }
  })
  useEffect(()=>{setDismissed(null);setNavigation(null);setResult(emptyResult);setActiveKey(null);setComposing(false);readCursor(input.current)},[binding])
  useEffect(()=>{if(!trigger)setNavigation(null)},[navKey])
  useEffect(()=>{
    if(!open||!trigger||!queryKey)return
    if(trigger.kind==='workspace'&&!canWorkspace){setResult({key:queryKey,items:[],loading:false,truncated:false,error:''});return}
    const channel=window.manbo.references
    if(!channel?.query){setResult({key:queryKey,items:[],loading:false,truncated:false,error:'候选项暂不可用。'});return}
    const owner=session.id,stamp=++serial.current,requestId=crypto.randomUUID?.()||'ref-'+Date.now()+'-'+stamp
    let ended=false,cancelled=false,started=false
    const timer=setTimeout(async()=>{
      if(cancelled)return
      started=true
      try{
        const response=await channel.query(owner,{requestId,kind:trigger.kind,query:trigger.query,...(parent?{parentToken:parent.token}:{})})
        if(cancelled||serial.current!==stamp||scope.current!==binding)return
        if(response?.error){setResult({key:queryKey,items:[],loading:false,truncated:false,error:message(response.error)});return}
        if(response?.requestId!==requestId||!Array.isArray(response.items))throw Error()
        const items=response.items.map(safeReferenceCandidate).filter(Boolean).slice(0,60)
        setResult({key:queryKey,items,loading:false,truncated:!!response.truncated||response.items.length>60,error:''})
      }catch{if(!cancelled&&serial.current===stamp&&scope.current===binding)setResult({key:queryKey,items:[],loading:false,truncated:false,error:'候选项暂不可用，请重试。'})}
      finally{ended=true}
    },100)
    setResult({key:queryKey,items:[],loading:true,truncated:false,error:''})
    return()=>{cancelled=true;clearTimeout(timer);if(started&&!ended&&channel.cancel)Promise.resolve(channel.cancel(owner,{requestId})).catch(()=>{})}
  },[queryKey,open,canWorkspace,binding])
  useEffect(()=>{setActiveKey(null)},[queryKey])
  useEffect(()=>{
    if(!open)return
    const outside=e=>{if(!wrapper.current?.contains(e.target))dismiss()}
    document.addEventListener('pointerdown',outside,true);return()=>document.removeEventListener('pointerdown',outside,true)
  },[open,triggerKey])
  useEffect(()=>{
    if(open&&activeDescendant)list.current?.querySelector('#'+activeDescendant)?.scrollIntoView({block:'nearest'})
  },[activeDescendant,open,queryKey])

  function replace(replacement){
    // Check the currently displayed text and caret, rather than allowing a
    // delayed result or an async stale menu to overwrite a different draft.
    if(!trigger||scope.current!==binding)return false
    const el=input.current
    if(!el||el.value!==text||el.selectionStart!==trigger.end||el.selectionStart!==el.selectionEnd)return false
    const next=applyPromptSelection(text,trigger,replacement)
    if(!next)return false
    pendingCaret.current={...next,binding,element:el}
    draft(next.text);setCursor({start:next.caret,end:next.caret});setFocused(true)
    return true
  }
  function choose(row){
    if(!row||!open||!trigger||scope.current!==binding)return
    const el=input.current
    if(!el||el.value!==text||el.selectionStart!==trigger.end||el.selectionEnd!==trigger.end)return
    if(row.kind==='command'){
      if(replace(row.label+' '))dismiss()
      return
    }
    // Confirm that a real token came from the active result, not a stale DOM
    // click or model-authored text. Only then remove the typed trigger.
    if(result.key!==queryKey||!result.items.some(item=>item.token===row.token))return
    if(referenceDraft.add(row)&&replace(''))dismiss()
  }
  function enterFolder(row){
    if(!trigger||!open||row?.kind!=='folder'||!result.items.some(item=>item.token===row.token)||result.key!==queryKey)return
    if(replace('@')){setNavigation({key:navKey,stack:[...stack,row]});setDismissed(null);setActiveKey(null)}
  }
  function upFolder(){if(stack.length&&replace('@')){setNavigation({key:navKey,stack:stack.slice(0,-1)});setDismissed(null);setActiveKey(null)}}
  function key(e){
    // Returning true skips both picker shortcuts and the outer send handler;
    // composing keys still reach Chromium/IME unchanged, even with no picker.
    if(compositionKey(e,compositionField.current===e.currentTarget))return true
    if(e.key==='Enter'&&!e.shiftKey&&e.repeat){e.preventDefault();return true}
    if(!open)return false
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss();return true}
    if(['ArrowDown','ArrowUp'].includes(e.key)&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){
      e.preventDefault()
      if(rows.length)setActiveKey(rowKey(rows[(activeIndex+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]))
      return true
    }
    if(e.key==='ArrowRight'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&active?.kind==='folder'){e.preventDefault();enterFolder(active);return true}
    if(e.key==='ArrowLeft'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&parent&&!trigger.query){e.preventDefault();upFolder();return true}
    if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){
      // Loading/empty picker Enter is never a model request. Escape closes the
      // picker if the user intended to send the literal typed text.
      e.preventDefault();if(active)choose(active);return true
    }
    return false
  }
  const fieldProps={
    'aria-autocomplete':'list','aria-expanded':open,'aria-controls':open?'prompt-picker-list':undefined,'aria-activedescendant':open?activeDescendant:undefined,'aria-haspopup':'listbox',
    onChange:e=>{pendingCaret.current=null;readCursor(e.currentTarget);setFocused(true);setDismissed(null);draft(e.currentTarget.value)},
    onSelect:e=>readCursor(e.currentTarget),
    onFocus:e=>{setFocused(true);readCursor(e.currentTarget)},
    onBlur:()=>{compositionField.current=null;setComposing(false);setFocused(false)},
    onCompositionStart:e=>{compositionField.current=e.currentTarget;setComposing(true);setNavigation(null)},
    onCompositionEnd:e=>{compositionField.current=null;setComposing(false);setFocused(true);readCursor(e.currentTarget);setDismissed(null)}
  }
  return {open,trigger,parent,stack,rows,activeIndex,loading:result.key===queryKey&&result.loading,truncated:result.key===queryKey&&result.truncated,error:result.key===queryKey?result.error:'',
    noWorkspace:trigger?.kind==='workspace'&&!canWorkspace,fieldProps,wrapper,list,key,choose,enterFolder,upFolder,dismiss,setActive:r=>setActiveKey(rowKey(r))}
}

export function PromptPicker({picker,inline=false}){
  if(!picker.open)return null
  return <div className={'prompt-picker'+(inline?' inline-prompt-picker':'')} data-prompt-kind={picker.trigger.kind} aria-label={picker.trigger.kind==='workspace'?'项目引用建议':'技能和 MCP 引用建议'}>
    <div className="prompt-picker-head">{picker.parent?<button type="button" id="prompt-picker-up" title="返回上级目录" aria-label="返回上级目录" onMouseDown={e=>e.preventDefault()} onClick={picker.upFolder}><ArrowLeft/></button>:picker.trigger.kind==='workspace'?<Folder/>:<Puzzle/>}
      <strong>{picker.parent?(picker.parent.detail||picker.parent.label):picker.trigger.kind==='workspace'?'项目文件':'技能与 MCP'}</strong>{picker.loading&&<LoaderCircle className="spin" aria-label="正在读取候选项"/>}</div>
    <div className="prompt-picker-list" ref={picker.list} id="prompt-picker-list" role="listbox" aria-label="选择引用">
      {picker.rows.map((row,i)=>{
        const Icon=icon[row.kind]
        return <div key={rowKey(row)} id={'prompt-option-'+i} className={'prompt-option'+(i===picker.activeIndex?' active':'')} role="option" aria-selected={i===picker.activeIndex} aria-label={kinds[row.kind]+' '+row.label+(row.detail?' '+row.detail:'')} data-prompt-option={row.kind} onMouseEnter={()=>picker.setActive(row)} onMouseDown={e=>e.preventDefault()} onClick={()=>picker.choose(row)}>
          <Icon aria-hidden="true"/><div className="prompt-option-info"><strong>{row.label}</strong>{row.detail&&<small>{row.detail}</small>}</div>
          {row.kind==='folder'?<button type="button" className="prompt-folder-enter" data-prompt-enter-folder title="浏览目录（→）" aria-label={'浏览目录 '+row.label} tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={e=>{e.stopPropagation();picker.enterFolder(row)}}><ChevronRight/></button>:<span className="prompt-kind-label">{row.kind==='skill'?'技能':row.kind==='mcp'?'MCP':row.kind==='command'?'命令':''}</span>}
        </div>
      })}
      {!picker.rows.length&&<p className="prompt-picker-empty" role="status">{picker.noWorkspace?'请先选择项目':picker.loading?'正在读取…':picker.error||'没有匹配项'}</p>}
      {!!picker.rows.length&&picker.error&&<p className="prompt-picker-empty" role="status">{picker.error}</p>}
      {picker.truncated&&<p className="prompt-picker-empty">继续输入以缩小范围</p>}
    </div>
  </div>
}
export function ReferenceDraftChips({draft,issue,blocked}){
  if(!draft.entries.length&&!draft.error)return null
  return <div className="reference-draft">
    {!!draft.entries.length&&<div className="reference-chips" aria-label="待发送引用">{draft.entries.map((r,i)=>{
      const Icon=icon[r.kind]
      return <div className="reference-chip" data-reference-kind={r.kind} key={r.token} title={r.detail||r.label}><Icon/><span>{r.label}</span><button type="button" data-remove-reference={i} aria-label={'移除引用 '+r.label} title="移除引用" disabled={blocked} onClick={()=>draft.remove(r.token)}><X/></button></div>
    })}{draft.entries.length>1&&<button type="button" id="clear-references" className="clear-reference-chips" aria-label="移除全部引用" title="移除全部引用" disabled={blocked} onClick={draft.clear}><X/></button>}</div>}
    {(draft.error||issue)&&<p className="reference-note" role="status"><AlertCircle/>{draft.error||issue}</p>}
  </div>
}
export function HistoryReferences({refs}){
  if(!Array.isArray(refs))return null
  const rows=refs.filter(r=>r&&['file','folder','skill','mcp'].includes(r.kind)&&typeof r.label==='string'&&r.label.trim()).slice(0,8)
  if(!rows.length)return null
  return <details className="history-references"><summary><Paperclip/>{rows.length} 项引用<ChevronRight/></summary><ul>{rows.map((r,i)=>{const Icon=icon[r.kind];return <li key={i}><Icon/><span>{r.label}{r.detail&&<small>{r.detail}</small>}</span></li>})}</ul></details>
}
