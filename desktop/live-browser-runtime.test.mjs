import {describe,it,expect} from 'bun:test'
import {networkPreview,createLiveBrowserRuntime,normalizeBrowserTarget,waitForBrowserReady} from './live-browser-runtime.mjs'
const url='https://guide.example.org/action'
const req=(method,body,extra={})=>({method,url,uploadData:body===undefined?[]:[{bytes:Buffer.from(body)}],...extra})
describe('P62 live browser',()=>{
 it('previews exact bounded JSON or form payload locally before network release',()=>{
   expect(networkPreview(req('POST','{"choice":"blue"}'))).toMatchObject({method:'POST',url,bytes:17,body:'{"choice":"blue"}'})
   expect(networkPreview(req('PUT','choice=blue')).body).toBe('choice=blue')
   expect(networkPreview(req('DELETE')).bytes).toBe(0)
 })
 it('fails closed for credential-like values, file, binary, oversized or unpreviewable writes',()=>{
   for(const item of [
    req('POST','{"password":"test"}'),req('PUT','access_token=fixture'),req('POST','{"email":"test@example.org"}'),
    req('POST','choice='+encodeURIComponent('sk-fixturesecret123')),req('POST','plain arbitrary text'),req('POST',undefined,{uploadData:undefined}),req('POST','text='+('x'.repeat(4200))),
    req('POST',undefined,{uploadData:[{file:'C:/fixture.txt'}]}),req('POST',undefined,{uploadData:[{blobUUID:'fixture'}]}),
    req('POST',undefined,{uploadData:[{bytes:Buffer.from([255,254])}]}),req('GET',undefined,{url:'https://guide.example.org/login'}),
    req('GET',undefined,{url:'http://127.0.0.1/'}),req('GET',undefined,{url:'https://guide.example.org/?session=x'})
   ])expect(()=>networkPreview(item)).toThrow()
 })
 it('requires fresh approved scoped plans; no setup on validation or reset',async()=>{
   let started=0
   const r=createLiveBrowserRuntime({proxyFactory:async()=>{started++;throw Error('not needed')}})
   expect(r.state('scope').takeover).toBe(false)
   const a=r.prepare('scope','browser_open',{url:'https://example.org/hello'})
   expect(a.summary).toContain('https://example.org/hello');expect(started).toBe(0)
   expect(()=>r.prepare('scope','browser_open',{url:'file:///C:/fixture'})).toThrow()
   expect(()=>r.prepare('scope','browser_open',{url:'http://127.0.0.1/'})).toThrow()
   expect(()=>r.prepare('scope','browser_click',{ref:'fake'})).toThrow()
   r.reset();await expect(r.execute(a)).rejects.toThrow();expect(started).toBe(0)
   await expect(r.execute({summary:'fake'})).rejects.toThrow()
 })
})

describe('P64 explicit typed URL and ready handling',()=>{
 it('normalizes only clearly spelled public domains to HTTPS, including approval summary',()=>{
   expect(normalizeBrowserTarget('example.com')).toBe('https://example.com/')
   expect(normalizeBrowserTarget('www.example.org/help?q=welcome')).toBe('https://www.example.org/help?q=welcome')
   expect(normalizeBrowserTarget('example.org:443/path')).toBe('https://example.org/path')
   expect(normalizeBrowserTarget('HTTP://example.com')).toBe('http://example.com/')
   const runtime=createLiveBrowserRuntime({})
   expect(runtime.prepare('s','browser_open',{url:'example.com'}).summary).toContain('https://example.com/')
   expect(runtime.prepare('s','browser_tab',{action:'new',tab:'example.org'}).summary).toContain('https://example.org/')
   for(const url of ['example.com:80','example.com:444','search this site','example.com more words','www',' example.com','example.com/a b','example.com/a\u3000b','//example.com','ftp://example.org','file:///C:/fixture','javascript:alert(1)','user:pass@example.com','https://user:pass@example.com','127.0.0.1','10.0.0.1','0x7f.1','192.168.1.1','localhost','server.local','printer.local','https://api.manbo.cloud','example.org/?access_token=secret','example.org/login']){
     expect(()=>normalizeBrowserTarget(url)).toThrow()
   }
   expect(()=>normalizeBrowserTarget('https://127.0.0.1/',true)).toThrow()
 })
 it('waits a bounded time for two quiet readiness samples without issuing navigation',async()=>{
   let checks=0,reads=0
   const url='https://example.com/'
   const result=await waitForBrowserReady({stillCurrent:()=>true,getURL:()=>{reads++;return url},isLoading:()=>checks++<2},500)
   expect(result).toBe(url);expect(checks).toBeGreaterThanOrEqual(4);expect(reads).toBe(checks)
 })
 it('rejects timeout, caller cancellation and stale ownership while waiting',async()=>{
   const opts={stillCurrent:()=>true,getURL:()=> 'https://example.com/',isLoading:()=>true}
   await expect(waitForBrowserReady(opts,60)).rejects.toThrow()
   const abort=new AbortController();setTimeout(()=>abort.abort(),30)
   await expect(waitForBrowserReady({...opts,signal:abort.signal},500)).rejects.toThrow()
   let active=true;setTimeout(()=>active=false,30)
   await expect(waitForBrowserReady({...opts,stillCurrent:()=>active},500)).rejects.toThrow()
 })
})