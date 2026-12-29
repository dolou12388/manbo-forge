// Production renderer, preload, main and encrypted archive. Strict fake
// directory returns no credentials and permits no model inference.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({win,db,store,action,update,state,app})=>{
 const phase=process.env.MANBO_V6_TEST_PHASE
 assert.ok(['reasoning-picker','reasoning-picker-reopen'].includes(phase))
 assert.match(path.basename(store),/^manbo-p3-test-/);assert.match(path.resolve(store),/^D:[\\/]/i)
 const verified='fixture-exact-route',unknown='fixture-undeclared-route',key='offline-picker-fixture',key2='offline-picker-alt'
 let catalogue=1,network=0
 global.fetch=async(url,opt)=>{
   const u=new URL(url);assert.equal(u.origin,'https://api.manbo.cloud')
   assert.ok([key,key2].some(k=>opt.headers.Authorization==='Bearer '+k))
   assert.equal(u.pathname,'/v1/models','no inference traffic from effort selection')
   network++
   if(catalogue===403)return Response.json({success:false},{status:403})
   return Response.json({success:true,...(catalogue?{forge_reasoning_catalogue:1}:{}),data:[{id:verified,reasoning_efforts:{chat:['low','high','xhigh'],responses:['medium']}},{id:unknown}]})
 }
 const js=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms)),q=s=>'document.querySelector('+JSON.stringify(s)+')'
 const apply=async(t,v)=>{await action(t,v);update()}
 async function until(fn){for(let i=0;i<160;i++){if(await fn())return;await wait(30)}throw Error('Timed out waiting for UI')}
 const click=async s=>{await until(()=>js('!!'+q(s)+'&&!'+q(s)+'.disabled'));await js(q(s)+'.click()')}
 const btn='#reasoning-effort',open=()=>click(btn),pick=v=>click('[data-effort="'+v+'"]')
 const label=()=>js(q(btn)+'.getAttribute("aria-label")'),choices=()=>js('[...document.querySelectorAll("[data-effort]")].map(e=>e.dataset.effort)')
 const meta=()=>state().reasoningEffort,cmd=v=>({sessionId:db.active,model:db.sessions.find(s=>s.id===db.active).model,protocol:meta().protocol,binding:meta().binding,value:v})
 const marker=store+'-selected.json'
 win.webContents.setBackgroundThrottling(false)
 if(phase==='reasoning-picker-reopen'){
   assert.equal(db.active,JSON.parse(fs.readFileSync(marker)).active)
   await until(()=>js('!!'+q(btn)));assert.equal(await label(),'思考强度：极高')
   assert.equal(meta().selection,'xhigh');assert.equal(network,0)
   console.log('EFFORT REOPEN OK');app.quit();return
 }
 await apply('login',key);await apply('model',verified)
 await open();assert.deepEqual(await choices(),['default','low','high','xhigh']);await pick('xhigh')
 await until(async()=>await label()==='思考强度：极高')
 const old=cmd('high'),id=db.active
 await open();await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))')
 await until(()=>js('document.activeElement.id==="reasoning-effort"'))
 await apply('model',unknown);await open()
 assert.deepEqual(await choices(),['default','none','minimal','low','medium','high','xhigh']);assert.match(await js(q('.effort-menu')+'.innerText'),/网关转换/)
 await pick('medium');await until(async()=>await label()==='思考强度：中')
 await assert.rejects(action('reasoningEffort',old))
 await apply('model',verified);await until(async()=>await label()==='思考强度：极高')
 await apply('newChat');await apply('model',verified);assert.equal(meta().selection,'default');await assert.rejects(action('reasoningEffort',old))
 await apply('select',id);assert.equal(meta().selection,'xhigh')
 await apply('logout');await apply('login',key2);await apply('model',verified);assert.equal(meta().selection,'default')
 await assert.rejects(action('reasoningEffort',old));await apply('logout');await apply('login',key);await apply('select',id);assert.equal(meta().selection,'xhigh')
 catalogue=0;await apply('refresh');assert.equal(meta().unavailable,true)
 await assert.rejects(action('send','Synthetic stale route; must never reach a model.'),/目录声明已变化/)
 await open();await pick('xhigh');await until(()=>!meta().unavailable)
 catalogue=1;await apply('refresh');assert.equal(meta().unavailable,false)
 catalogue=403;await assert.rejects(action('refresh'));assert.equal(meta().unavailable,true)
 catalogue=1;await apply('refresh');assert.equal(meta().unavailable,false)
 for(const w of [1240,790]){
   win.setSize(w,820);await wait(90)
   const fit=await js('(()=>{const m=document.getElementById("model").getBoundingClientRect(),r=document.getElementById("reasoning-effort").getBoundingClientRect(),send=document.getElementById("send").getBoundingClientRect();return m.right<=r.left+1&&r.right<=send.left+1&&r.width>15&&send.right<=innerWidth})()')
   assert.ok(fit,'controls fit '+w)
 }
 await until(async()=>await label()==='思考强度：极高')
 fs.writeFileSync(marker,JSON.stringify({active:id}),{flag:'wx'})
 console.log('EFFORT PICKER OK; real renderer, isolated storage, no inference');app.quit()
}
