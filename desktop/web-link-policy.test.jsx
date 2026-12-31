import {describe,expect,it} from 'bun:test'
import {EventEmitter} from 'node:events'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {browserOpenMode,webLink} from './web-link-policy.mjs'
import {openHtmlInSystemBrowser} from './system-html-browser.mjs'
import {ChatTextLinks} from './chat-text-links.jsx'
import {WebLinkButton} from './web-link-button.jsx'
import {SourceList} from './research-sources.jsx'

describe('P77.2H web link destinations',()=>{
  it('migrates absent and malformed preferences to embedded',()=>{
    expect(browserOpenMode('system')).toBe('system')
    for(const v of [undefined,null,'embedded','os',{},true])expect(browserOpenMode(v)).toBe('embedded')
  })
  it('accepts only canonical absolute HTTP(S) destinations without credentials',()=>{
    expect(webLink('HTTP://example.org')).toBe('http://example.org/')
    expect(webLink('https://example.org/中文?q=2#A')).toBe('https://example.org/%E4%B8%AD%E6%96%87?q=2#A')
    for(const raw of [undefined,null,12,'','//example.org','example.org','file:///X:/sample.html','data:text/plain,hello','mailto:demo@example.org','javascript:void(0)','https://user:pass@example.org','https://example.org/a b','https://example.org/\nA','https://example.org/\\A','https://example.org/'+('a'.repeat(2048))])expect(webLink(raw)).toBeNull()
  })
  it('routes safe user text as clickable links without transforming other text or swallowing punctuation',()=>{
    const html=renderToStaticMarkup(<ChatTextLinks text={'参考 (https://example.org/a_(b))。\n**原文**'} open={()=>{}} allowed mode="embedded"/>)
    expect(html).toContain('https://example.org/a_(b)</button>')
    expect(html).toContain(')。');expect(html).toContain('**原文**')
    expect(html).toContain('在内置浏览器中打开')
    expect(renderToStaticMarkup(<ChatTextLinks text="不要启动 file:///X:/a.html" open={()=>{}} allowed/>)).not.toContain('<button')
  })
  it('marks inactive internal destinations disabled but keeps their per-click menu keyboard-accessible',()=>{
    const html=renderToStaticMarkup(<WebLinkButton url="https://example.org/" open={()=>{}} allowed={false}>网址</WebLinkButton>)
    expect(html).toContain('tabindex="0"');expect(html).toContain('disabled=""')
  })
  it('uses the configured mode for source links without changing their source title',()=>{
    const html=renderToStaticMarkup(<SourceList sources={[{id:'S1',kind:'web',title:'参考资料',url:'https://example.org/文档'}]} browserOpenMode="system" linkAllowed onBrowserLink={()=>{}}/>)
    expect(html).toContain('class="source-open"');expect(html).toContain('参考资料');expect(html).toContain('系统默认浏览器')
  })
})
describe('Windows HTML browser handoff',()=>{
  const file=['D:','项目 文档','最终报告 #1(2).HTM'].join('\\'), handler='C:\\Browser\\Browser App.exe'
  it('resolves HTTPS association, sends exactly one escaped file URL and never uses a shell',async()=>{
    let args,handlerArg,unref=false
    await openHtmlInSystemBrowser(file,()=>true,{getHandler:async target=>{handlerArg=target;return {path:handler}},
      launch(...a){args=a;const c=new EventEmitter();c.unref=()=>{unref=true};queueMicrotask(()=>c.emit('spawn'));return c}})
    expect(handlerArg).toBe('https://example.invalid/')
    expect(args[0]).toBe(handler);expect(args[1]).toHaveLength(1);expect(args[1][0]).toStartWith('file:///D:/')
    expect(args[1][0]).toContain('%23');expect(decodeURIComponent(args[1][0])).toContain('最终报告 #1(2).HTM')
    expect(args[2].shell).toBe(false);expect(args[2].env).not.toHaveProperty('FORGE_PICK_FILE');expect(unref).toBe(true)
  })
  it('does not launch a handler after authority changes or fallback to the HTML editor',async()=>{
    let allowed=true,starts=0
    await expect(openHtmlInSystemBrowser(file,()=>allowed,{getHandler:async()=>{allowed=false;return {path:handler}},launch(){starts++}})).rejects.toThrow('权限')
    await expect(openHtmlInSystemBrowser(file,()=>true,{getHandler:async()=>({path:'browser'}),launch(){starts++}})).rejects.toThrow('无法识别')
    expect(starts).toBe(0)
  })
  it('refuses non-HTML and non-local files without querying Windows',async()=>{
    let lookups=0
    for(const f of ['a.htm','https://example.org/a.html',String.raw`D:\folder\data.pdf`,String.raw`\\server\folder\page.html`])await expect(openHtmlInSystemBrowser(f,()=>true,{getHandler:()=>{lookups++}})).rejects.toThrow()
    expect(lookups).toBe(0)
  })
})
