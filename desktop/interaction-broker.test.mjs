import {test,expect} from 'bun:test'
import {InteractionBroker,checkInteractionArgs} from './interaction-broker.mjs'
function setup(){
  const events=[]
  let selected='',windowOpen=false,gate
  const browser={state:()=>({open:windowOpen,origin:windowOpen?'https://example.com':'',canBack:false,canForward:false}),reset(){events.push('browser-reset');windowOpen=false},manual:async()=>{windowOpen=true},prepare:(scope,name,args)=>({summary:'exact target '+name,scope,args}),execute:async(p,{signal})=>{
    events.push('browser-execute')
    if(gate)await gate
    signal.throwIfAborted()
    return {text:p.args?.url||'page'}
  }}
  const computer={status:({owner})=>({supported:true,selected:!!owner&&selected===owner,target:owner&&selected===owner?{id:'wnd',label:'notepad'}:null}),clearAll(){selected='';events.push('computer-reset')},clear(){selected=''},list:async()=>[{id:'wnd',label:'notepad'}],select:async({owner})=>{selected=owner},prepare:({owner,action})=>({summary:{title:'computer',detail:'selected target '+action},owner,action}),execute:async(p,{approved,signal})=>{signal.throwIfAborted();expect(approved).toBe(true);events.push('computer-execute');return {performed:true}}}
  return {b:new InteractionBroker(browser,computer),events,hold:promise=>gate=promise}
}
test('browser default discoverability has no side effects; explicit approved plan only',async()=>{
  const {b,events}=setup(),s='profile/a'
  expect(b.view(s).browser.enabled).toBe(true);expect(b.view(s).browser.open).toBe(false);expect(events).toEqual([])
  expect(b.admission(s).browser).toBe(true);expect(events).toEqual([])
  const a=b.admission(s);expect(a.browser).toBe(true);expect(a.computer).toBe(false)
  await expect(b.prepare(a,s,'browser_read',{extra:true})).rejects.toThrow()
  const p=await b.prepare(a,s,'browser_open',{url:'https://example.com'})
  await expect(b.execute(p,{approved:false,scope:s})).rejects.toThrow()
  expect(events).not.toContain('browser-execute')
  expect((await b.execute(p,{approved:true,scope:s})).text).toBe('https://example.com')
  await expect(b.execute(p,{approved:true,scope:s})).rejects.toThrow()
  await expect(b.execute({...p},{approved:true,scope:s})).rejects.toThrow()
})
test('session/account switch revokes old plan even after switching back',async()=>{
  const {b,events}=setup(),s='profile/a'
  await b.manage(s,'interactionBrowserEnable',true)
  const a=b.admission(s),p=await b.prepare(a,s,'browser_open',{url:'https://example.com'})
  b.reconcile('profile/b');expect(b.view('profile/b').browser.enabled).toBe(true);expect(b.view('profile/b').browser.open).toBe(false)
  await b.manage(s,'interactionBrowserEnable',true)
  await expect(b.prepare(a,s,'browser_open',{url:'https://example.com'})).rejects.toThrow()
  await expect(b.execute(p,{approved:true,scope:s})).rejects.toThrow()
  expect(events).not.toContain('browser-execute')
})
test('Computer Use only after explicit list and selected target, clear and cross-owner isolation',async()=>{
  const {b,events}=setup(),s='profile/a'
  await expect(b.manage(s,'interactionComputerSelect',{targetId:'wnd'})).rejects.toThrow()
  await b.manage(s,'interactionComputerList',null)
  expect(b.view(s).computer.windows).toHaveLength(1);expect(b.view('profile/b').computer.windows).toEqual([])
  await b.manage(s,'interactionComputerSelect',{targetId:'wnd'})
  const a=b.admission(s)
  expect(a.computer).toBe(true)
  const p=await b.prepare(a,s,'computer_click',{ref:'observed-ref'})
  await b.execute(p,{scope:s,approved:true})
  expect(events).toContain('computer-execute')
  const q=await b.prepare(a,s,'computer_observe',{})
  await b.manage(s,'interactionComputerClear',null)
  await expect(b.execute(q,{scope:s,approved:true})).rejects.toThrow()
  expect(b.view(s).computer.enabled).toBe(false)
})
test('scope reset aborts an in-flight approved plan, never approves a new action',async()=>{
  const {b,hold}=setup(),s='profile/a'
  let release;hold(new Promise(r=>release=r))
  await b.manage(s,'interactionBrowserEnable',true)
  const p=await b.prepare(b.admission(s),s,'browser_read',{})
  const work=b.execute(p,{scope:s,approved:true})
  b.reconcile('profile/b');release()
  await expect(work).rejects.toThrow()
})
test('strict schemas reject injected or sensitive control characters',()=>{
  expect(()=>checkInteractionArgs('computer_type',{ref:'id',text:'x\nenter'})).toThrow()
  expect(()=>checkInteractionArgs('computer_click',{ref:'id',approved:true})).toThrow()
  expect(()=>checkInteractionArgs('computer_scroll',{ref:'id',direction:'bottom'})).toThrow()
  expect(()=>checkInteractionArgs('browser_read',{script:'alert(1)'})).toThrow()
  expect(checkInteractionArgs('computer_type',{ref:'id',text:'正常内容'})).toEqual({ref:'id',text:'正常内容'})
})

