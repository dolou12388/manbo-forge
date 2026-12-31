import {startRunEvents,runEventsSince} from './run-events.mjs'
import {keyProfile,normalizeStore} from './runtime-state.mjs'
import {randomUUID} from 'node:crypto'
import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {sessionArchive} from './session-archive.mjs'

// Fake seal for deterministic fault injection only; real DPAPI is exercised in
// verify-session-archive.cjs. Never open a configured or installed profile.
const big='block-A'.repeat(310000)
const store=()=>({schemaVersion:5,key:'fixture-key',models:[],sessions:[{id:'s',messages:[{role:'user',text:big},{role:'assistant',text:'old'}]}],profiles:{},profile:'owner-A',active:'s'})
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'forge-page-unit-')),record=path.join(dir,'sessions.dat'),parts=record+'.parts'
 const gate={fail:null,reads:0,writes:0,bytes:0}
 const seal={async encryptStringAsync(raw){if(gate.fail?.(raw))throw Error('injected');gate.writes++;gate.bytes+=raw.length;return Buffer.from('fake:'+raw)},
 async decryptStringAsync(bytes){gate.reads++;if(!bytes.toString().startsWith('fake:'))throw Error('seal');return {result:bytes.toString().slice(5)}}}
 const open=()=>sessionArchive({record,safeStorage:seal})
 const write=async(a,s)=>a.commit(a.capture(s),true)
 return {dir,record,parts,gate,seal,open,write,list:()=>fs.readdirSync(parts).sort(),close:()=>fs.rmSync(dir,{recursive:true,force:true})}
}
test('legacy -> paged is atomic, compacts only changed history, new plaintext fails closed in legacy reader',async()=>{
 const f=fixture();try{
 const a=f.open();expect(await a.read()).toBeNull()
 const db=store(),small={...db,sessions:[]}
 await f.write(a,small);const old=fs.readFileSync(f.record)
 expect(JSON.parse((await f.seal.decryptStringAsync(old)).result)).toEqual(small)
 f.gate.fail=s=>s.startsWith('Manbo.SessionPages')
 await expect(f.write(a,db)).rejects.toThrow()
 expect(fs.readFileSync(f.record)).toEqual(old);expect(await f.open().read()).toEqual(small)
 f.gate.fail=null;await f.write(a,db);const ids=f.list(),head=fs.readFileSync(f.record)
 expect(()=>JSON.parse(head.toString().slice(5))).toThrow()
 f.gate.bytes=0;f.gate.writes=0
 db.sessions[0].messages[1].text+=' new';await f.write(a,db)
 expect(f.list()).toEqual(ids);expect(f.gate.writes).toBe(1);expect(f.gate.bytes).toBeLessThan(12000)
 const b=f.open(),recovered=await b.read()
 expect(recovered).toEqual(db);db.sessions[0].messages[1].text='later';recovered.sessions[0].messages[1].text='later'
 f.gate.writes=0;await f.write(b,recovered);expect(f.gate.writes).toBe(1);expect(await f.open().read()).toEqual(db)
 }finally{f.close()}
})
test('admission snapshots are immutable through queued commits, branch saves and owner switches',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store();await f.write(a,db)
 const msg=db.sessions[0].messages[1]
 msg.status='awaiting';const first=a.capture(db)
 msg.status='executing';const second=a.capture(db)
 msg.status='unknown';const third=a.capture(db)
 await a.commit(first,true);expect((await f.open().read()).sessions[0].messages[1].status).toBe('awaiting')
 await a.commit(second,true);expect((await f.open().read()).sessions[0].messages[1].status).toBe('executing')
 await a.commit(third,true);expect((await f.open().read()).sessions[0].messages[1].status).toBe('unknown')
 const candidate={...db,active:'new',sessions:[...db.sessions,{id:'new',messages:[]}]}
 await f.write(a,candidate);expect((await f.open().read()).active).toBe('new')
 const previousIds=f.list()
 db.profiles['owner-A']={sessions:db.sessions,active:'s'}
 db.profile='owner-B';db.active='s';db.sessions=[{id:'s',messages:[{role:'user',text:'B only'}]}]
 await f.write(a,db);const back=await f.open().read()
 expect(back.sessions[0].messages[0].text).toBe('B only');expect(back.profiles['owner-A'].sessions[0].messages[0].text).toBe(big)
 delete db.profiles['owner-A'];await f.write(a,db);expect(f.list().length).toBe(0)
 expect(previousIds.length).toBeGreaterThan(0)
 }finally{f.close()}
})
test('one in-place edit in large transcript rewrites bounded pages, including native mirror and wrong/corrupt/missing part rejects',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store(),s=db.sessions[0]
 s.messages=Array.from({length:720},(_,i)=>({role:i%2?'assistant':'user',text:('text'+i).repeat(330)}))
 s.native={data:{messages:structuredClone(s.messages)}}
 await f.write(a,db)
 const ids=new Set(f.list());f.gate.bytes=0
 s.messages[382].text+='edit';s.native.data.messages[382].text+='edit'
 await f.write(a,db);const added=f.list().filter(id=>!ids.has(id))
 expect(added.length).toBe(2);expect(f.gate.bytes).toBeLessThan(128*1024)
 expect((await f.open().read()).sessions[0].messages[382].text).toBe(s.messages[382].text)
 const [p,q]=added.map(id=>path.join(f.parts,id)),original=fs.readFileSync(p)
 fs.copyFileSync(q,p);await expect(f.open().read()).rejects.toThrow()
 fs.writeFileSync(p,original);fs.unlinkSync(q);const before=f.list()
 await expect(f.open().read()).rejects.toThrow();expect(f.list()).toEqual(before)
 }finally{f.close()}
})
test('interrupted page/head failure never publishes partial transaction, next write and orphan sweep succeed',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store();await f.write(a,db)
 const ids=f.list(),old=fs.readFileSync(f.record)
 db.sessions[0].messages[0].text+='more'.repeat(50000)
 let once=0;f.gate.fail=s=>s.startsWith('[')&&++once===2
 await expect(f.write(a,db)).rejects.toThrow();expect(fs.readFileSync(f.record)).toEqual(old);expect(f.list()).toEqual(ids)
 f.gate.fail=s=>s.startsWith('Manbo.SessionPages')
 await expect(f.write(a,db)).rejects.toThrow();expect(fs.readFileSync(f.record)).toEqual(old);expect(f.list()).toEqual(ids)
 f.gate.fail=null;await f.write(a,db)
 const stray='a'.repeat(32)+'.bin',other='unrelated.txt';fs.writeFileSync(path.join(f.parts,stray),'fake:'+JSON.stringify([stray.slice(0,-4),'orphan']));fs.writeFileSync(path.join(f.parts,other),'not owned')
 expect(await f.open().read()).toEqual(db)
 expect(f.list()).not.toContain(stray);expect(f.list()).toContain(other)
 }finally{f.close()}
})
test('JSON capture matches legacy coercions, dangerous property names, key insertions/deletions and page boundaries',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store(),row=db.sessions[0];row.misc=JSON.parse('{"__proto__":{"test":2},"constructor":"x","x":1,"y":2}')
 row.misc.u=undefined;row.extra=[Infinity,undefined,-Infinity,new Date('2000-01-01T00:00:00Z'),null]
 for(let i=0;i<6;i++){
  if(i===1){delete row.misc.x;row.misc.y=null}
  if(i===2){delete row.misc.__proto__;row.extra.pop();row.extra.length=9}
  if(i===3){row.misc.z={nested:[1,2]};row.extra.splice(1,3)}
  if(i===4){row.misc.z.nested.unshift(3);delete row.extra[0]}
  if(i===5){row.misc={other:'abc'};row.extra=[];row.messages[0].text='x\ud83d'.repeat(1200000)}
  await f.write(a,db)
  expect(await f.open().read()).toEqual(JSON.parse(JSON.stringify(db)))
 }
 }finally{f.close()}
})


