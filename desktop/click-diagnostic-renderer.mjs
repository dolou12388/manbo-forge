import {AREAS,EVENTS,GEOMETRY_AREAS,INTERVAL_MS,MIN_SAMPLE_MS,blankCounters,countInto,boundedCount,boundedRect,boundedDimension} from './click-diagnostic-schema.mjs'

// Classify only fixed application regions. Never inspect textContent, values,
// href, id, filenames, arbitrary class names, mouse coordinates or key codes.
export function diagnosticArea(el){
  if(!el||typeof el.closest!=='function')return 'other'
  for(const [area,selector] of [['modal','dialog[open], .shade'],['side','.side'],['browser','.ix-dock,.af-dock'],['feed','.feed'],['composer','.composer'],['header','.main-header'],['main','main']])
    if(el.closest(selector))return area
  return 'other'
}
function targetType(el){
  if(!el)return 'none'
  if(el.closest?.('button,summary'))return 'button'
  if(el.closest?.('input,textarea,select,[contenteditable=true]'))return 'input'
  if(el.closest?.('p,h1,h2,h3,h4,pre,code,li'))return 'text'
  if(el.matches?.('div,main,section,article,header,footer,aside,body,html'))return 'group'
  return 'other'
}
function route(doc){
  if(doc.querySelector('dialog.preferences[open]'))return 'settings'
  if(doc.querySelector('dialog.tasks-dialog[open]'))return 'tasks'
  if(doc.querySelector('main.new-conversation'))return 'new'
  if(doc.querySelector('main.reading-conversation'))return 'chat'
  if(doc.querySelector('main.show-library'))return 'library'
  return 'other'
}
const SELECTORS=['main','.feed','.composer','.side']
/** Only explicit marks and natural UI transitions sample layout. Heartbeats
 * never call getBoundingClientRect, computed style or elementFromPoint. A
 * marked sample may trigger browser layout; the passive counters precede it. */
export function layoutDiagnostic(doc,win){
  const boxes=SELECTORS.map(selector=>{
    const el=doc.querySelector(selector)
    if(!el)return null
    const r=el.getBoundingClientRect(),c=win.getComputedStyle(el),a=el.getAnimations?.()||[]
    const opacity=Number(c.opacity)
    const hits=[.15,.5,.85].map(k=>{
      const x=r.x+r.width*.5,y=r.y+r.height*k
      const hit=r.width>0&&r.height>0&&x>=0&&y>=0&&x<win.innerWidth&&y<win.innerHeight?doc.elementFromPoint(x,y):null
      return {area:diagnosticArea(hit),type:targetType(hit),inside:!!hit&&el.contains(hit)}
    })
    return {rect:boundedRect(r),displayed:c.display!=='none',visible:c.visibility==='visible',opacity:opacity===0?'zero':opacity>0&&opacity<1?'partial':'opaque',pointer:c.pointerEvents==='none'?'none':'other',inert:!!(el.inert||el.closest('[inert]')),ariaHidden:!!el.closest('[aria-hidden=true]'),animations:Math.min(32,a.length),running:Math.min(32,a.filter(x=>x.playState==='running').length),hits}
  })
  return {viewport:[boundedDimension(win.innerWidth),boundedDimension(win.innerHeight)],focus:diagnosticArea(doc.activeElement),modalCount:Math.min(16,doc.querySelectorAll('dialog[open]').length),boxes}
}
let installed
export async function flushClickDiagnosticBeforeStop(){await installed?.flush('stop')}
/** Lifecycle is tied to the trusted Desktop mount, with zero listeners/timer
 * until a user starts capture. No effect touches focus, scrolling or layout. */
export function installClickDiagnostic(bridge,scope,doc=document,win=window){
  if(!bridge||typeof scope!=='string'||!scope)return null
  let active=false,closed=false,last=-Infinity,pending=null,interval=null,sent=false,queue=null
  let counts=blankCounters()
  const priority={interval:0,focus:1,route:2,resize:3,visibility:3,start:3,stop:4,mark:5}
  const event=e=>{if(active&&EVENTS.includes(e.type))countInto(counts,e.type,diagnosticArea(e.target))}
  const focus=()=>schedule('focus'),resize=()=>schedule('resize'),visibility=()=>schedule('visibility')
  const listeners=(enable)=>{
    const method=enable?'addEventListener':'removeEventListener'
    for(const e of EVENTS)enable?doc.addEventListener(e,event,{capture:true,passive:true}):doc.removeEventListener(e,event,true)
    win[method]('focus',focus,true);win[method]('blur',focus,true);win[method]('resize',resize,true)
    doc[method]('visibilitychange',visibility,true)
  }
  function choose(reason){if(queue===null||priority[reason]>priority[queue])queue=reason}
  function schedule(reason){
    if(!active||closed)return
    choose(reason)
    if(pending!==null||sent)return
    pending=win.setTimeout(()=>{pending=null;const why=queue||'interval';queue=null;void flush(why)},Math.max(0,MIN_SAMPLE_MS-(Date.now()-last)))
  }
  async function flush(reason){
    if(!active||closed)return false
    if(sent){choose(reason);return false}
    if(Date.now()-last<MIN_SAMPLE_MS&&reason!=='mark'&&reason!=='stop'){schedule(reason);return false}
    if(pending!==null){win.clearTimeout(pending);pending=null}
    if(queue!==null&&priority[queue]>priority[reason])reason=queue
    queue=null;last=Date.now();sent=true
    const consumed=counts;counts=blankCounters()
    let delivered=false
    try{
      const geometry=['start','resize','mark'].includes(reason)?layoutDiagnostic(doc,win):null
      delivered=(await bridge.sample(scope,{reason,route:route(doc),hidden:!!doc.hidden,focused:!!doc.hasFocus(),counts:consumed,geometry}))===true
    }catch{}
    finally{
      if(active&&!delivered)for(let i=0;i<counts.length;i++)counts[i]=boundedCount(counts[i]+consumed[i])
      sent=false
      if(active&&queue==='mark'){queue=null;void flush('mark')}else if(active&&queue!==null)schedule(queue)
    }
    return delivered
  }
  let revision=0
  function apply(status){revision++;if(closed)return;const enabled=status?.active===true;if(enabled===active)return
    active=enabled
    if(enabled){counts=blankCounters();last=-Infinity;listeners(true);interval=win.setInterval(()=>schedule('interval'),INTERVAL_MS);schedule('start')}
    else{listeners(false);if(interval!==null)win.clearInterval(interval);interval=null;if(pending!==null)win.clearTimeout(pending);pending=null;queue=null;counts=blankCounters()}
  }
  const unsub=bridge.subscribe(s=>{if(s?.scope===scope)apply(s)}),unmark=bridge.onMark(s=>{if(s===scope)void flush('mark')})
  const before=revision
  void bridge.status(scope).then(s=>{if(revision===before&&s?.scope===scope)apply(s)}).catch(()=>{})
  const self={route:()=>schedule('route'),flush,close(){if(closed)return;apply({active:false});closed=true;unsub?.();unmark?.();if(installed===self)installed=null}}
  installed=self;return self
}
