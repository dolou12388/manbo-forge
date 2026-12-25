import {test,expect} from 'bun:test'
import {collaborate} from './peer-team.mjs'
import {admitAuto} from './agent-roster.mjs'
import {markInterrupted} from './runtime-state.mjs'
const rows=()=>['A','B'].map(agentId=>({agentId,name:agentId,capability:agentId,task:'inspect',model:'model',status:'等待中',reads:[]}))
for(const condition of ['sender stopped','sender failed','recipient stopped','no question']){
  test('no paid follow-up round after '+condition,async()=>{
    const team=rows(),answer={},ctrl=new Map(team.map(r=>[r,new AbortController()]))
    const phases=[]
    await collaborate(team,answer,{signal:new AbortController().signal,memberSignal:r=>ctrl.get(r).signal,save:async()=>true,alive:()=>true,update(){},redact:s=>s,
      run:async(row,ch)=>{
        phases.push(ch.phase);row.status='已完成';row.result='initial'
        if(row===team[0]&&condition!=='no question'){
          await ch.send({toAgentId:'B',text:'confirm a field'})
          if(condition==='sender failed')row.status='失败'
          else ctrl.get(condition==='sender stopped'?row:team[1]).abort()
        }
      }})
    expect(phases).toEqual(['initial','initial'])
    if(condition==='no question'){expect(answer.peerStatus).toBe('no-messages');expect(answer.peerMessages).toHaveLength(0)}
    else {expect(answer.peerStatus).toBe('partial');expect(answer.peerMessages[0].status).toBe('undelivered')}
  })
}
test('peer mode is off unless explicitly and validly chosen for this turn; never enabled by single-model mode',()=>{
  const profiles=rows().map(r=>({...r,id:r.agentId,enabled:true}))
  const normal={text:'x',mode:'roster',limit:2},models=['model']
  expect(admitAuto(normal,models,profiles).peerCollaboration).toBeUndefined()
  expect(admitAuto({...normal,peerCollaboration:true},models,profiles).peerCollaboration).toBe(true)
  for(const value of [{...normal,peerCollaboration:'yes'},{...normal,peerCollaboration:true,limit:1},{text:'x',model:'model',limit:2,peerCollaboration:true}])expect(()=>admitAuto(value,models,profiles)).toThrow()
  expect(()=>admitAuto({...normal,peerCollaboration:true},models,profiles.slice(0,1))).toThrow()
})
test('encrypted store interruption reconciliation marks only pending peer entries, never synthesizes replies or replays',()=>{
  const session={recovery:[]},turn={turnId:'id',runState:'running',peerStatus:'reply',peerMessages:[{kind:'question',status:'delivered'},{kind:'reply',status:'queued'}],team:[{status:'分析中',rounds:[{phase:'initial',status:'已完成'},{phase:'reply',status:'分析中'}]}]}
  markInterrupted(session,turn,'stopped')
  expect(turn.peerStatus).toBe('stopped');expect(turn.peerMessages.map(m=>m.status)).toEqual(['delivered','undelivered'])
  expect(turn.team[0].rounds.map(r=>r.status)).toEqual(['已完成','已停止'])
  expect(session.recovery).toEqual(['id'])
})
