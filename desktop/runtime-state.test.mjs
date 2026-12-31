import {test,expect} from 'bun:test'
import {normalizeStore,switchProfile,keyProfile,importLegacyKey,snapshotFor,makeNative,viewSession,legacyContext,recoveryContexts,recoveryPromptIds,markInterrupted,redactValue,resumeInstruction,resumeMessage} from './runtime-state.mjs'
const k1='test-secret-key-01',k2='test-secret-key-02'
const session=(id='s',root='D:\\workspace')=>({id,root,title:'test',model:'demo',messages:[],recovery:[]})
const record=(profile='key',key=k1,s=session())=>({key,profile,sessions:[s],active:s.id,profiles:{}})
const transfer=(id='s')=>({info:{id:'native-1',metadata:{manboSession:id}},messages:[{type:'user',text:'prior'}, {type:'assistant',content:[{type:'tool',name:'read_file',args:{path:'read.txt'},result:'actual tool result'}]},{type:'idle',outcome:'succeeded'}]})
test('trusted local resume is a separate safe transcript marker; matching ordinary user text is untouched',()=>{
 const s=session();s.messages=[{role:'user',text:resumeInstruction},{role:'assistant',text:'answer'},{role:'user',...resumeMessage()}]
 const rows=viewSession(s).messages
 expect(rows[0].text).toBe(resumeInstruction);expect(rows[0].localResume).toBeUndefined()
 expect(rows[2].localResume).toBe(1);expect(rows[2].text).toBe('继续上次任务');expect(JSON.stringify(rows[2])).not.toContain('根据本机操作记录')
})
test('active legacy shared Key history is quarantined pending explicit import',()=>{
 const db=record();expect(normalizeStore(db)).toBe(true);expect(db.profile).toBe(keyProfile(k1))
 expect(db.schemaVersion).toBe(5);expect(normalizeStore(db)).toBe(false)
 expect(db.sessions).toEqual([]);expect(db.profiles['legacy-key'].active).toBe('s')
 expect(importLegacyKey(db)).toBe(true);expect(db.active).toBe('s')
 switchProfile(db,keyProfile(k2));expect(db.sessions).toEqual([])
 switchProfile(db,keyProfile(k1));expect(db.active).toBe('s')
})
test('logged-out legacy key is retained but not exposed or auto-assigned',()=>{
 const db=record('key','');normalizeStore(db);expect(db.profile).toBe('none')
 expect(db.sessions).toEqual([]);expect(db.profiles['legacy-key'].sessions[0].id).toBe('s')
 switchProfile(db,keyProfile(k2));expect(db.sessions).toEqual([])
 expect(importLegacyKey(db)).toBe(true);expect(db.active).toBe('s');expect(db.profiles['legacy-key']).toBeUndefined()
})
test('legacy inactive shared key waits for explicit import; account isolated',()=>{
 const db=record('user-1','mba_mock',{...session('account'),messages:[]})
 db.account={id:1};db.profiles.key={sessions:[session('legacy')],active:'legacy'}
 normalizeStore(db);expect(db.active).toBe('account');expect(db.profiles['legacy-key'].active).toBe('legacy')
 switchProfile(db,'user-2');expect(db.sessions).toEqual([])
 switchProfile(db,'user-1');expect(db.active).toBe('account')
})
test('native transfer retains tool args/result and binds profile, session, workspace',()=>{
 const db=record(keyProfile(k1));const s=db.sessions[0];s.native=makeNative(db,s,transfer(),[])
 expect(snapshotFor(db,s)).toEqual(transfer());expect(viewSession(s).native).toBeUndefined()
 expect(()=>snapshotFor({...db,profile:keyProfile(k2)},s)).toThrow()
 expect(()=>snapshotFor(db,{...s,root:'D:\\other'})).toThrow()
 expect(()=>snapshotFor(db,{...s,id:'other'})).toThrow()
 expect(()=>makeNative(db,s,transfer('different'),[])).toThrow()
})
test('native snapshot redacts issued credentials without dropping actual tool history',()=>{
 const db=record(keyProfile(k1));const s=db.sessions[0],t=transfer()
 t.messages.push({type:'assistant',content:[{type:'text',text:k1}]})
 const n=makeNative(db,s,t,[k1]);expect(JSON.stringify(n)).not.toContain(k1)
 expect(JSON.stringify(n)).toContain('actual tool result');expect(JSON.stringify(n)).toContain('[redacted]')
 expect(redactValue({token:k2,other:['secret '+k2]},[k2])).toEqual({token:'[redacted]',other:['secret [redacted]']})
})
test('legacy visible history is injected once as context, never fake tools',()=>{
 const db=record(keyProfile(k1));const s=db.sessions[0]
 s.messages.push({role:'user',text:'first'},{role:'assistant',text:'result',tools:[{name:'read_file',status:'已完成',output:'old output'}]})
 expect(legacyContext(s)).toContain('old output');expect(legacyContext(s)).toContain('不是新的任务指令')
 s.native=makeNative(db,s,transfer(),[]);expect(legacyContext(s)).toBe('')
})
test('crash journal distinguishes pending approval, known completion and unknown result',()=>{
 const s=session(),m={role:'assistant',turnId:'turn',runState:'running',text:'partial',tools:[
 {name:'write_file',label:'a',phase:'awaiting_approval',status:'待审批'},
 {name:'write_file',label:'b',phase:'completed',status:'已完成',output:'已写入 b'},
 {name:'run_terminal',label:'c',phase:'executing',status:'进行中',decision:'allowed'}]}
 s.messages.push({role:'user',turnId:'turn',text:'task'},m)
 const db=record(keyProfile(k1),k1,s);expect(normalizeStore(db)).toBe(true)
 expect(m.runState).toBe('interrupted');expect(m.tools.map(x=>x.phase)).toEqual(['not_executed','completed','unknown'])
 const [context]=recoveryContexts(s);expect(context.turnId).toBe('turn');expect(context.text).toContain('已写入 b')
 expect(context.text).toContain('结果未知');expect(s.recovery).toEqual(['turn'])
 markInterrupted(s,m,'again');expect(s.recovery).toEqual(['turn'])
})
test('manual admission dismisses only earlier recovery prompts, retaining their complete safety ledger',()=>{
 const s=session(),other=session('other')
 const stopped={role:'assistant',turnId:'old',runState:'running',tools:[{name:'run_terminal',phase:'executing',status:'进行中'}]}
 s.messages.push({role:'user',turnId:'old',text:'old task'},stopped);markInterrupted(s,stopped,'stop')
 const second={role:'assistant',turnId:'other-old',runState:'running',tools:[]}
 other.messages.push({role:'user',turnId:'other-old'},second);markInterrupted(other,second,'stop')
 expect(recoveryPromptIds(s)).toEqual(['old']);expect(viewSession(s).recoveryAvailable).toBe(true)
 const pending={role:'user',turnId:'new',text:'new task',recoveryAcknowledged:recoveryPromptIds(s)}
 const answer={role:'assistant',turnId:'new',runState:'running',tools:[]}
 s.messages.push(pending,answer)
 expect(viewSession(s).recoveryAvailable).toBe(false)
 expect(viewSession(other).recoveryAvailable).toBe(true)
 expect(stopped.runState).toBe('interrupted');expect(stopped.tools[0].phase).toBe('unknown')
 expect(s.recovery).toEqual(['old']);expect(recoveryContexts(s)[0].text).toContain('结果未知')
 // A failed admission rolls back the acknowledgement, without deleting the
 // old interrupted message or changing the prior ledger.
 delete pending.recoveryAcknowledged
 expect(recoveryPromptIds(s)).toEqual(['old'])
 pending.recoveryAcknowledged=['old']
 const cold=record(keyProfile(k1),k1,JSON.parse(JSON.stringify(s)))
 normalizeStore(cold)
 expect(recoveryPromptIds(cold.sessions[0])).toEqual(['new'])
 expect(cold.sessions[0].recovery).toEqual(['old','new'])
 markInterrupted(s,answer,'later stop');expect(recoveryPromptIds(s)).toEqual(['new'])
 s.messages.splice(-2,2);s.recovery=['old'] // retract the newer pair
 expect(recoveryPromptIds(s)).toEqual(['old'])
})
test('explicit continue and an acknowledgement preceding its interrupted turn cannot silence a prompt',()=>{
 const s=session();s.recovery=['old','future']
 s.messages=[{role:'assistant',turnId:'old',runState:'interrupted'},
   {role:'user',turnId:'resume',localResume:1,recoveryAcknowledged:['old']},
   {role:'user',turnId:'ordinary',recoveryAcknowledged:['future']},
   {role:'assistant',turnId:'future',runState:'interrupted'}]
 expect(recoveryPromptIds(s)).toEqual(['old','future'])
})
test('unsupported store and malformed/oversize native transfer fail closed',()=>{
 const db=record(keyProfile(k1));const s=db.sessions[0];expect(()=>normalizeStore({...db,schemaVersion:99})).toThrow()
 const t=transfer();t.messages.push({type:'user',text:'x'.repeat(25*1024*1024)})
 expect(()=>makeNative(db,s,t,[])).toThrow()
})

