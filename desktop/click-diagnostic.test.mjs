import {test,expect} from 'bun:test'
import {createClickDiagnostic,NATIVE_TYPES} from './click-diagnostic-host.mjs'
import {AREAS,EVENTS,GEOMETRY_AREAS,blankCounters,countInto,LIMIT,DURATION_MS,normalizeRendererSample} from './click-diagnostic-schema.mjs'
import {layoutDiagnostic,diagnosticArea} from './click-diagnostic-renderer.mjs'
const sample=(change={})=>({reason:'interval',route:'chat',hidden:false,focused:true,counts:blankCounters(),geometry:null,...change})
const hit={area:'feed',type:'text',inside:true}
const box={rect:[0,8,480,240],displayed:true,visible:true,opacity:'opaque',pointer:'other',inert:false,ariaHidden:false,animations:1,running:1,hits:[hit,hit,hit]}
const geometry={viewport:[1240,824],focus:'composer',modalCount:0,boxes:[box,box,null,null]}
const starter=()=>{
 let t=1000,tick=null,cancelled=0,marks=0,announces=[]
 const main={}
 const guest={webContents:{getURL(){throw Error('must never inspect URL')},private:'C:\\secret\\user-document.docx'},getVisible:()=>true,getBounds:()=>({x:399,y:81,width:641,height:513})}
 const window={webContents:main,contentView:{children:[{webContents:main},guest]},isDestroyed:()=>false,getContentBounds:()=>({x:123,y:456,width:1241,height:821}),isVisible:()=>true,isFocused:()=>false,isMinimized:()=>false}
 const collector=createClickDiagnostic({now:()=>t,window:()=>window,version:'0.32.3',startTimer:f=>{tick=f;return {}},cancelTimer:()=>{cancelled++;tick=null},requestMark:()=>marks++,statusChanged:s=>announces.push(s)})
 return {collector,advance:n=>t+=n,tick:()=>tick?.(),stats:()=>({cancelled,marks,announces})}
}
test('off by default; explicit start, native/renderer counts and guest bounds only; manual stopped export',()=>{
 const {collector:c,advance,tick,stats}=starter()
 c.noteNative('mouseDown');expect(c.receive(sample())).toBe(false);expect(c.exportReport()).toBeNull()
 expect(c.status()).toEqual({active:false,available:false,entries:0,dropped:0,expired:false})
 c.start();expect(c.exportReport()).toBeNull();expect(c.status().active).toBe(true)
 c.noteNative('mouseDown');c.noteNative('mouseWheel');c.noteWindow('resize')
 for(const e of ['password','Text typed SECRET',null,undefined])c.noteNative(e)
 const counts=blankCounters();countInto(counts,'click','feed');countInto(counts,'keydown','composer')
 expect(c.receive(sample({counts}))).toBe(true);advance(5000);tick()
 c.stop();const r=c.exportReport()
 expect(r.version).toBe('0.32.3');expect(r.stopReason).toBe('user');expect(r.rows.length).toBe(4)
 expect(r.rows[0].viewport).toEqual({size:[1240,824],visible:true,focused:false,minimized:false,guestCount:1,guests:[{visible:true,rect:[400,80,640,512]}]})
 expect(r.rows[2].native[NATIVE_TYPES.indexOf('mouseDown')]).toBe(1);expect(r.rows[2].native[NATIVE_TYPES.indexOf('mouseWheel')]).toBe(1)
 expect(r.rows[1].counts[EVENTS.indexOf('click')*AREAS.length+AREAS.indexOf('feed')]).toBe(1)
 expect(JSON.stringify(r)).not.toContain('secret');expect(JSON.stringify(r)).not.toContain('password');expect(JSON.stringify(r)).not.toContain('user-document')
 expect(stats().cancelled).toBe(1);expect(c.receive(sample())).toBe(false);r.rows.length=0;expect(c.exportReport().rows.length).toBe(4)
})
test('strict schema rejects extra strings and properties, sparse arrays, URLs, unbounded values, raw coordinates',()=>{
 expect(normalizeRendererSample(sample({geometry}))).not.toBeNull()
 for(const bad of [
   sample({text:'SECRET'}),sample({path:'D:\\Private'}),sample({key:'a'}),sample({route:'user-id-123'}),
   sample({counts:[...blankCounters().slice(1),-1]}),sample({counts:[...blankCounters().slice(1),1e9]}),
   sample({geometry:{...geometry,sessionId:'real'}}),sample({geometry:{...geometry,viewport:[1241,824]}}),
   sample({geometry:{...geometry,boxes:[{...box,rect:[123,80,640,512]},box,null,null]}}),
   sample({geometry:{...geometry,boxes:[{...box,hits:[{...hit,href:'https://sensitive.invalid'},hit,hit]},box,null,null]}}),
   sample({geometry:{...geometry,boxes:[{...box,opacity:'secret'},box,null,null]}})
 ])expect(normalizeRendererSample(bad)).toBeNull()
 const sparse=blankCounters();delete sparse[0];sparse.secret=1;expect(normalizeRendererSample(sample({counts:sparse}))).toBeNull()
})
test('bounded ring rotates, expires automatically; marks require an actual host marker and limits; new capture is deliberate',()=>{
 const {collector:c,advance,tick,stats}=starter()
 c.start();expect(c.receive(sample({reason:'mark',geometry}))).toBe(false)
 expect(c.receive(sample())).toBe(true);expect(c.receive(sample())).toBe(false)
 expect(c.mark()).toBe(true);expect(c.mark()).toBe(false)
 expect(c.receive(sample({reason:'mark',geometry}))).toBe(true);expect(c.receive(sample({reason:'mark',geometry}))).toBe(false)
 for(let i=0;i<410;i++){advance(5000);tick()}
 expect(c.status().entries).toBe(LIMIT);expect(c.status().dropped).toBeGreaterThan(0)
 advance(DURATION_MS);tick();expect(c.status().active).toBe(false);expect(c.status().expired).toBe(true)
 const report=c.exportReport();expect(report.rows.length).toBe(LIMIT);expect(report.stopReason).toBe('expired');expect(stats().marks).toBe(1);expect(stats().cancelled).toBe(1)
 c.start();expect(c.status().entries).toBe(1);expect(c.exportReport()).toBeNull()
 c.stop('scope-change');expect(c.exportReport()).toBeNull();expect(c.status()).toEqual({active:false,available:false,entries:0,dropped:0,expired:false})
})
test('report lease is invalidated by scope/renderer/quit discard and a new capture',()=>{
 const {collector:c,advance,stats}=starter()
 c.start();advance(2000);expect(c.receive(sample())).toBe(true);c.stop()
 const a=c.exportTicket();expect(c.validExport(a)).toBe(true);expect(a.report.rows.length).toBeGreaterThan(0)
 c.discard();expect(c.validExport(a)).toBe(false);expect(c.exportReport()).toBeNull();expect(c.status().available).toBe(false)
 c.start();expect(c.status().entries).toBe(1);c.stop()
 const b=c.exportTicket();expect(c.validExport(a)).toBe(false);expect(c.validExport(b)).toBe(true)
 c.start();expect(c.validExport(b)).toBe(false);c.stop();const next=c.exportTicket()
 c.stop('renderer-gone');expect(c.validExport(next)).toBe(false);expect(c.exportReport()).toBeNull()
 c.start();c.stop();const q=c.exportTicket();c.stop('quit')
 expect(c.validExport(q)).toBe(false);expect(c.status().available).toBe(false)
 c.start();c.discard();expect(c.receive(sample())).toBe(false);expect(c.status().entries).toBe(0)
 expect(stats().cancelled).toBe(5)
})
test('geometry uses fixed element categories and no text, attributes, href, IDs or pointer coordinates',()=>{
 const secret=()=>{throw Error('private element data was read')}
 const e=(which)=>({
   closest:s=>s===which?selfs[which]:null,matches:s=>s.includes('div'),contains:x=>x===selfs[which],getBoundingClientRect:()=>({x:4,y:8,width:120,height:88}),
   getAnimations:()=>[{playState:'running'},{playState:'paused'}],
   get textContent(){return secret()},get value(){return secret()},get href(){return secret()},get id(){return secret()},get className(){return secret()}
 })
 const selfs={};for(const s of ['main','.feed','.composer','.side'])selfs[s]=e(s)
 const doc={querySelector:s=>selfs[s]||null,querySelectorAll:()=>[],activeElement:selfs['.composer'],elementFromPoint:()=>selfs['.feed']}
 const win={innerWidth:1240,innerHeight:820,getComputedStyle:()=>({visibility:'visible',display:'flex',opacity:'0.78',pointerEvents:'auto'})}
 const data=layoutDiagnostic(doc,win);expect(data.boxes.length).toBe(GEOMETRY_AREAS.length);expect(data.focus).toBe('composer');expect(data.boxes[1].hits.every(h=>h.area==='feed'&&h.inside)).toBe(true);expect(data.boxes[0].opacity).toBe('partial');expect(data.boxes[0].animations).toBe(2);expect(data.boxes[0].running).toBe(1);expect(normalizeRendererSample(sample({geometry:data}))).not.toBeNull();expect(diagnosticArea(null)).toBe('other')
})
