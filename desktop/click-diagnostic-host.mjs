import {AREAS,EVENTS,GEOMETRY_AREAS,LIMIT,DURATION_MS,INTERVAL_MS,MIN_SAMPLE_MS,boundedDimension,boundedRect,boundedCount,normalizeRendererSample} from './click-diagnostic-schema.mjs'
export const NATIVE_TYPES=Object.freeze(['mouseDown','mouseUp','mouseWheel','keyDown','keyUp'])
export const WINDOW_EVENTS=Object.freeze(['focus','blur','resize','show','hide','minimize','restore'])
const STOP_REASONS=['user','expired']
function normalizeHostWindow(win){
  if(!win||win.isDestroyed())return null
  const b=win.getContentBounds()
  // Native child bounds are relative to the window, not a physical desktop
  // location. Never read webContents URL/title, session, or account.
  const children=win.contentView?.children||[]
  const guests=children.filter(v=>v.webContents&&v.webContents!==win.webContents)
  return {size:[boundedDimension(b.width),boundedDimension(b.height)],visible:!!win.isVisible(),focused:!!win.isFocused(),minimized:!!win.isMinimized(),guestCount:Math.min(32,guests.length),guests:guests.slice(0,8).map(v=>({visible:!!v.getVisible(),rect:boundedRect(v.getBounds())}))}
}
export function createClickDiagnostic({now=()=>Date.now(),window=()=>null,statusChanged=()=>{},requestMark=()=>{},startTimer=f=>setInterval(f,INTERVAL_MS),cancelTimer=t=>clearInterval(t),version='unknown'}={}){
 let started=null,stopped=null,stopReason=null,active=false,rows=[],dropped=0,lastSample=-Infinity,previousMark=-Infinity,markPendingUntil=-Infinity,timer=null,revision=0
 let counts=Array(NATIVE_TYPES.length).fill(0),windowEvents=Array(WINDOW_EVENTS.length).fill(0)
 const status=()=>({active,available:started!==null,entries:rows.length,dropped,expired:stopReason==='expired'})
 const announce=()=>{try{statusChanged(status())}catch{}}
 function append(record){
   if(rows.length===LIMIT){rows.shift();dropped++}
   rows.push({elapsedMs:Math.max(0,Math.min(DURATION_MS+INTERVAL_MS,now()-started)),...record})
 }
 function host(reason){
   let viewport=null
   try{viewport=normalizeHostWindow(window())}catch{}
   append({kind:'host',reason,native:[...counts],windowEvents:[...windowEvents],viewport})
   counts.fill(0);windowEvents.fill(0)
 }
 function discard(){
   revision++;active=false;started=null;stopped=null;stopReason=null;rows=[];dropped=0;lastSample=-Infinity;previousMark=-Infinity;markPendingUntil=-Infinity;counts.fill(0);windowEvents.fill(0)
   if(timer!==null){cancelTimer(timer);timer=null}
   announce();return status()
 }
 function stop(reason='user'){
   if(['scope-change','renderer-gone','quit'].includes(reason))return discard()
   if(!active)return status()
   const why=STOP_REASONS.includes(reason)?reason:'user'
   host('stop');active=false;stopped=now();stopReason=why
   if(timer!==null){cancelTimer(timer);timer=null}
   announce();return status()
 }
 function validActive(){if(active&&now()-started>=DURATION_MS)stop('expired');return active}
 const tick=()=>{if(validActive())host('interval')}
 function start(){
   if(validActive())return status()
   // User explicitly chose a new capture; previous unsaved memory is replaced.
   revision++;started=now();stopped=null;stopReason=null;rows=[];dropped=0;lastSample=-Infinity;previousMark=-Infinity;markPendingUntil=-Infinity;counts.fill(0);windowEvents.fill(0);active=true;host('start')
   timer=startTimer(tick);timer?.unref?.();announce();return status()
 }
 function noteNative(type){if(!active)return;const i=NATIVE_TYPES.indexOf(type);if(i>=0&&validActive())counts[i]=boundedCount(counts[i]+1)}
 function noteWindow(type){if(!active)return;const i=WINDOW_EVENTS.indexOf(type);if(i>=0&&validActive())windowEvents[i]=boundedCount(windowEvents[i]+1)}
 function receive(data){
   if(!validActive())return false
   const sample=normalizeRendererSample(data)
   if(!sample)return false
   // An immediate renderer layout sample is accepted only after an actual
   // host marker. This preserves pre-resize evidence and bounds the mark rate.
   if(sample.reason==='mark'){
     if(now()>markPendingUntil)return false
     markPendingUntil=-Infinity
   }else if(now()-lastSample<(sample.reason==='stop'?250:MIN_SAMPLE_MS))return false
   lastSample=now()
   append({kind:'renderer',...sample});return true
 }
 function mark(){
   if(!validActive()||now()-previousMark<1000)return false
   previousMark=now();markPendingUntil=previousMark+3000;host('mark');try{requestMark()}catch{}return true
 }
 function exportReport(){
   if(active||started===null)return null
   return {schema:'forge-click-diagnostic-v1',version:/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)?version:'unknown',startedAt:new Date(started).toISOString(),stoppedAt:new Date(stopped).toISOString(),stopReason,limit:LIMIT,dropped,nativeEvents:[...NATIVE_TYPES],windowEvents:[...WINDOW_EVENTS],rendererEvents:[...EVENTS],areas:[...AREAS],geometryAreas:[...GEOMETRY_AREAS],rows:structuredClone(rows)}
 }
 function exportTicket(){const report=exportReport();return report?{revision,report}:null}
 function validExport(ticket){return !!ticket&&!active&&started!==null&&ticket.revision===revision}
 return {status,start,stop,discard,receive,noteNative,noteWindow,mark,exportReport,exportTicket,validExport}
}
