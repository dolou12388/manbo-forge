import {describe,it,expect} from 'bun:test'
import {publicBrowserAddress,publicBrowserURL,readerDocument,createBrowserRuntime} from './browser-runtime.mjs'

describe('P60 isolated public browser',()=>{
  it('restricts addresses to public routes; validates all DNS answers before pinning',()=>{
    for(const ip of ['127.0.0.1','10.0.1.2','172.31.9.9','169.254.169.254','100.64.9.9','0.0.0.0','192.168.9.9','198.18.1.2','192.0.2.1','224.1.1.1','::1','fe80::1','fd00::1','::ffff:127.0.0.1','2001:db8::1','2002:7f00::1','3fff::1','bad'])expect(publicBrowserAddress(ip)).toBe(false)
    for(const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111'])expect(publicBrowserAddress(ip)).toBe(true)
  })
  it('rejects local, credentials, control chars, sensitive queries and non-web targets before creating a guest',()=>{
    for(const url of ['file:///C:/test','data:text/plain,test','javascript:void(0)','http://localhost/','http://printer','http://server.local/','http://[::1]','https://api.manbo.cloud/','http://127.0.0.1/','http://2130706433/','http://0x7f000001/','https://user:password@example.org/','https://example.org:444/','https://example.org/?access_token=x','https://example.org/\nfoo','https://example.org/?sigNAture=s','https://test.example\\@example.org'])expect(()=>publicBrowserURL(url)).toThrow()
    expect(publicBrowserURL('https://example.org/path?lang=zh#top').href).toBe('https://example.org/path?lang=zh')
  })
  it('builds only scoped link/asset references and strips active/interactive markup',()=>{
    const d=readerDocument({url:'https://news.example.org/a',type:'text/html',body:Buffer.from('<html><head><base href="http://localhost/"><title> News </title><link rel=stylesheet href="/news.css"></head><body><h1>Title</h1><form><input value="DO NOT INCLUDE"></form><script>DO NOT INCLUDE</script><a href="/next" onclick="DO NOT INCLUDE">Next</a><a href="http://127.0.0.1">Local</a><img src="/preview.png"><img src="https://elsewhere.example.com/track.png"><iframe src="http://localhost"></iframe></body></html>')},'abc')
    expect(d.title).toBe('News');expect(d.links.size).toBe(1);expect(d.assets.size).toBe(2)
    expect(d.content).toContain('https://manbo-preview.invalid/abc/link/1');expect(d.content).toContain('Title')
    for(const marker of ['DO NOT INCLUDE','<script','onclick','<form','<input','<iframe','src="http://localhost','track.png'])expect(d.content).not.toContain(marker)
  })
  it('bounds untrusted output generation and safely encodes literal text',()=>{
    const d=readerDocument({url:'https://example.org',type:'text/plain',body:Buffer.from('<h1>sample</h1>')},'demo')
    expect(d.content).toContain('&lt;h1&gt;sample&lt;/h1&gt;');expect(d.links.size).toBe(0)
    const body=Buffer.from('<a href="/next">Next</a>'.repeat(3000))
    expect(readerDocument({url:'https://example.org',type:'text/html',body}).links.size).toBe(2000)
  })
  it('rejects scope forgery, invalid refs, used/expired plans and arbitrary commands',async()=>{
    const runtime=createBrowserRuntime({})
    expect(runtime.state('p')).toEqual({open:false,origin:'',canBack:false,canForward:false})
    expect(()=>runtime.prepare('', 'browser_open',{url:'https://example.org'})).toThrow()
    for(const name of ['browser_follow','browser_read','browser_eval','open_file'])expect(()=>runtime.prepare('p',name,{ref:'unissued'})).toThrow()
    await expect(runtime.execute({summary:'open'})).rejects.toThrow()
    const plan=runtime.prepare('p','browser_open',{url:'https://example.org/news'})
    expect(plan.summary).toContain('https://example.org/news')
    runtime.reset();await expect(runtime.execute(plan)).rejects.toThrow()
    const aborted=runtime.prepare('p','browser_open',{url:'https://example.org/news'});await expect(runtime.execute(aborted,{signal:AbortSignal.abort()})).rejects.toThrow();await expect(runtime.execute(aborted)).rejects.toThrow()
  })
})
