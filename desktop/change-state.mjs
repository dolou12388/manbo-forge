import {guardReceiptCapacity,discardBackups} from './file-changes.mjs'
const terminalStates=['applied','rejected','conflict','rolled_back','partial','unknown','interrupted','undone','undo_unknown']
export function changeScope(db,s){return {profile:db.profile,session:s.id,root:s.root||''}}
export function matchingChange(db,s,r){
  const a=r?.scope,b=changeScope(db,s)
  return !!a&&a.profile===b.profile&&a.session===b.session&&a.root===b.root&&r.root===b.root
}
function undoEvent(session,receipt){
  if(receipt.kind!=='undo'||!['applied','unknown','partial'].includes(receipt.state))return
  session.localEvents??=[]
  const id='local-undo-'+receipt.id
  if(!session.localEvents.some(e=>e.id===id)){
    const paths=receipt.files.map(f=>f.path).join('、').slice(0,3000)
    session.localEvents.push({id,text:receipt.state==='applied'?
      '用户已在本机通过逐项审批显式撤销先前的文件变更：'+paths+'。请先重新读取相关文件；不要自动重新执行原修改。':
      '本机撤销过程中断或存在未知结果：'+paths+'。请先核对工作区，不要自动重试任何写入。'})
  }
}
function settleUndo(session,receipt){
  if(receipt.kind!=='undo')return
  const original=(session.changes||[]).find(c=>c.id===receipt.sourceId)
  if(!original)return
  if(receipt.state==='applied'){
    original.state='undone';original.undoneBy=receipt.id;delete original.undoPending
    undoEvent(session,receipt)
  }else if(['unknown','partial'].includes(receipt.state)){
    original.state='undo_unknown';delete original.undoPending;undoEvent(session,receipt)
  }else if(['rejected','conflict','rolled_back','interrupted'].includes(receipt.state)){
    if(original.undoPending===receipt.id)delete original.undoPending
    discardBackups(receipt)
  }else original.undoPending=receipt.id
}
export function storeChange(db,s,receipt){
  s.changes??=[];s.localEvents??=[]
  const existing=s.changes.find(c=>c.id===receipt.id)
  if(existing&&!matchingChange(db,s,existing))throw Error('变更记录归属不符')
  if(receipt.scope&&!matchingChange(db,s,receipt))throw Error('变更记录归属不符')
  if(receipt.root!==s.root)throw Error('变更工作区已改变')
  if(receipt.kind==='undo'){
    const source=s.changes.find(c=>c.id===receipt.sourceId)
    if(!matchingChange(db,s,source)||(!existing&&(source.state!=='applied'||source.undoPending)))throw Error('撤销记录已过期或不属于该会话')
  }
  receipt.scope=changeScope(db,s)
  guardReceiptCapacity(s.changes,receipt)
  if(!existing)s.changes.push(receipt)
  else if(existing!==receipt)s.changes[s.changes.indexOf(existing)]=receipt
  settleUndo(s,receipt)
}
export function normalizeChanges(session){
  let changed=false
  session.changes=Array.isArray(session.changes)?session.changes:[]
  session.localEvents=Array.isArray(session.localEvents)?session.localEvents:[]
  for(const r of session.changes){
    if(!Array.isArray(r.files))continue
    if(['prepared','approving'].includes(r.state)){
      r.state='interrupted';for(const f of r.files)f.state='not_applied';discardBackups(r);changed=true
    }else if(['applying','rolling_back'].includes(r.state)){
      r.state='unknown';for(const f of r.files){if(['writing','rolling_back'].includes(f.state))f.state='unknown';else if(['planned','approved'].includes(f.state))f.state='not_applied'}
      changed=true
    }
    if(r.kind==='undo'&&!terminalStates.includes(r.state)){r.state='unknown';changed=true}
    // Never synthesize a model request on restart. Only pending crash
    // reconciliation is added; already consumed historical events stay consumed.
    if(r.kind==='undo'){
      const source=session.changes.find(c=>c.id===r.sourceId)
      if(source?.undoPending===r.id||(!source?.undoneBy&&r.state==='applied')||(source?.state==='applied'&&['partial','unknown'].includes(r.state))){
        settleUndo(session,r);changed=true
      }
    }
  }
  return changed
}
export function changeViews(session){
  return (session.changes||[]).map(r=>({
    id:r.id,kind:r.kind,state:r.state,sourceId:r.sourceId,createdAt:r.createdAt,
    files:(r.files||[]).map(f=>({path:f.path,state:f.state,...(f.stats?{stats:f.stats}:{})})),
    undoable:r.kind!=='undo'&&r.state==='applied'&&!r.undoPending
  }))
}
export function summarizeChange(session,id){
  const r=(session.changes||[]).find(c=>c.id===id)
  return r?{state:r.state,paths:r.files.map(f=>({path:f.path,state:f.state,...(f.stats?{stats:f.stats}:{})}))}:null
}
