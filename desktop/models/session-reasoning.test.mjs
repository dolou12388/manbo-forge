import {test,expect} from 'bun:test'
import {createHash} from 'node:crypto'
import {denyReasoningCatalogue,refreshReasoningCatalogue,freshReasoningCatalogue,reasoningRoute} from './reasoning-policy.mjs'
import {REASONING_EFFORTS} from '../../src/reasoning-effort.mjs'
import {admitSessionReasoning,updateSessionReasoning,sessionReasoningView} from './session-reasoning.mjs'
import {refreshProtocolFacts} from './chat-protocol.mjs'
import {CAPACITY_TTL,planContextWindowRotation} from './context-policy.mjs'

const t=1000000, key='synthetic-key', owner=k=>'key-'+createHash('sha256').update(k).digest('hex')
const m='exact-1', rows=[{id:m,reasoning_efforts:{chat:['high','low'],responses:['medium']}},{id:'other'}]
const dbNew=()=>({profile:owner(key),key,models:[m,'other']})
function setup(db=dbNew()){
 refreshReasoningCatalogue(db,rows,db.models,1,t)
 const s={id:'a',model:m},route=()=>reasoningRoute(db,s.model,t),view=()=>sessionReasoningView(s,route())
 const cmd=(value)=>({sessionId:s.id,model:s.model,protocol:view().protocol,binding:view().binding,value})
 const choose=v=>updateSessionReasoning(s,route(),cmd(v))
 return {db,s,route,view,choose,cmd}
}
test('exact authorized catalogue by actual protocol only; absent, stale, duplicate and malformed levels fail closed',()=>{
 const {db,s,view,choose}=setup();expect(view().levels).toEqual(['low','high']);expect(view().selection).toBe('default')
 expect(()=>choose('xhigh')).toThrow();expect(()=>choose('ultra')).toThrow()
 for(const [version,data] of [[2,rows],[1,[...rows,{id:m}]],[1,[{id:m,reasoning_efforts:{chat:'high'}}]],[1,[{id:m,reasoning_efforts:{chat:['high','ultra']}}]],[1,[{id:m,reasoning_efforts:{chat:['high','high']}}]],[1,[{id:m,reasoning_efforts:{chat:[]}}]]]){
   refreshReasoningCatalogue(db,data,db.models,version,t);expect(view().levels).toEqual([])
 }
 refreshReasoningCatalogue(db,rows,db.models,1,t);expect(freshReasoningCatalogue(db,t)).toBe(true)
 expect(reasoningRoute(db,s.model,t+CAPACITY_TTL).levels).toEqual([]);expect(reasoningRoute(db,s.model,t-1).levels).toEqual([])
 db.modelReasoningFacts.schema=0;expect(view().levels).toEqual([])
})
test('choices belong to one session + exact model, survive JSON persistence, and roll back failed writes',()=>{
 const {s,route,view,choose,cmd,db}=setup()
 expect(admitSessionReasoning(s,route())).toBeUndefined()
 const old=cmd('high'),undo=choose('high')
 expect(view().selection).toBe('high');expect(admitSessionReasoning(s,route())).toBe('high')
 const snapshot=admitSessionReasoning(s,route());expect(snapshot).toBe('high')
 const clone=JSON.parse(JSON.stringify(s));expect(admitSessionReasoning(clone,route())).toBe('high')
 expect(JSON.stringify(clone)).not.toContain(key);expect(view().binding).not.toBe(route().key)
 const b={id:'b',model:m};expect(admitSessionReasoning(b,route())).toBeUndefined()
 expect(()=>updateSessionReasoning(b,route(),old)).toThrow()
 choose('low');expect(snapshot).toBe('high');expect(view().selection).toBe('low')
 s.model='other';expect(view().selection).toBe('default');expect(()=>updateSessionReasoning(s,route(),old)).toThrow()
 s.model=m;expect(view().selection).toBe('low');undo();expect(view().selection).toBe('default')
 choose('high');const restore=choose('default');expect(s.reasoningChoices).toBeUndefined();restore();expect(view().selection).toBe('high')
 const stale=reasoningRoute(db,m,t+CAPACITY_TTL)
 expect(sessionReasoningView(s,stale).unavailable).toBe(true);expect(()=>admitSessionReasoning(s,stale)).toThrow()
 expect(()=>updateSessionReasoning(s,stale,cmd('default'))).toThrow()
 updateSessionReasoning(s,stale,{...cmd('default'),binding:sessionReasoningView(s,stale).binding});expect(admitSessionReasoning(s,stale)).toBeUndefined()
})
test('switching protocol or credentials cannot transfer a selected effort or reuse a prior picker',()=>{
 const {s,db,view,choose,cmd,route}=setup()
 const old=cmd('high');choose('high')
 refreshProtocolFacts(db,db.models,[{model_name:m,responsesSupported:true}]);db.protocolPreferences={[db.profile]:'responses'}
 expect(view().selection).toBe('default');expect(view().levels).toEqual(['medium']);expect(()=>updateSessionReasoning(s,route(),old)).toThrow()
 choose('medium');delete db.protocolPreferences;expect(view().selection).toBe('high')
 db.key='new-key';db.profile=owner(db.key)
 expect(view().selection).toBe('default');expect(view().levels).toEqual(REASONING_EFFORTS);expect(()=>updateSessionReasoning(s,route(),old)).toThrow()
})
test('standard Chat effort is an optional request, not catalogue evidence; revoked access, restricted declarations and Responses never silently broaden',()=>{
 const {db,s,view,route,choose}=setup()
 refreshReasoningCatalogue(db,[{id:m}],db.models,undefined,t);expect(view().source).toBe('standard');expect(view().levels).toEqual(REASONING_EFFORTS)
 expect(admitSessionReasoning(s,route())).toBeUndefined()
 for(const l of REASONING_EFFORTS){choose(l);expect(admitSessionReasoning(s,route())).toBe(l)}
 refreshReasoningCatalogue(db,rows,db.models,1,t);expect(view().unavailable).toBe(true);expect(()=>admitSessionReasoning(s,route())).toThrow()
 choose('high');refreshReasoningCatalogue(db,[{id:m}],db.models,1,t)
 expect(view().reconfirm).toBe(true);expect(()=>admitSessionReasoning(s,route())).toThrow()
 choose('high');expect(view().unavailable).toBe(false);expect(admitSessionReasoning(s,route())).toBe('high')
 denyReasoningCatalogue(db);expect(view().levels).toEqual([]);expect(()=>admitSessionReasoning(s,route())).toThrow()
 refreshReasoningCatalogue(db,[{id:m}],db.models,undefined,t);refreshProtocolFacts(db,db.models,[{model_name:m,responsesSupported:true}])
 db.protocolPreferences={[db.profile]:'responses'};expect(view().levels).toEqual([]);expect(view().selection).toBe('default')
})
test('device refresh remembers preference only for a verified same-grant rotation but facts must be refreshed',()=>{
 const db={key:'mba_synthetic1',profile:'user-thing',account:{id:'thing',group:'f'},models:[m]}
 const {choose,view}=setup(db);choose('high')
 const prior={key:db.key,account:db.account,profile:db.profile},next={key:'mba_synthetic2',account:{id:'thing',group:'f'}}
 const commit=planContextWindowRotation(db,prior,next);Object.assign(db,next);expect(commit()).toBe(true)
 expect(view().selection).toBe('high');expect(view().unavailable).toBe(true);refreshReasoningCatalogue(db,rows,db.models,1,t)
 expect(view().unavailable).toBe(false);db.key='mba_new-grant';expect(view().selection).toBe('default')
})
