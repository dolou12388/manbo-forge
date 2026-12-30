/** Diagnostic wire schema contains only normalized layout/state and event counts. */
export const AREAS=Object.freeze(['side','feed','composer','header','main','modal','browser','other'])
export const EVENTS=Object.freeze(['pointerdown','pointerup','click','wheel','keydown','focusin'])
export const REASONS=Object.freeze(['start','interval','route','resize','visibility','focus','mark','stop'])
export const ROUTES=Object.freeze(['chat','new','library','settings','tasks','other'])
export const HIT_TYPES=Object.freeze(['button','input','text','group','other','none'])
export const GEOMETRY_AREAS=Object.freeze(['main','feed','composer','side'])
export const LIMIT=360,DURATION_MS=2*60*60*1000,INTERVAL_MS=5000,MIN_SAMPLE_MS=1000
const BOUNDS=16384,COUNTER_MAX=65535
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype
const keys=(v,n)=>plain(v)&&Object.keys(v).length===n.length&&n.every(k=>Object.hasOwn(v,k))
const bool=v=>typeof v==='boolean'
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const one=(v,values)=>typeof v==='string'&&values.includes(v)
const fixed=(v,n,p)=>Array.isArray(v)&&v.length===n&&Object.keys(v).length===n&&Array.from({length:n},(_,i)=>i).every(i=>Object.hasOwn(v,i)&&p(v[i],i))
const rect=v=>fixed(v,4,(x,i)=>integer(x,i<2?-BOUNDS:0,BOUNDS)&&x%8===0)
const size=v=>fixed(v,2,x=>integer(x,0,BOUNDS)&&x%8===0)
export const boundedDimension=(n,position=false)=>Number.isFinite(n)?Math.max(position?-BOUNDS:0,Math.min(BOUNDS,Math.round(n/8)*8)):0
export const boundedRect=r=>[boundedDimension(r.x,true),boundedDimension(r.y,true),boundedDimension(r.width),boundedDimension(r.height)]
export const boundedCount=n=>Math.max(0,Math.min(COUNTER_MAX,Number.isSafeInteger(n)?n:0))
export function blankCounters(){return Array(AREAS.length*EVENTS.length).fill(0)}
export function countInto(counts,event,area){const i=EVENTS.indexOf(event),j=AREAS.indexOf(area);if(i>=0&&j>=0)counts[i*AREAS.length+j]=boundedCount((counts[i*AREAS.length+j]||0)+1)}
function validHit(v){return keys(v,['area','type','inside'])&&one(v.area,AREAS)&&one(v.type,HIT_TYPES)&&bool(v.inside)}
function validBox(v){
  if(v===null)return true
  return keys(v,['rect','displayed','visible','opacity','pointer','inert','ariaHidden','animations','running','hits'])&&rect(v.rect)&&bool(v.displayed)&&bool(v.visible)&&one(v.opacity,['zero','partial','opaque'])&&one(v.pointer,['none','other'])&&bool(v.inert)&&bool(v.ariaHidden)&&integer(v.animations,0,32)&&integer(v.running,0,v.animations)&&fixed(v.hits,3,validHit)
}
function validGeometry(v){
  return v===null||keys(v,['viewport','focus','modalCount','boxes'])&&size(v.viewport)&&one(v.focus,AREAS)&&integer(v.modalCount,0,16)&&fixed(v.boxes,GEOMETRY_AREAS.length,validBox)
}
// Reject extra keys, strings outside enums, arbitrary coordinates, URLs,
// raw DOM/HTML, typed text and sparse/malformed arrays. The return value is
// always rebuilt from checked primitive values: no raw IPC object is stored.
export function normalizeRendererSample(v){
  if(!keys(v,['reason','route','hidden','focused','counts','geometry'])||!one(v.reason,REASONS)||!one(v.route,ROUTES)||!bool(v.hidden)||!bool(v.focused)||!fixed(v.counts,AREAS.length*EVENTS.length,n=>integer(n,0,COUNTER_MAX))||!validGeometry(v.geometry))return null
  const g=v.geometry
  const geometry=g&&{viewport:[...g.viewport],focus:g.focus,modalCount:g.modalCount,boxes:g.boxes.map(b=>b&&{rect:[...b.rect],displayed:b.displayed,visible:b.visible,opacity:b.opacity,pointer:b.pointer,inert:b.inert,ariaHidden:b.ariaHidden,animations:b.animations,running:b.running,hits:b.hits.map(h=>({area:h.area,type:h.type,inside:h.inside}))})}
  return {reason:v.reason,route:v.route,hidden:v.hidden,focused:v.focused,counts:[...v.counts],geometry}
}