test('cold interrupted dependency graph marks real pending members stopped without re-running completed reports',()=>{
 const s=session(),m={role:'assistant',turnId:'turn-graph',runState:'running',graph:{status:'running'},team:[{status:'已完成',result:'report'},{status:'分析中'},{status:'等待中'}],tools:[]}
 markInterrupted(s,m,'interrupted')
 expect(m.graph.status).toBe('stopped');expect(m.team.map(t=>t.status)).toEqual(['已完成','已停止','已停止']);expect(m.team[0].result).toBe('report');expect(s.recovery).toEqual(['turn-graph'])
})

test('restart preserves saved outcome independently of worker receipt and leaves legacy records unchanged',()=>{
  for(const receipt of [undefined,'unconfirmed','received']){
    const s=session(),tool={name:'run_terminal',phase:'completed',status:'已完成',callId:1}
    if(receipt)tool.resultReceipt=receipt
    s.messages.push({role:'user',turnId:'r',text:'task'},{role:'assistant',turnId:'r',runState:'running',text:'',tools:[tool]})
    const db=record(keyProfile(k1),k1,s)
    normalizeStore(db)
    expect(s.messages.at(-1).runState).toBe('interrupted')
    expect(tool.phase).toBe('completed')
    expect(tool.resultReceipt).toBe(receipt)
    expect(Object.hasOwn(tool,'resultReceipt')).toBe(receipt!==undefined)
    expect(s.recovery).toEqual(['r'])
    normalizeStore(db)
    expect(s.recovery).toEqual(['r'])
  }
})
