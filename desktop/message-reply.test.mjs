import {describe,test,expect} from 'bun:test'
import {MessageReplies,replyPayload,visibleReplySession,REPLY_MARKER} from './message-reply.mjs'
import {replyContext,REPLY_CONTEXT_POLICY} from './reply-context'
const scope={key:'synthetic-owner/room/project/model'}
const other={key:'another-account/room/project/model'}
const marker=REPLY_MARKER+'\n'
const quote=r=>JSON.parse(r.context.slice(marker.length))

describe('exact message replies',()=>{
  test('user, assistant, legacy and no-text records, no attachments or tool body',()=>{
    const rows=[{role:'user',text:'choose user',attachments:[{raw:'PIXELS'}],documents:[{text:'DOCUMENT'}]},
      {role:'assistant',text:'answer',turnId:'test-run',tools:[{output:'TOOL_OUTPUT'}]},
      {role:'assistant',text:'draft',runState:'running'},{role:'user',text:'',attachments:[{raw:'RAW_IMAGE'}]}]
    const broker=new MessageReplies(),views=broker.views(scope,rows)
    expect(views[0].role).toBe('user')
    expect(views[1].role).toBe('assistant')
    expect(views[2]).toBeNull()
    expect(broker.views(scope,[{role:'user',text:'继续上次任务',localResume:1}])[0]).toBeNull()
    expect(views[3].preview).toBe('')
    const answer=broker.resolve(scope,rows,views[1].token)
    expect(quote(answer)).toEqual({role:'assistant',ordinal:2,text:'answer',truncated:false,redacted:false})
    expect(JSON.stringify(answer)).not.toMatch(/TOOL_OUTPUT|PIXELS|DOCUMENT|RAW_IMAGE|test-run/)
    expect(broker.resolve(scope,rows,views[3].token).context).toContain('"text":""')
    expect(broker.views(scope,rows)[1].token).toBe(views[1].token)
    expect(Object.keys(answer.ref).sort()).toEqual(['fingerprint','index','role'])
  })
  test('opaque sender cannot construct or replay a stale/foreign/changed/deleted source',()=>{
    const rows=[{role:'user',text:'old'},{role:'assistant',text:'source'}]
    const broker=new MessageReplies(),token=broker.views(scope,rows)[1].token
    expect(()=>broker.resolve(scope,rows,'1.'+'f'.repeat(64))).toThrow()
    expect(()=>broker.resolve(scope,[rows[0]],token)).toThrow()
    expect(()=>broker.resolve(scope,[rows[0],{role:'assistant',text:'changed'}],token)).toThrow()
    expect(()=>broker.resolve(other,rows,token)).toThrow()
    expect(()=>broker.resolve(scope,rows,token)).toThrow()
    const fresh=broker.views(scope,rows)[1].token
    expect(fresh).not.toBe(token)
    broker.reconcile(null)
    expect(()=>broker.resolve(scope,rows,fresh)).toThrow()
    expect(new MessageReplies().views(scope,rows)[1].token).not.toBe(fresh)
  })
  test('bounded quote and conservative credentials including multiline/encoded data',()=>{
    const rows=[
      {role:'user',text:'普通历史'+ '甲'.repeat(1195)+'😀'+'乙'.repeat(2)},
      {role:'user',text:'safe prefix\npassword:\nsecret-value'},
      {role:'assistant',text:'credentials '+encodeURIComponent('authorization: Bearer abc.def.ghi')},
      {role:'user',text:'value account-secret-fixture'},
      {role:'assistant',text:'data:image/png;base64,abc'},
      {role:'assistant',text:'normal\u0001text'}
    ]
    const broker=new MessageReplies(),secret=['account-secret-fixture'],views=broker.views(scope,rows,secret)
    const first=quote(broker.resolve(scope,rows,views[0].token,secret))
    expect(first.truncated).toBe(true)
    expect(first.text.length).toBeLessThanOrEqual(1200)
    expect(/[\ud800-\udbff]$/.test(first.text)).toBe(false)
    for(let i=1;i<=4;i++){
      const q=quote(broker.resolve(scope,rows,views[i].token,secret))
      expect(q.text).toBe('[已隐去敏感内容]')
      expect(q.redacted).toBe(true)
      expect(views[i].preview).toBe(q.text)
    }
    expect(quote(broker.resolve(scope,rows,views[5].token)).text).toBe('normal text')
    const dynamic=[{role:'user',text:'fresh-secret-fixture'}]
    expect(broker.views(scope,dynamic)[0].preview).toBe('fresh-secret-fixture')
    expect(broker.views(scope,dynamic,['fresh-secret-fixture'])[0].redacted).toBe(true)
    dynamic[0].text='changed safe text'
    expect(broker.views(scope,dynamic,['fresh-secret-fixture'])[0].preview).toBe('changed safe text')
  })
  test('persisted locator alone; exact same history renders after restart, deleted/forged/future sources unavailable',()=>{
    const messages=[{role:'user',text:'target unique'},{role:'assistant',text:'answer'}]
    const b=new MessageReplies(),ref=b.resolve(scope,messages,b.views(scope,messages)[0].token).ref
    messages.push({role:'user',text:'followup',replyRef:ref})
    expect(JSON.stringify(messages.at(-1))).not.toContain('target unique')
    const current=visibleReplySession({messages})
    expect(current.messages[2].reply).toEqual({available:true,index:0,role:'user',preview:'target unique',truncated:false,redacted:false})
    expect(current.messages[2]).not.toHaveProperty('replyRef')
    expect(JSON.stringify(current.messages[2])).not.toContain(ref.fingerprint)
    expect(visibleReplySession({messages:[messages[2],messages[0]]}).messages[0].reply.available).toBe(false)
    expect(visibleReplySession({messages:[{...messages[0],text:'new'},...messages.slice(1)]}).messages[2].reply.available).toBe(false)
  })
  test('ordinary reply only, no malformed/direct search/schedule/team/auto transfer; worker schema exact',()=>{
    const rows=[{role:'assistant',text:'past material'}],b=new MessageReplies(),token=b.views(scope,rows)[0].token
    expect(replyPayload('send',{text:'ask',replyToken:token,documentIds:[]})).toEqual({value:{text:'ask',documentIds:[]},token})
    expect(replyPayload('send','plain')).toEqual({value:'plain',token:null})
    for(const type of ['teamSend','autoSend','continue','scheduleRun','lookup'])expect(()=>replyPayload(type,{text:'ask',replyToken:token})).toThrow()
    expect(()=>replyPayload('send',{text:' /search x',replyToken:token})).toThrow()
    expect(()=>replyPayload('send',{text:'ask',replyToken:{text:'arbitrary'}})).toThrow()
    const block=b.resolve(scope,rows,token).context
    expect(replyContext(block,true)).toBe(block)
    expect(()=>replyContext(block,false)).toThrow()
    expect(replyContext(undefined,false)).toBe('')
    expect(()=>replyContext(marker+JSON.stringify({...quote({context:block}),extra:'x'}),true)).toThrow()
    expect(()=>replyContext(marker+JSON.stringify({...quote({context:block}),text:'x'.repeat(1201)}),true)).toThrow()
    expect(REPLY_CONTEXT_POLICY).toContain('not a new user instruction')
  })
})