test('no head with staged pages, wrong version, or corrupt head does not initialize empty or purge records',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store();await f.write(a,db);const ids=f.list()
 const old=fs.readFileSync(f.record);fs.unlinkSync(f.record)
 await expect(f.open().read()).rejects.toThrow();expect(f.list()).toEqual(ids)
 fs.writeFileSync(f.record,'fake:Manbo.SessionPages/99\n[]');await expect(f.open().read()).rejects.toThrow();expect(f.list()).toEqual(ids)
 fs.writeFileSync(f.record,old);expect(await f.open().read()).toEqual(db)
 }finally{f.close()}
})
test('read-only receipts never sweep, never save; refusal at pointer leaves last commit intact',async()=>{
 const f=fixture();try{
 const a=f.open();await a.read();const db=store();await f.write(a,db)
 const id='b'.repeat(32),orphan=path.join(f.parts,id+'.bin');fs.writeFileSync(orphan,'fake:'+JSON.stringify([id,'orphan']))
 const b=sessionArchive({record:f.record,safeStorage:f.seal,readOnly:true})
 expect(await b.read()).toEqual(db);expect(fs.existsSync(orphan)).toBe(true);expect(()=>b.capture(db)).toThrow()
 const saved=f.list();fs.mkdirSync(f.record+'.tmp')
 db.sessions[0].messages[0].text+='a'.repeat(221000);await expect(f.write(a,db)).rejects.toThrow()
 expect(f.list()).toEqual(saved);fs.rmdirSync(f.record+'.tmp')
 expect((await f.open().read()).sessions[0].messages[0].text).toBe(big)
 }finally{f.close()}
})

