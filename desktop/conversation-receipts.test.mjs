import {describe,test,expect} from 'bun:test'
import {answerStream,splitVisibleAnswer,projectedMessage} from './answer-presentation.mjs'
import {requestMeter,safeMeter,sessionMetrics} from './turn-metrics.mjs'
import {observePublicChat} from './public-chat-stream.mjs'
import {safeContextUsage as native} from './context-native'
import {safeContextUsage as sanitize} from './context-state.mjs'
import {MessageReplies} from './message-reply.mjs'
const usage=(input,output,cache)=>({prompt_tokens:input,completion_tokens:output,total_tokens:input+output,...(cache!==undefined?{prompt_tokens_details:{cached_tokens:cache}}:{})})
describe('assistant public text and numeric session telemetry',()=>{
  test('same display for every possible split of visible markers, inline/fenced code preserved and unclosed notes withheld',()=>{
    for(const [raw,text,thinking] of [
      ['<think>公开占位</think>最终文本','最终文本','公开占位'],
      ['\\<think>公开占位\\</think>已完成','已完成','公开占位'],
      ['答案 <think>待处理','答案 ','待处理'],
      ['Use \\\` as a delimiter.\n<think>note</think>answer','Use \\\` as a delimiter.\nanswer','note'],
      ['An unmatched `angle\n\n<think>note</think>answer','An unmatched `angle\n\nanswer','note'],
      ['An unmatched `angle <think>note</think>answer','An unmatched `angle answer','note'],
      ['Example:\n\n    <think>literal example</think>\n\nAnswer','Example:\n\n    <think>literal example</think>\n\nAnswer',''],
      ['<THINK>x</THINK>展示 `<think>普通代码</think>`','展示 `<think>普通代码</think>`','x'],
      ['<think>x</think>\n~~~xml\n<think>normal code</think>\n~~~\nOK','\n~~~xml\n<think>normal code</think>\n~~~\nOK','x'],
      ['<think>outer<think>inner</think>end</think>done','done','outerinnerend']
    ]){
      expect(splitVisibleAnswer(raw)).toEqual({text,thinking})
      for(let i=0;i<=raw.length;i++){const p=answerStream(),a=p.take(raw.slice(0,i)),b=p.take(raw.slice(i),true);expect(a.text+b.text).toBe(text);expect(a.thinking+b.thinking).toBe(thinking)}
    }
    expect(splitVisibleAnswer('hi <thi',false).text).toBe('hi ')
  })
  test('legacy projection untouched at rest, active updates fresh, team previews and reply source safe',()=>{
    const u={role:'user',text:'<think>literal</think>'},m={role:'assistant',text:'<think>record</think>result',turnId:'turn',runState:'succeeded',team:[{result:'<think>member</think>report'}]}
    expect(projectedMessage(m)).toMatchObject({text:'result',thinking:'record\n\n助手 1\nmember',team:[{result:'report'}]});m.runState='failed';expect(projectedMessage(m).runState).toBe('failed')
    expect(m.text).toBe('<think>record</think>result');expect(projectedMessage(u)).toBe(u)
    const replies=new MessageReplies(),scope={key:'fixture'},messages=[u,m],token=replies.views(scope,messages)[1].token
    expect(replies.resolve(scope,messages,token).context).not.toContain('record')
  })
  test('observe normalized SSE once, ignore raw reasoning and secrets; valid public summary only on opted route',async()=>{
    const lines=[{choices:[{delta:{content:'<th',reasoning_content:'PRIVATE',reasoning:'SECRET'}}]},
      {choices:[{delta:{content:'ink>记录</think>正文',manbo_public_reasoning_summary:'公开摘要'}}]},
      {choices:[],usage:usage(10,2,0)}]
    const raw=lines.map(v=>'data: '+JSON.stringify(v)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n'
    for(const opted of [false,true]){let text='',notes='',seen=0,thinkingEvents=0
      const bytes=new TextEncoder().encode(raw),rs=new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close()}})
      const stream=observePublicChat(new Response(rs,{headers:{'content-type':'text/event-stream'}}),{allowSummary:opted,onThinking:(...args)=>{expect(args).toEqual([]);thinkingEvents++},onPart:p=>{text+=p.text;notes+=p.thinking},onUsage:u=>{seen++;expect(u).toEqual(usage(10,2,0))}})
      expect(await stream.text()).toEqual(raw);expect(text).toBe('正文');expect(notes).toBe(opted?'记录公开摘要':'记录');expect(seen).toBe(1);expect(thinkingEvents).toBe(1)
    }
  })
  test('actual receipts only; unknown cache is not zero, latest request throughput excludes gaps',()=>{
    let t=0
    const a=requestMeter(()=>t,()=>123+t),first=a.begin();t+=100;expect(first(usage(90,10,45))).toBe(true)
    expect(first(usage(90,10,45))).toBe(false);t+=40000;const second=a.begin();t+=1000;second(usage(110,50));a.begin()
    const b=requestMeter(()=>t,()=>123+t),child=b.begin();t+=500;child(usage(10,20,10))
    const rows=[{role:'user'},{role:'assistant',modelUsage:a.view(),team:[{status:'已完成',metricRuns:{r:b.view()}}]},{role:'assistant',backgroundTeamId:'x',team:[{status:'已完成',metricRuns:{r:b.view()}}]}]
    expect(sessionMetrics({messages:rows})).toMatchObject({rounds:1,steps:4,totalTokens:290,cacheHitPct:55,tokensPerSecond:40,partial:true,cachePartial:true,reports:3})
    expect(sessionMetrics({messages:[{role:'user'},{role:'assistant',text:'old'}]})).toMatchObject({rounds:1,steps:null,totalTokens:null,cacheHitPct:null,tokensPerSecond:null,partial:true})
    expect(safeMeter({...a.view(),tokens:-1})).toBe(null)
  })
  test('breakdown carries only SDK aggregate counts, no text, names or hidden system/tool contents',()=>{
    const p={limit:9000,input:7000,output:2000,source:'gateway',autoCompact:true}
    const fixture={estimatedTotal:500,compactionCount:0,window:{limit:7000,measured:301,lastOutput:10,lastReasoning:0,model:{id:'m',providerID:'manbo'}},prompt:{system:[{tokens:31,text:'PRIVATE'}],tools:[{tokens:4,label:'SECRET'},{tokens:5}]},buckets:[{id:'chat',tokens:88}]}
    const view=sanitize(native(fixture,'m',p,true),'m',p)
    expect(view.breakdown).toEqual({system:31,tools:9,messages:88});expect(JSON.stringify(view)).not.toMatch(/PRIVATE|SECRET/)
    expect(sanitize({...view,breakdown:{system:-1,secret:'not allowed'}},'m',p).breakdown).toBeUndefined()
  })
})
