import {test,expect} from 'bun:test'
import {prepareSearch,lookup} from './research.mjs'
const signal=new AbortController().signal
test('only known hosts, bounded keywords and no account secrets',()=>{
  for(const q of ['','abc\u202eexample','token=sk-private','C:\\secret','a'.repeat(141),'abc123'])
    expect(()=>prepareSearch('web_search',q,['abc123'])).toThrow()
  expect(()=>prepareSearch('github_lookup','org/..')).toThrow()
  expect(new URL(prepareSearch('web_search','测试 &x=2').url).searchParams.get('q')).toBe('测试 &x=2')
})
test('exact repository fetches a bounded raw README with no credentials',async()=>{
  const paths=[]
  const data=await lookup(prepareSearch('github_lookup','sample/orca'),signal,async(url,opt)=>{
    paths.push(new URL(url).pathname)
    expect(opt.redirect).toBe('error')
    expect(opt.credentials).toBe('omit')
    expect(opt.headers.Authorization).toBeUndefined()
    return url.endsWith('/readme')?new Response('a'.repeat(11000)):Response.json({full_name:'sample/orca',private:false,stargazers_count:15})
  })
  expect(paths).toEqual(['/repos/sample/orca','/repos/sample/orca/readme'])
  expect(data.readme.length).toBe(8000)
  expect(data.results[0].url).toBe('https://github.com/sample/orca')
})
test('failed responses and challenges do not become evidence',async()=>{
  const plan=prepareSearch('web_search','example',[],'ddg')
  for(const result of [new Response('challenge'),new Response('x'.repeat(1048577)),new Response('denied',{status:403})])
    await expect(lookup(plan,signal,async()=>result)).rejects.toThrow()
  const data=await lookup(plan,signal,async()=>new Response('<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2F">Example</a>'))
  expect(data.results[0].url).toBe('https://example.org/')
})
test('cancel before sending',async()=>{
  let hits=0
  await expect(lookup(prepareSearch('github_lookup','orca'),AbortSignal.abort(),()=>hits++)).rejects.toThrow()
  expect(hits).toBe(0)
})
test('global search allows only known providers and encodes terms',()=>{
  for(const [id,host,key] of [[undefined,'cn.bing.com','q'],['baidu','www.baidu.com','wd'],['ddg','html.duckduckgo.com','q']]){
    const plan=prepareSearch('web_search','测试&more=1',[],id)
    const url=new URL(plan.url)
    expect(url.hostname).toBe(host)
    expect(url.searchParams.get(key)).toBe('测试&more=1')
    expect(url.searchParams.size).toBe(1)
  }
  for(const id of ['__proto__','constructor','https://example.com',null])expect(()=>prepareSearch('web_search','example',[],id)).toThrow()
})
test('Bing and Baidu only return extracted results and never follow page navigation',async()=>{
  for(const engine of ['baidu','bing']){
    const plan=prepareSearch('web_search','test',[],engine)
    let count=0
    await expect(lookup(plan,signal,async()=>{count++;return new Response('<script>location.replace("http://example.org")</script>')})).rejects.toThrow()
    expect(count).toBe(1)
    const html=engine==='bing'?'<li class="b_algo"><h2><a href="https://example.org/">ok</a></h2><p>body</p></li>':'<div class="c-container" mu="https://example.org/"><h3><a href="/link">ok</a></h3><div class="c-abstract">body</div></div>'
    const data=await lookup(plan,signal,async()=>new Response(html+html))
    expect(data.results).toEqual([{title:'ok',url:'https://example.org/',excerpt:'body'}])
  }
})
