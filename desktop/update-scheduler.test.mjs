import {test,expect} from 'bun:test'
import {createUpdateScheduler,UPDATE_CHECK_INTERVAL,UPDATE_ONLINE_POLL} from './update-scheduler.mjs'
import {updateBadge} from './update-badge.mjs'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const flush=async()=>{for(let i=0;i<5;i++)await Promise.resolve()}
function clock(){
 let time=0,id=0
 const pending=new Map()
 const timer=(fn,delay,repeat)=>{const n=++id;pending.set(n,{fn,at:time+delay,repeat});return n}
 const clear=n=>pending.delete(n)
 const timers={setTimeout:(fn,ms)=>timer(fn,ms,0),clearTimeout:clear,setInterval:(fn,ms)=>timer(fn,ms,ms),clearInterval:clear}
 async function advance(ms){
  const end=time+ms
  while(true){
   const next=[...pending.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0]
   if(!next)break
   const [n,v]=next;time=v.at
   if(v.repeat)pending.set(n,{...v,at:time+v.repeat});else pending.delete(n)
   v.fn();await flush()
  }
  time=end;await flush()
 }
 return {now:()=>time,timers,advance,count:()=>pending.size}
}
function runtime(outcomes=[]){
 let status='idle',calls=0
 return {get calls(){return calls},view:()=>({status,checkingAllowed:['idle','current','available','ready','error'].includes(status)}),set:s=>status=s,
  async check(){calls++;status='checking';await Promise.resolve();status=outcomes.shift()||'current'},download(){throw Error('automatic download forbidden')},install(){throw Error('automatic install forbidden')}}
}
test('startup nonblocking and exact real defaults simulated; 30 min checks, skip ready/download/install',async()=>{
 const c=clock(),u=runtime(['available','current','current']),s=createUpdateScheduler({updates:u,enabled:true,...c})
 expect(UPDATE_CHECK_INTERVAL).toBe(1800000);expect(UPDATE_ONLINE_POLL).toBe(15000)
 expect(s.start()).toBe(true);expect(s.start()).toBe(false);expect(u.calls).toBe(0)
 await c.advance(0);expect(u.calls).toBe(1);expect(u.view().status).toBe('available')
 await c.advance(UPDATE_CHECK_INTERVAL-1);expect(u.calls).toBe(1)
 await c.advance(1);expect(u.calls).toBe(2)
 for(const status of ['ready','downloading','installing']){u.set(status);await c.advance(UPDATE_CHECK_INTERVAL);expect(u.calls).toBe(2)}
 u.set('current');await c.advance(UPDATE_CHECK_INTERVAL);expect(u.calls).toBe(3)
 s.stop();expect(c.count()).toBe(0);await c.advance(UPDATE_CHECK_INTERVAL*5);expect(u.calls).toBe(3)
})
test('disabled, uncertified and isolated fixture schedules create no timer/check',async()=>{
 for(const reason of ['dev','fixture','disabled']){
  const c=clock(),u=runtime();if(reason==='disabled')u.set('disabled')
  const s=createUpdateScheduler({updates:u,enabled:reason==='disabled',...c})
  expect(s.start()).toBe(false);s.resume();await c.advance(6000000)
  expect(c.count()).toBe(0);expect(u.calls).toBe(0)
 }
})
test('offline start, real OS-online transition and resume coalesce after debounce; no simultaneous checks',async()=>{
 const c=clock();let online=false,release,calls=0,status='idle'
 const u={view:()=>({status,checkingAllowed:status!=='checking'}),check(){calls++;status='checking';return new Promise(r=>{release=()=>{status='current';r()}})}}
 const s=createUpdateScheduler({updates:u,enabled:true,online:()=>online,...c})
 s.start();await c.advance(15000);expect(calls).toBe(0)
 online=true;await c.advance(15000);s.resume();s.resume()
 await c.advance(4999);expect(calls).toBe(0)
 await c.advance(1);expect(calls).toBe(1)
 const manual=s.manualCheck();expect(calls).toBe(1)
 s.resume();await c.advance(UPDATE_CHECK_INTERVAL);expect(calls).toBe(1)
 release();await manual;await flush()
 online=false;await c.advance(30000);expect(calls).toBe(1)
 online=true;await c.advance(15000);await c.advance(5000);expect(calls).toBe(2)
 s.stop();release();await flush();expect(c.count()).toBe(0);await c.advance(1800000);expect(calls).toBe(2)
})
test('failed automatic checks back off, manual user check remains available; closing removes pending triggers',async()=>{
 const c=clock(),u=runtime(['error','error','current','error']),s=createUpdateScheduler({updates:u,enabled:true,...c})
 s.start();await c.advance(0);expect(u.calls).toBe(1)
 await c.advance(5*60000-1);expect(u.calls).toBe(1);await c.advance(1);expect(u.calls).toBe(2)
 s.resume();await c.advance(10*60000-1);expect(u.calls).toBe(2)
 await s.manualCheck();expect(u.calls).toBe(3);await c.advance(1);expect(u.calls).toBe(3)
 s.resume();await c.advance(59998);expect(u.calls).toBe(3);await c.advance(1);expect(u.calls).toBe(4)
 s.resume();s.stop();await c.advance(1800000);expect(u.calls).toBe(4);expect(c.count()).toBe(0)
})
test('real interval and network-state poll run automatically with short fixture timing, cleanup stops work',async()=>{
 const u=runtime(),config={intervalMs:90,pollMs:8,debounceMs:12,minGapMs:5,failureBaseMs:15,failureMaxMs:90}
 let online=false
 const s=createUpdateScheduler({updates:u,enabled:true,online:()=>online,...config})
 s.start();await wait(20);expect(u.calls).toBe(0)
 online=true;s.resume();s.resume()
 for(let i=0;i<60&&u.calls<2;i++)await wait(5)
 expect(u.calls).toBeGreaterThanOrEqual(2)
 s.stop();const count=u.calls;await wait(140);expect(u.calls).toBe(count)
})
test('account badge admits only verified newer strict release; correct progress and ready labels',()=>{
 const base={status:'available',version:'0.22.3',currentVersion:'0.22.2',trustMode:'ed25519'}
 expect(updateBadge(base)).toMatchObject({status:'available',label:'v0.22.3'})
 expect(updateBadge({...base,status:'downloading',progress:43.8}).label).toBe('44%')
 expect(updateBadge({...base,status:'ready',trustMode:'authenticode'}).label).toBe('待安装')
 for(const status of ['idle','current','error','checking','disabled','installing'])expect(updateBadge({...base,status})).toBeNull()
 for(const version of ['0.22.2','0.22.1','v0.22.3','0.22.3-preview','not-version',null])expect(updateBadge({...base,version})).toBeNull()
 expect(updateBadge({...base,trustMode:'disabled'})).toBeNull()
 expect(updateBadge({...base,currentVersion:'unknown'})).toBeNull()
})
