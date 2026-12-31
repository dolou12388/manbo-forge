import {test,expect} from 'bun:test'
import {planHtmlPage,buildHtmlPage,relativeAsset} from './artifact-html-page.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const plan=s=>planHtmlPage(s,'reports/page.html')
const source=p=>p.files.get(p.url).bytes.toString()
test('local HTML requests only bounded descendant images and stylesheets',()=>{
  for(const name of ['../secret.png','..%2fsecret.png','%252e%252e/a.png','file:///c:/bad.png','//host/img.png','data:image/png;base64,x','C:\\file.png','.hidden.png','foo/../a.png','img.svg','a.jpg?track','a.png#foo','a.png%00.jpg','a.txt'])
    expect(relativeAsset('reports',name)).toBeUndefined()
  expect(relativeAsset('reports','./assets/图%20标.png')).toBe('reports/assets/图 标.png')
  expect(relativeAsset('reports','./a.css',true)).toBe('reports/a.css')
  expect(()=>plan(Array.from({length:17},(_,i)=>'<img src="'+i+'.png">').join(''))).toThrow()
  expect(()=>plan('<div>'.repeat(70))).toThrow()
})
test('precomputed assets are opaque and per open; network, scripts and navigation are stripped',async()=>{
  const html='<!doctype html><link rel="stylesheet" href="theme.css"><img src="local.png"><img src="local.png"><img src="absent.png">'+
    '<img src="https://outside.invalid/image"><a href="file:///private">Read</a><script>window.NOT_ALLOWED=1</script>'+
    '<iframe src="x"></iframe><svg onload="run()"></svg><button onclick="this.classList.toggle(\'active\')">Toggle</button>'
  const p=plan(html)
  expect(p.requests).toEqual(['reports/theme.css','reports/local.png','reports/absent.png'])
  const read=name=>{
    if(name.endsWith('absent.png'))throw Error('工作区路径不存在')
    if(name.endsWith('css'))return Buffer.from('body{background:url(local.png)} .test{background:url(https://outside.invalid/b)}')
    return syntheticPair()[0]
  }
  const a=await buildHtmlPage(p,read),b=await buildHtmlPage(p,read)
  expect(a.url).not.toBe(b.url)
  expect(a.files.size).toBe(2)
  expect(a.report).toMatchObject({loaded:2,missing:1,interactions:1})
  expect(a.report.blocked).toBeGreaterThanOrEqual(4)
  const body=source(a)
  expect(body).toContain([...a.files.keys()][0])
  for(const s of ['NOT_ALLOWED','onclick=','outside.invalid','file:///','<iframe','<svg','reports/'])expect(body).not.toContain(s)
  expect(a.csp).toContain("default-src 'none'")
  expect(a.csp).not.toContain('unsafe-eval')
})
test('malformed assets, event code and script closures fail closed',async()=>{
  const p=plan('<script src="x"></script><img src="bad.png" onerror="boom()"><button onclick="fetch(\'https://blocked.invalid/\')">X</button><p style="background:url(../blocked.jpg)">ok</p>')
  const a=await buildHtmlPage(p,()=>Buffer.from('not an image'))
  expect(a.report.loaded).toBe(0)
  expect(a.report.interactions).toBe(0)
  expect(source(a)).not.toContain('boom')
  expect(source(a)).not.toContain('blocked')
  expect(source(a)).not.toContain('fetch(')
})
