import {expect,test} from 'bun:test'
import {displayProjection,noteDelta,publicNotes,timeline,phaseLabel,duration,errorTitle} from './transcript.mjs'
const row=(i,name='read_file',over={})=>({i,t:{name,phase:'completed'},...over})
test('only anchored public summaries cross projection, not old mixed content or private team notes',()=>{
 const m={role:'assistant',tools:[1],thinking:'oldPRIVATE',text:'final'}
 expect(displayProjection(m)).toEqual({role:'assistant',tools:[1],text:'final',legacyNote:true})
 const prev=m.thinking;m.thinking+='summary';noteDelta(m,prev,m.thinking,true);m.thinking+='other'
 const p=displayProjection(m);expect(publicNotes(p)).toEqual([{at:1,start:0,text:'summary'}]);expect(JSON.stringify(p)).not.toMatch(/PRIVATE|other/)
 for(const s of [[{at:2,start:0,end:1}],[{at:0,start:2,end:1}],[{at:0,start:0,end:999}],[{at:0,start:0,end:2},{at:0,start:1,end:2}]])expect(displayProjection({...m,summarySpans:s}).thinking).toBeUndefined()
 noteDelta(m,'oldSECRET','[hidden]',true);expect(m.summarySpans).toBeUndefined()
})
test('bounded coalescing and real order; never bundle across a note, fault, receipt or inspected row',()=>{
 let m={role:'assistant',thinking:'',tools:[]}
 for(const [i,part] of [[0,'a'],[0,'b'],[2,'c'],[4,'d']]){m.tools=Array(i).fill(1);const old=m.thinking;m.thinking+=part;noteDelta(m,old,m.thinking,true)}
 const rows=[row(0),row(1),row(2),row(3,'read_file',{critical:'未执行'})]
 expect(timeline(rows,publicNotes(m)).map(s=>s.note?.text||s.rows.map(x=>x.i))).toEqual(['ab',[0,1],'c',[2],[3],'d'])
 expect(timeline([row(0),row(1,'read_file',{solo:true}),row(2,'read_file',{receipt:{}})],[])).toHaveLength(3)
 expect(timeline(rows,[],false)).toHaveLength(4)
 for(let i=5;i<105;i++){m.tools=Array(i).fill(1);const prev=m.thinking;m.thinking+='x';noteDelta(m,prev,m.thinking,true)}
 expect(m.summarySpans).toHaveLength(64);expect(displayProjection(m).thinking.length).toBeLessThan(m.thinking.length)
})
test('progress is observed, not inferred from cumulative usage or raw error strings',()=>{
 expect(phaseLabel({modelUsage:{requests:6}},true)).toBe('等待模型响应')
 expect(phaseLabel({transportPhase:'retry',retryAttempt:3},true)).toBe('超时重试 3/5')
 expect(phaseLabel({transportPhase:'summary'},true)).toBe('思考中')
 expect(phaseLabel({},true,{t:{phase:'awaiting_approval'}})).toBe('待审批')
 expect(phaseLabel({transportPhase:'summary'},false)).toBe('')
 expect(errorTitle({error:'ManboAPI HTTP 429；未自动重试。'})).toBe('请求受限 · HTTP 429')
 expect(errorTitle({error:'ManboAPI HTTP 401；未自动重试。'})).toBe('身份验证失败 · HTTP 401')
 expect(errorTitle({error:'ManboAPI HTTP 403；未自动重试。'})).toBe('访问受限 · HTTP 403')
 expect(errorTitle({error:'ManboAPI HTTP 504；未自动重试。'})).toBe('网关超时 · HTTP 504')
 expect(errorTitle({error:'对话模型网络请求失败；未自动重试。'})).toBe('模型连接失败')
 expect(duration(undefined)).toBe('');expect(duration(-1)).toBe('');expect(duration(1210)).toBe('1.2 秒')
})
