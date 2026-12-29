// Isolated test-only model transport. Every action uses the real SDK.
import {createHash} from 'node:crypto'
type Message={role:string,content:unknown,tool_calls?:unknown[]}
type Fixture={request:Request,messages:Message[],all:string,say:(text:string)=>Response,tool:(name:string,args:object)=>Response,expect:(ok:boolean,label:string)=>void}
export async function guidancePagesTransport({request,messages,all,say,tool,expect}:Fixture){
  const parts=(v:unknown):string=>typeof v==='string'?v:Array.isArray(v)?v.filter(p=>p?.type==='text').map(p=>p.text).join('\n'):''
  const i=messages.findLastIndex(m=>m.role==='user'&&parts(m.content).includes('Current request:'))
  const current=parts(messages[i]?.content).split('Current request:').at(-1)||'',recent=messages.slice(i+1)
  const outputs=recent.filter(m=>m.role==='tool').map(m=>parts(m.content))
  const latest=outputs.at(-1)||'',n=recent.flatMap(m=>m.tool_calls||[]).length
  const records=(text:string,kind:string)=>text.split('\n').filter(line=>line.startsWith('{')).flatMap(line=>{
    try{const data=JSON.parse(line);return kind==='discovery'?Array.isArray(data.pages)?[data]:[]:Number.isSafeInteger(data.page)&&typeof data.text==='string'?[data]:[]}catch{return []}
  })
  const discovery=records(outputs[0]||'','discovery')[0],payloads=outputs.flatMap(value=>records(value,'page'))
  const sys=messages.filter(m=>m.role==='system').map(m=>parts(m.content)).join('\n')
  const expectCursor=(value:any,scope:string)=>expect(!!value&&value.path===scope&&/^[a-f0-9-]{36}$/i.test(value.cursor),'page opaque cursor and exact scope')
  const blocked=(value:string)=>expect(value.includes('未执行任何写入或命令')&&!value.includes('已编辑 src/target.txt'),'unread pages block side effects')
  const error=(value:string)=>expect(!records(value,'page').length&&/分页游标|分页无效/.test(value),'stale/invalid cursor explicitly rejected without body')
  const edit=()=>tool('edit_file',{path:'src/target.txt',oldText:'ORIGINAL',newText:'PAGES_APPROVED_ONCE'})
  const command=()=>tool('run_terminal',{cwd:'src',command:"Set-Content -LiteralPath 'FORBIDDEN.txt' -Value 'PAGES_COMMAND_RAN'",timeoutSeconds:10})
  const nested=current.includes('GUIDANCE_PAGES_POSITIVE'),negative=current.includes('GUIDANCE_PAGES_NEGATIVE'),scope=nested?'src':'.'
  expect(nested!==negative,'exact fixture scenario')
  expect(request.url==='https://api.manbo.cloud/v1/chat/completions','exact model route')
  expect(!/GUIDANCE_(?:PAGES_(?:ROOT|NESTED)|SIBLING|PROTECTED|OUTSIDE|OTHER_SCOPE)_BODY/.test(sys),'local instructions not elevated to system')
  expect(!/GUIDANCE_(?:SIBLING|PROTECTED|OUTSIDE|OTHER_SCOPE)_BODY/.test(all),'protected, sibling and other-project data absent')
  if(n===0){
    expect(!all.includes('GUIDANCE_PAGES_NESTED_TAIL')&&!all.includes('GUIDANCE_PAGES_ROOT_TAIL'),'large instructions not injected before paging')
    expect(!nested||all.includes('GUIDANCE_SMALL_ROOT'),'normal root loaded while nested deferred until target')
    return tool('project_instructions',{path:'src/target.txt'})
  }
  const advertised=discovery?.pages?.find((x:any)=>x.scope===scope)
  expect(!!advertised&&advertised.relative===(nested?'src/AGENTS.md':'AGENTS.md')&&advertised.readPages===0&&advertised.bytes>40*1024&&advertised.bytes<50*1024&&advertised.pageCount>=4,'large applicable source advertised without silent truncation')
  expectCursor(advertised.next,scope)
  expect(discovery.scopes.includes('.')&&discovery.scopes.includes('src'),'only target directory chain')
  expect(!JSON.stringify(discovery).includes('GUIDANCE_PAGES_'+(nested?'NESTED':'ROOT')+'_BODY'),'deferred discovery contains metadata, never complete file')
  if(nested){
    if(n===1)return edit()
    if(n===2){blocked(latest);return command()}
    if(n===3){blocked(latest);return tool('project_instructions',advertised.next)}
    const pages=payloads.filter(p=>p.scope==='src')
    expect(pages.length>0,'strict page results')
    pages.forEach((p,index)=>{
      expect(p.page===index+1&&p.relative===advertised.relative&&p.pageCount===advertised.pageCount&&p.bytes===advertised.bytes&&Buffer.byteLength(JSON.stringify(p.text))<=12*1024+2,'consecutive bounded page')
      expect(p.complete===(p.page===p.pageCount),'complete only on final page')
      if(p.complete)expect(p.next===null,'final page has no cursor');else expectCursor(p.next,scope)
    })
    if(!pages.at(-1).complete){
      expect(!all.includes('GUIDANCE_PAGES_NESTED_TAIL'),'no final-page contents before final read')
      return tool('project_instructions',pages.at(-1).next)
    }
    const reconstructed=pages.map(p=>p.text).join('')
    expect(reconstructed.includes('GUIDANCE_PAGES_NESTED_TAIL')&&Buffer.byteLength(reconstructed)===advertised.bytes&&createHash('sha256').update(reconstructed).digest('hex')===current.match(/sha256=([0-9a-f]{64})/)?.[1],'all pages reconstruct raw synthetic source exactly')
    if(n===3+advertised.pageCount)return edit()
    expect(n===4+advertised.pageCount&&latest.includes('已编辑 src/target.txt'),'single approved post-page mutation completed')
    return say('GUIDANCE_PAGES_POSITIVE_OK')
  }
  if(n===1)return tool('project_instructions',advertised.next)
  const first=payloads.at(0)
  expect(first?.scope==='.'&&first.page===1&&!first.complete&&!first.text.includes('GUIDANCE_PAGES_ROOT_TAIL'),'root partial page never claims complete')
  expectCursor(first.next,'.')
  if(n===2)return tool('project_instructions',advertised.next) // replay already consumed cursor
  if(n===3){error(latest);return tool('project_instructions',{path:'src',cursor:first.next.cursor})}
  if(n===4){error(latest);return tool('project_instructions',{path:'.',cursor:'00000000-0000-4000-8000-000000000000'})}
  if(n===5){
    error(latest)
    // The isolated controller modifies only its synthetic root instruction.
    await new Promise(resolve=>setTimeout(resolve,1500))
    return tool('project_instructions',first.next)
  }
  if(n===6){expect(!records(latest,'page').length&&/发生变化|此前分页无效/.test(latest),'changed source invalidates a formerly valid cursor');return edit()}
  if(n===7){blocked(latest);return command()}
  expect(n===8,'bounded negative scenario requests')
  blocked(latest);expect(payloads.length===1&&!all.includes('GUIDANCE_PAGES_ROOT_TAIL'),'bad/replayed/changed cursors do not deliver next pages')
  return say('GUIDANCE_PAGES_NEGATIVE_OK')
}