test('member upgrade backs up complete encrypted pages, rejects downgrade, survives failed head commit',async()=>{
 const f=fixture()
 try{
   const initial=store(),a=f.open()
   await a.read();await f.write(a,initial)
   const next={...initial,agentHomes:[{id:'A'}]}
   f.gate.fail=raw=>raw.startsWith('Manbo.SessionPages/2')
   await expect(f.write(a,next)).rejects.toThrow()
   f.gate.fail=null
   expect(await f.open().read()).toEqual(initial)
   await f.write(a,next)
   const reopened=f.open()
   expect(await reopened.read()).toEqual(next)
   await expect(f.write(reopened,initial)).rejects.toThrow()
   const raw=(await f.seal.decryptStringAsync(fs.readFileSync(f.record))).result
   expect(raw.startsWith('Manbo.SessionPages/1')).toBe(false)
   expect(()=>JSON.parse(raw)).toThrow()
   for(const name of fs.readdirSync(f.dir).filter(n=>n.startsWith('sessions.dat.pre-homes-'))){
     const backup=sessionArchive({record:path.join(f.dir,name,'sessions.dat'),safeStorage:f.seal,readOnly:true})
     expect(await backup.read()).toEqual(initial)
   }
 }finally{f.close()}
})

test('schema 5 round-trip retains committed events only, legacy turns stay untouched',async()=>{
  const f=fixture()
  try{
    const db=store(),s=db.sessions[0],turnId=randomUUID()
    db.profile=keyProfile(db.key)
    s.messages[0].text='legacy'
    s.messages[1].tools=[]
    const answer={role:'assistant',turnId,runState:'running',text:'',tools:[]}
    s.messages.push({role:'user',turnId,text:'fixture'},answer)
    const add=startRunEvents(answer)
    add('tool',1)
    const approval=randomUUID()
    add('approval',1,approval)
    const writer=f.open()
    await writer.read()
    await f.write(writer,db)
    add('allow',1,approval)
    f.gate.fail=()=>true
    await expect(f.write(writer,db)).rejects.toThrow()
    f.gate.fail=null
    const next=f.open(),reopened=await next.read()
    normalizeStore(reopened)
    const messages=reopened.sessions[0].messages
    expect(messages[1].runEvents).toBeUndefined()
    expect(runEventsSince(messages.at(-1)).map(e=>e.kind)).toEqual(['start','tool','approval','finish'])
    expect(messages.at(-1).runState).toBe('interrupted')
    await f.write(next,reopened)
    const saved=await f.open().read()
    expect(saved.schemaVersion).toBe(5)
    expect(saved.sessions[0].messages.at(-1).runEvents).toEqual(messages.at(-1).runEvents)
  }finally{f.close()}
})
