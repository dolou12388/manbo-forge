import {describe,it,expect} from 'bun:test'
import {homeRequestAllowed,ownHomepageHost,isManboRequest,anonymousHomeHeaders,anonymousHomeResponseHeaders} from './public-homepage-policy.mjs'
import {normalizeBrowserTarget,createLiveBrowserRuntime} from './live-browser-runtime.mjs'
import {parseBrowserProxyTarget} from './browser-proxy.mjs'
const host='manbo.cloud', base='https://manbo.cloud'
function req(path,method='GET',resourceType='xhr'){return {url:path.startsWith('https:')||path.startsWith('http:')?path:base+path,method,resourceType}}
describe('P65 scoped readonly own public homepage',()=>{
 it('allows only precise homepage targets without credentials, query or unsafe paths',()=>{
  expect(ownHomepageHost(base)).toBe(host)
  expect(ownHomepageHost('https://www.manbo.cloud/')).toBe('www.manbo.cloud')
  expect(normalizeBrowserTarget('manbo.cloud')).toBe(base+'/')
  const r=createLiveBrowserRuntime({})
  expect(r.prepare('scope','browser_open',{url:base}).summary).toContain('公开')
  for(const path of ['/login','/console','/keys','/dashboard','/api/status','/api/setup','/api/home_page_content','/api/notice','/?a=1','/#tab','/auth/callback']){
   expect(()=>normalizeBrowserTarget(base+path)).toThrow()
   expect(()=>normalizeBrowserTarget(base+path,true)).toThrow()
  }
  for(const url of ['https://api.manbo.cloud/','https://account.manbo.cloud/','https://manbo.cloud:4433/','http://manbo.cloud/','https://foo:bar@manbo.cloud/','https://manbo.cloud./'])expect(()=>normalizeBrowserTarget(url)).toThrow()
  expect(isManboRequest('https://api.manbo.cloud/logo.png')).toBe(true)
  expect(isManboRequest('https://manbo.cloud.evil.example/')).toBe(false)
 })
 it('allows exact GET homepage dependencies only from the leased same host',()=>{
  expect(homeRequestAllowed(host,req('/','GET','mainFrame'))).toBe(true)
  expect(homeRequestAllowed(host,req('/','HEAD','mainFrame'))).toBe(true)
  for(const path of ['/api/status','/api/home_page_content','/api/notice','/api/setup','/api/setup?t='+Date.now()])expect(homeRequestAllowed(host,req(path))).toBe(true)
  expect(homeRequestAllowed(host,req('/static/js/async/29463.704fa0185d.js','GET','script'))).toBe(true)
  expect(homeRequestAllowed(host,req('/static/css/async/29463.10e003a7e2.css','GET','stylesheet'))).toBe(true)
  expect(homeRequestAllowed(host,req('/static/font/public-sans-latin-wght-normal.035c7fe496.woff2','GET','font'))).toBe(true)
  for(const detail of [
   req('/api/status','POST'),req('/api/setup','POST'),req('/api/user/self'),req('/api/pricing'),req('/api/status?x=1'),req('/api/setup?t=9999999999999'),req('/api/setup?t='+Date.now()+'&extra=bad'),
   req('/api/status','GET','mainFrame'),req('/api/status','GET','image'),req('/static/js/../../api/user/token','GET','script'),req('/static/js/secret.json','GET','script'),req('/static/js/one.js','GET','mainFrame'),
   req('https://api.manbo.cloud/logo.png','GET','image'),req('https://www.manbo.cloud/','GET','mainFrame'),req('https://other.example.com/','GET','mainFrame'),req('http://manbo.cloud/','GET','mainFrame'),req('/','POST','mainFrame')
  ])expect(homeRequestAllowed(host,detail)).toBe(false)
  expect(homeRequestAllowed('',req('/','GET','mainFrame'))).toBe(false)
  expect(homeRequestAllowed('www.manbo.cloud',req('/','GET','mainFrame'))).toBe(false)
 })
 it('strips outgoing website credentials and incoming server cookies',()=>{
  const h=anonymousHomeHeaders({Accept:'text/html',Cookie:'value',Authorization:'Bearer fixture','X-API-Key':'fake','New-Api-User':'123',Referer:'https://example.org/private','Sec-Fetch-Dest':'document'})
  expect(h).toEqual({Accept:'text/html','Sec-Fetch-Dest':'document'})
  const out=anonymousHomeResponseHeaders({'Content-Type':['text/html'],'set-cookie':['one=fixture'],'Set-Cookie2':['two=fixture'],'WWW-Authenticate':['Basic realm="fixture"'],'Content-Security-Policy':["default-src 'self'"]})
  expect(Object.keys(out)).toEqual(['Content-Type','Content-Security-Policy'])
  expect(out['Content-Security-Policy'].at(-1)).toContain("form-action 'none'")
 })
 it('proxy blocks other Manbo subdomains and non-HTTPS root regardless of renderer',()=>{
  const tunnel=h=>parseBrowserProxyTarget({url:h+':443',rawHeaders:['Host',h+':443']},true)
  expect(tunnel(host).host).toBe(host)
  expect(tunnel('www.manbo.cloud').host).toBe('www.manbo.cloud')
  for(const h of ['api.manbo.cloud','auth.manbo.cloud','test.manbo.cloud'])expect(()=>tunnel(h)).toThrow()
  expect(()=>parseBrowserProxyTarget({url:'http://manbo.cloud/',rawHeaders:['Host',host]})).toThrow()
 })
})
