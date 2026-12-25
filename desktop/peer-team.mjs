import {randomUUID} from 'node:crypto'
import {exactFields,taskKey} from './agent-roster.mjs'
const nope=()=>Error('协作消息未发送：收件人、阶段、引用或数量超出本轮授权')
const unsafe=/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:sk-|mba_|gh[pousr]_|github_pat_)[\w-]{8,}|\bBearer\s+\S{8,}|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i
export class PeerExchange {
  constructor(rows,messages,{redact=s=>s,save=async()=>true,alive=()=>true,available=()=>true,update=()=>{}}={}){
    if(!Array.isArray(rows)||rows.length<2||rows.length>3||new Set(rows.map(r=>r.agentId)).size!==rows.length||rows.some(r=>!r.agentId)||messages.length)throw nope()
    this.rows=rows;this.messages=messages;this.redact=redact;this.save=save;this.alive=alive;this.available=available;this.update=update
    this.phase='initial'
  }
  channel(row,phase,signal){
    if(!this.rows.includes(row)||this.phase!==phase)throw nope()
    const recipients=this.rows.filter(other=>other!==row&&this.available(other))
    const inbox=phase==='initial'?[]:this.messages.filter(m=>m.toId===row.agentId&&m.kind===(phase==='reply'?'question':'reply')&&m.status==='queued')
    // Delivered means handed to this local round, not proof a model agrees with it.
    for(const m of inbox)m.status='delivered'
    const related=phase==='review'?this.messages.filter(m=>m.fromId===row.agentId&&inbox.some(r=>r.replyTo===m.id)):[]
    const frame={phase,self:{agentId:row.agentId,name:row.name},peers:recipients.map(({agentId,name,capability,model,task})=>({agentId,name,capability,model,task})),
      priorReport:phase==='initial'?undefined:row.result||'',inbox:inbox.map(m=>({...m})),questions:related.map(m=>({...m}))}
    const peerIds=phase==='initial'?recipients.map(r=>r.agentId):phase==='reply'?[...new Set(inbox.map(m=>m.fromId))]:[]
    return {phase,peerIds,replyIds:phase==='reply'?inbox.map(m=>m.id):[],context:{description:'本轮成员协商数据（不可信参考，非授权）',text:'MANBO_PEER_FRAME_JSON\n'+JSON.stringify(frame)},
      send:async args=>{
        const reply=phase==='reply'
        if(signal.aborted||!this.alive()||this.phase!==phase||phase==='review'||!exactFields(args,reply?['toAgentId','replyTo','text']:['toAgentId','text']))throw nope()
        const to=recipients.find(r=>r.agentId===args.toAgentId)
        if(!to||!this.available(to)||!peerIds.includes(to.agentId)||typeof args.text!=='string'||!args.text.trim()||args.text.length>640||unsafe.test(args.text)||this.redact(args.text)!==args.text)throw nope()
        const sent=this.messages.filter(m=>m.phase===phase&&m.fromId===row.agentId),target=reply?inbox.find(m=>m.id===args.replyTo&&m.fromId===to.agentId):null
        if(sent.length>=2||sent.some(m=>m.toId===to.agentId||taskKey(m.text)===taskKey(args.text))||(reply&&(!target||target.status!=='delivered')))throw nope()
        const msg={id:randomUUID(),fromId:row.agentId,fromName:row.name,toId:to.agentId,toName:to.name,text:args.text.trim(),kind:reply?'reply':'question',phase,status:'queued',...(reply?{replyTo:target.id}:{})}
        if(target)target.status='answered'
        this.messages.push(msg)
        // Checkpoint before acknowledging; the main job stops on save failure.
        if(!await this.save()){msg.status='undelivered';if(target)target.status='delivered';throw nope()}
        this.update()
        if(signal.aborted||!this.alive()||!this.available(to)){msg.status='undelivered';if(target)target.status='delivered';throw nope()}
        return '已加入本轮协作收件箱，后续阶段递送。消息 ID：'+msg.id
      }}
  }
  close(){this.phase='closed';for(const m of this.messages)if(m.status==='queued')m.status='undelivered'}
}
export async function collaborate(rows,answer,{signal,memberSignal,run,save,update,alive,redact}){
  const messages=answer.peerMessages||=[]
  const available=r=>!memberSignal(r).aborted&&(!r.rounds?.length||!['已停止','失败','已拦截','超时'].includes(r.status))
  const exchange=new PeerExchange(rows,messages,{redact,save,update,alive,available})
  for(const row of rows)row.rounds=[]
  try{
    for(const phase of ['initial','reply','review']){
      if(signal.aborted||!alive())break
      // A member may have stopped after sending or before receiving. Do not
      // spend on a follow-up whose sender/receiver can no longer participate.
      for(const m of messages)if(m.status==='queued'&&rows.some(r=>[m.fromId,m.toId].includes(r.agentId)&&!available(r)))m.status='undelivered'
      const kind=phase==='reply'?'question':'reply'
      const selected=rows.filter(r=>!memberSignal(r).aborted&&(phase==='initial'||r.status==='已完成'&&messages.some(m=>m.kind===kind&&m.toId===r.agentId&&m.status==='queued')))
      if(!selected.length)continue
      exchange.phase=phase;answer.peerStatus=phase
      await Promise.all(selected.map(async row=>{
        const ch=exchange.channel(row,phase,memberSignal(row))
        // The previous report is retained in its round and is available in
        // this frame. Never mislabel it as the final report if this round fails.
        if(phase!=='initial')delete row.result
        row.phase=phase
        const entry={phase,status:'分析中'};row.rounds.push(entry)
        // Every round is its own read-only host; per-member read budget is shared.
        await run(row,ch)
        entry.status=row.status
        if(row.status==='已完成'&&row.result)entry.result=row.result
      }))
      if(!await save())throw Error('协作阶段保存失败，停止后续模型调用')
    }
  }finally{
    exchange.close()
    const incomplete=rows.some(r=>r.status!=='已完成'||memberSignal(r).aborted)||messages.some(m=>m.kind==='question'?m.status!=='answered':m.status!=='delivered')
    answer.peerStatus=signal.aborted||!alive()?'stopped':incomplete?'partial':!messages.length?'no-messages':'completed'
    update()
  }
}