test('browser takeover/release and visual opt-in create independent browser epochs',async()=>{
  let takeover=false,open=true
  const browser={state:()=>({open,takeover}),reset(){open=false;takeover=false},manual:async(_s,a)=>{if(a==='takeover')takeover=true;if(a==='release')takeover=false},prepare:(_s,n)=>({summary:n}),execute:async()=>({ok:true})}
  const computer={status:()=>({supported:true,selected:true,target:{id:'wnd'}}),clearAll(){},clear(){}}
  const b=new InteractionBroker(browser,computer),s='selected/model-a'
  await b.manage(s,'interactionBrowserEnable',true)
  const before=b.admission(s)
  await expect(b.prepare(before,s,'browser_screenshot',{})).rejects.toThrow()
  await b.manage(s,'interactionBrowserVision',true)
  const a=b.admission(s)
  expect(a.browserVision).toBe(true)
  const plan=await b.prepare(a,s,'browser_screenshot',{})
  await b.manage(s,'interactionBrowser',{action:'takeover'})
  expect(b.admission(s).browser).toBe(false)
  expect(b.valid(a,s,'computer')).toBe(true)
  await expect(b.execute(plan,{approved:true,scope:s})).rejects.toThrow()
  await b.manage(s,'interactionBrowser',{action:'release'})
  expect(b.valid(a,s,'browser')).toBe(false)
  expect(b.admission(s).browser).toBe(true)
  await b.manage(s,'interactionBrowserVision',false)
  expect(b.admission(s).browserVision).toBe(false)
})
test('network callback is scoped, explicitly approved and revoked on manual takeover',async()=>{
  let taken=false,release,ready
  const entered=new Promise(r=>ready=r)
  const browser={state:()=>({open:true,takeover:taken}),reset(){},manual:async(_s,a)=>{if(a==='takeover')taken=true},prepare:()=>({summary:'exact click'}),execute:async(_p,{approveNetwork})=>{
    const allowed=await approveNetwork({method:'POST',url:'https://example.com',body:'test'})
    return {allowed}
  }}
  const computer={status:()=>({supported:true,selected:false}),clearAll(){}}
  const b=new InteractionBroker(browser,computer),s='profile/session'
  await b.manage(s,'interactionBrowserEnable',true)
  const a=b.admission(s),p=await b.prepare(a,s,'browser_click',{ref:'ref'})
  const work=b.execute(p,{approved:true,scope:s,approveNetwork:async(req,{signal})=>{
    expect(req.method).toBe('POST');expect(signal.aborted).toBe(false);ready()
    return new Promise(r=>release=r)
  }})
  await entered;await b.manage(s,'interactionBrowser',{action:'takeover'});release(true)
  await expect(work).rejects.toThrow()
})
test('dynamic browser strict arguments reject forged coordinates and unsupported keys',()=>{
  expect(()=>checkInteractionArgs('browser_click_at',{ref:'r',x:-1,y:2})).toThrow()
  expect(()=>checkInteractionArgs('browser_key',{key:'Control+L'})).toThrow()
  expect(()=>checkInteractionArgs('browser_tab',{action:'arbitrary',tab:'x'})).toThrow()
  expect(()=>checkInteractionArgs('browser_type',{ref:'r',text:'hello',approved:true})).toThrow()
  expect(checkInteractionArgs('browser_select',{ref:'r',option:'o'})).toEqual({ref:'r',option:'o'})
})

test('global explicit deny survives session lease reset and never starts resources',async()=>{
  const {b,events}=setup(),s='profile/a'
  const a=b.admission(s);const p=await b.prepare(a,s,'browser_open',{url:'https://example.org'})
  expect(events).toEqual([])
  b.setPolicy(false)
  expect(b.view(s).browser.allowed).toBe(false);expect(b.admission(s).browser).toBe(false)
  await expect(b.execute(p,{approved:true,scope:s})).rejects.toThrow()
  b.reconcile('profile/b');b.reset()
  expect(b.view('profile/b').browser.enabled).toBe(false)
  expect(b.admission('profile/b').browser).toBe(false)
  await expect(b.prepare(b.admission('profile/b'),'profile/b','browser_open',{url:'https://example.org'})).rejects.toThrow()
  b.setPolicy(true)
  expect(b.admission('profile/b').browser).toBe(true);expect(b.admission('profile/b').browserVision).toBe(false)
  expect(events).not.toContain('browser-execute')
})