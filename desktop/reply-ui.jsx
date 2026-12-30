import React,{useEffect,useRef,useState} from 'react'
import {Reply,CornerUpLeft,RotateCcw,X,AlertCircle,ChevronRight,FileText,LoaderCircle,Pencil} from 'lucide-react'
import {messageTime} from './message-time.mjs'
import {referenceBinding} from './prompt-references.mjs'
import {compositionKey} from './composition-key.mjs'

const roleLabel=role=>role==='assistant'?'Manbo':'你'
const validTarget=(state,index)=>Number.isSafeInteger(index)&&index>=0?state.replyTargets?.[index]:null
export function useReplyDraft(state,session){
  const binding=referenceBinding(state,session)
  const live=useRef({binding,target:null,error:''})
  const [,paint]=useState(0)
  if(live.current.binding!==binding)live.current={binding,target:null,error:''}
  const selected=live.current.target
  if(selected&&validTarget(state,selected.index)?.token!==selected.token)live.current={binding,target:null,error:''}
  const change=next=>{if(live.current.binding===binding){live.current=next;paint(n=>n+1);return true}return false}
  return {binding,target:live.current.target,error:live.current.error,
    choose:index=>{
      const target=validTarget(state,index)
      if(!binding||!target||target.index!==index||typeof target.token!=='string')return false
      return change({binding,target,error:''})
    },
    clear:()=>change({binding,target:null,error:''}),
    consume:(scope,token)=>{if(live.current.binding===scope&&live.current.target?.token===token){live.current={binding:scope,target:null,error:''};paint(n=>n+1)}},
    fail:(scope,token,error)=>{if(live.current.binding===scope&&live.current.target?.token===token){live.current={...live.current,error:String(error||'回复发送失败').slice(0,180)};paint(n=>n+1)}}
  }
}
export function replySendIssue(target,command,team){
  if(!target)return ''
  if(command)return '搜索命令不能携带消息回复。'
  return team?'回复仅用于当前主对话，请关闭子代理。':''
}
function ReplyPreview({value}){
  return <><span className="reply-role">{roleLabel(value.role)}{value.truncated&&<small> · 已截断至 1200 字</small>}</span>
    <span className="reply-excerpt">{value.preview||'无文字内容（未引用附件）'}</span></>
}
export function ReplyDraft({draft,issue,jump}){
  if(!draft.target)return null
  return <div className="reply-draft" role="group" aria-label="回复消息草稿">
    <div className="reply-strip">
      <Reply aria-hidden="true"/><button type="button" className="reply-content" data-reply-jump={draft.target.index} title="定位原消息" onClick={()=>jump(draft.target.index)}><ReplyPreview value={draft.target}/></button>
      <button type="button" id="reply-cancel" aria-label="取消回复" title="取消回复" onClick={draft.clear}><X/></button>
    </div>
    {(draft.error||issue)&&<p className="reply-error" role="status"><AlertCircle/>{draft.error||issue}</p>}
  </div>
}
export function HistoryReply({value,jump,reselect,canReselect=false}){
  if(!value)return null
  return <div className="history-reply">
    <button type="button" className="reply-history-link" aria-label="定位回复的原消息" data-reply-history={value.available?value.index:'unavailable'} disabled={!value.available} onClick={()=>value.available&&jump(value.index)}><Reply aria-hidden="true"/><div>{value.available?<ReplyPreview value={value}/>:<span className="reply-excerpt">原消息已不可用</span>}</div></button>
    {value.available&&canReselect&&<button type="button" className="reply-reselect" title="重新引用这条消息，不会发送" aria-label="重新引用原消息" onClick={()=>reselect(value.index)}><CornerUpLeft/></button>}
  </div>
}
export function MessageActions({message,index,target,onReply,retraction,onRetract,locked,onEdit,editBlocked}){
  const time=messageTime(message)
  if(!target&&!retraction&&!time)return null
  const reason=retraction?.reason||'当前不可撤回'
  return <div className="message-actions">
    {time&&<time dateTime={time.iso}>{time.label}</time>}
    {target&&<button type="button" aria-label="回复此消息" title="回复此消息" data-message-reply={index} onClick={()=>onReply(index)}><Reply/></button>}
    {message?.role==='user'&&target&&onEdit&&<button type="button" aria-label="修改此消息" title={editBlocked?'请先结束任务或处理待发送修改':'修改此消息'} data-message-edit={index} disabled={editBlocked} onClick={()=>onEdit(index)}><Pencil/></button>}
    {retraction&&<button type="button" aria-label="撤回本轮消息" title={retraction.available&&!locked?'撤回本轮消息并检查文件变更':reason} data-retract-turn={retraction.turnId} disabled={!retraction.available||locked||retraction.busy} onClick={()=>onRetract(retraction.turnId)}><RotateCcw/></button>}
  </div>
}
export function MessageEditor({edit,onChange,onCancel,onSubmit,onAppend,disabled,stale}){
  const composing=useRef(false)
  return <div className="message-editor">
    <textarea rows={4} maxLength={24000} aria-label="修改问题" value={edit.text} onChange={e=>onChange(e.target.value)} disabled={edit.pending}
      onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}} onBlur={()=>{composing.current=false}}
      onKeyDown={e=>{if(e.key==='Escape'&&!edit.pending&&!e.repeat&&!compositionKey(e,composing.current)){e.preventDefault();onCancel()}}}/>
    {edit.mode==='append'&&<small>保留原消息、后续对话及原附件，仅将修改后的文字作为新消息发送。</small>}
    {stale&&<small role="status">会话状态已变化，请复制内容后重新选择原消息。</small>}
    {edit.error&&<small role="alert" className="reply-error">{edit.error}</small>}
    <div className="message-editor-actions"><button type="button" id="message-edit-cancel" onClick={onCancel} disabled={edit.pending}>取消</button>{edit.mode==='replace'&&edit.error&&<button type="button" id="message-edit-append" title="保留原消息和文件，仅发送编辑后的文字" onClick={onAppend} disabled={disabled||stale||edit.pending}>作为新消息发送</button>}<button type="button" id="message-edit-submit" onClick={onSubmit} disabled={disabled||stale||edit.pending||!edit.text.trim()||edit.text.trim()===edit.original.trim()}>{edit.pending?'正在提交…':edit.mode==='replace'?'保存并提交':'作为新消息发送'}</button></div>
  </div>
}
export function PendingMessageEdit({pending,run,blocked}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function invoke(type){if(busy||blocked)return;setBusy(true);setError('');try{await run(type,pending.id,setError)}finally{setBusy(false)}}
  return <div className="pending-message-edit" role="group" aria-label="待重新发送的修改">
    <strong>原轮已撤回，修改待重新发送</strong><textarea aria-label="待发修改内容" value={pending.text} readOnly rows={3}/>
    {error&&<small role="alert" className="reply-error">{error}</small>}
    <div className="message-editor-actions"><button type="button" id="edit-discard" onClick={()=>invoke('editDiscard')} disabled={busy||blocked}>取消重发</button><button type="button" id="edit-retry" onClick={()=>invoke('editRetry')} disabled={busy||blocked}>重新发送</button></div>
  </div>
}
export function RetractionDialog({sessionId,turnId,state,run,close,edit,finish,onEditError}){
  const preview=state.retractPreview?.turnId===turnId?state.retractPreview:null
  const row=state.messageRetraction?.turnId===turnId?state.messageRetraction:null
  const [pending,setPending]=useState(false)
  const [localError,setError]=useState('')
  const focus=useRef(null),dialog=useRef(null),live=useRef(true)
  useEffect(()=>{live.current=true;focus.current?.focus();return()=>{live.current=false}},[])
  const recovery=preview?.recovery||row?.recovery
  const canConfirm=!!preview?.token&&!!preview?.revision&&!pending&&recovery!=='unknown'
  const complete=()=>{finish?.();close()}
  async function invoke(type,value,finish=false){
    if(pending||state.active!==sessionId)return
    setPending(true);setError('')
    try{
      if(await run(type,value,e=>{if(live.current)setError(e);if(edit)onEditError?.(e)})&&finish){if(type==='editConfirm'&&edit)complete();else if(live.current)close()}
    }finally{if(live.current)setPending(false)}
  }
  function confirm(){if(canConfirm)invoke(edit?'editConfirm':'retractConfirm',{turnId,revision:preview.revision,token:preview.token,...(edit?{text:edit.text,sourceToken:edit.sourceToken}:{})},true)}
  function dismiss(){const revision=preview?.revision||row?.revision;if(recovery&&revision)invoke('retractDismiss',{turnId,revision},true)}
  function modalKey(e){
    if(e.key==='Escape'&&!pending){e.preventDefault();e.stopPropagation();close();return}
    if(e.key!=='Tab')return
    const items=[...(dialog.current?.querySelectorAll('button:not(:disabled),summary,[tabindex="0"]')||[])].filter(el=>el.getClientRects().length)
    if(!items.length){e.preventDefault();return}
    const first=items[0],last=items.at(-1),current=document.activeElement
    if(!items.includes(current)||e.shiftKey&&current===first||!e.shiftKey&&current===last){e.preventDefault();(e.shiftKey?last:first).focus()}
  }
  const files=Array.isArray(preview?.files)?preview.files:[]
  return <div className="shade" onKeyDown={modalKey}>
    <article ref={dialog} className="reply-retract-dialog" role="dialog" aria-modal="true" aria-labelledby="retract-title">
      <header><strong id="retract-title">{edit?'修改并重新提交':recovery?'核对撤回结果':'撤回本轮消息'}</strong><button type="button" ref={focus} className="icon-btn" aria-label="关闭撤回窗口" disabled={pending} onClick={close}><X/></button></header>
      <div className="retract-body">
        <p className="retract-warning"><AlertCircle/>已发送至模型的数据、网络请求及其他外部操作无法撤回。本轮文件变更只在核对通过后回滚。</p>
        {edit&&<p className="edit-confirm-text">撤回本轮及其已核实的文件变更后，重新发送修改后的问题。<span>{edit.text}</span></p>}
        {preview?<><div className="retract-file-heading"><strong>{files.length?files.length+' 项文件变更':'无需回滚文件'}</strong>{preview.alreadyUndone>0&&<small>已撤销 {preview.alreadyUndone} 项</small>}</div>
          {!!files.length&&<ul className="retract-files">{files.map((file,i)=><li key={file.path+':'+i}><details><summary><FileText/><span>{file.path}</span><small>{({restore:'恢复',remove:'移除',recreate:'重建'})[file.operation]||'核对'}</small><ChevronRight/></summary>{file.stats&&<p className="retract-stats">+{file.stats.added??0} / −{file.stats.removed??0}</p>}<pre>{file.diff||'无可显示的文本差异'}</pre></details></li>)}</ul>}
          {typeof preview.warning==='string'&&preview.warning&&<p className="retract-note">{preview.warning}</p>}</>:<p className="retract-note">{row?.reason||'正在核对本轮操作与文件。'}</p>}
        {recovery==='unknown'&&<p className="retract-note">部分文件结果无法确认。请先手动核对磁盘，再选择保留会话与当前文件；这不会声称操作已回滚。</p>}
        {localError&&<p className="reply-error" role="alert"><AlertCircle/>{localError}</p>}
      </div>
      <footer><button type="button" disabled={pending} onClick={close}>取消</button>
        {recovery&&<button id="retract-dismiss" type="button" disabled={pending||!(preview?.revision||row?.revision)} onClick={dismiss}>保留会话与现有文件</button>}
        {!preview&&!recovery?<button id="retract-refresh" type="button" disabled={pending||!row?.available} onClick={()=>invoke('retractPreview',{turnId})}>重新核对</button>:<button id="retract-confirm" type="button" className="danger" disabled={!canConfirm} onClick={confirm}>{pending?<LoaderCircle className="spin"/>:edit?'确认并重新发送':recovery==='finalize'?'完成撤回记录':'确认撤回'}</button>}
      </footer>
    </article>
  </div>
}
