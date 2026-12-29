const {app,safeStorage}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url')
const {monitorEventLoopDelay}=require('node:perf_hooks')
const root=process.env.FORGE_PAGE_FIXTURE,mode=process.argv.at(-1)
assert.ok(root&&/^forge-archive-[a-f0-9]{32}$/.test(path.basename(root))&&fs.lstatSync(root).isDirectory()&&!fs.lstatSync(root).isSymbolicLink())
app.setPath('userData',path.join(root,'profile'));app.commandLine.appendSwitch('disable-background-networking')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const record=path.join(root,'sessions.dat')
function createDb(){
 const sessions=Array.from({length:12},(_,n)=>{
  const messages=Array.from({length:96},(_,i)=>({role:i%2?'assistant':'user',text:'fixture/'+n+'/'+i+'/'+'synthetic text '.repeat(955),tools:[]}))
  return {id:'session-'+n,model:'mock',messages,native:{data:{messages:messages.map((m,i)=>({id:n+'-'+i,parts:[{text:m.text+' native'}]}))}}}
 })
 return {schemaVersion:5,profile:'owner-A',key:'private-test-KEY',models:[],active:'session-0',sessions,profiles:{}}
}
;(async()=>{
 await app.whenReady()
 assert.ok(await safeStorage.isAsyncEncryptionAvailable())
 const {sessionArchive}=await import(pathToFileURL(path.join(__dirname,'session-archive.mjs')))
 let encrypted=0,bytes=0
 const seal={decryptStringAsync:b=>safeStorage.decryptStringAsync(b),encryptStringAsync:async s=>{const b=await safeStorage.encryptStringAsync(s);encrypted++;bytes+=b.length;return b}}
 const a=sessionArchive({record,safeStorage:seal}), start=await a.read()
 if(mode.startsWith('bench-')){
  assert.equal(start,null);const paged=mode==='bench-new',db=createDb()
  const legacySize=Buffer.byteLength(JSON.stringify(db))
  let captured=[],totalTime=[],tail=Promise.resolve()
  const admission=()=>{
   const time=performance.now(),snap=paged?a.capture(db):JSON.stringify(db)
   captured.push(performance.now()-time)
   tail=tail.then(async()=>{if(paged)await a.commit(snap,true)
    else{const b=await seal.encryptStringAsync(snap);fs.writeFileSync(record+'.tmp',b,{flush:true});fs.renameSync(record+'.tmp',record)}
    totalTime.push(performance.now()-time)
   })
   return tail
  }
  const readMem=()=>app.getAppMetrics().find(x=>x.pid===process.pid).memory.privateBytes/1024
  const cold=performance.now();await admission();const firstSaveMs=performance.now()-cold
  await sleep(3000)
  const startMiB=readMem(),captures=[],rt=[],spikes=[],writeBytes=[],peakMiB=[],postMiB=[]
  for(let cycle=0;cycle<5;cycle++){
   const lag=monitorEventLoopDelay({resolution:10});lag.enable()
   let peak=readMem()
   const timer=setInterval(()=>peak=Math.max(readMem(),peak),10)
   await sleep(120);const b=bytes;captured=[];totalTime=[]
   for(let i=0;i<3;i++) {
    const s=db.sessions[i],m=s.messages.at(-1)
    m.text+=' chunk '+cycle;s.native.data.messages.at(-1).parts[0].text=m.text;s.lastIntent='barrier '+cycle
    admission();peak=Math.max(readMem(),peak)
   }
   await tail;await sleep(120);clearInterval(timer);lag.disable()
   captures.push(captured.reduce((a,b)=>a+b,0));rt.push(totalTime.at(-1))
   writeBytes.push(bytes-b);spikes.push(lag.max/1e6);peakMiB.push(peak);postMiB.push(readMem())
  }
  await sleep(5000);const idleMiB=readMem()
  const verify=paged?await sessionArchive({record,safeStorage:seal}).read():JSON.parse((await seal.decryptStringAsync(fs.readFileSync(record))).result)
  assert.deepEqual(verify,db)
  assert.ok(!fs.readFileSync(record).includes(Buffer.from('private-test-KEY')))
  const rr={mode,legacySize,firstSaveMs,captures,rt,spikes,writeBytes,startMiB,peakMiB,postMiB,idleMiB,encrypted}
  fs.writeFileSync(path.join(root,mode+'.json'),JSON.stringify(rr,null,2));console.log(JSON.stringify(rr))
 }else if(mode==='seed-legacy'){
  assert.equal(start,null);const db=createDb();db.marker='old';fs.writeFileSync(record,await safeStorage.encryptStringAsync(JSON.stringify(db)),{flush:true})
 }else if(mode.startsWith('crash-')){
  assert.ok(start&&typeof start.marker==='string')
  start.marker=mode.slice(6);start.sessions[0].messages[0].text+=' new bytes '+mode
  const disk=(await import('node:fs')).default,beforeRename=mode.includes('before'),orig=disk.renameSync
  const crash=()=>{fs.writeFileSync(path.join(root,mode+'-boundary.json'),JSON.stringify({mode,beforeRename}),{flush:true});process.kill(process.pid,'SIGKILL');throw Error('Synthetic kill returned')}
  disk.renameSync=(from,to,...args)=>{
   if(from===record+'.tmp'&&to===record&&beforeRename)crash()
   const val=orig.call(disk,from,to,...args)
   if(from===record+'.tmp'&&to===record&&!beforeRename)crash()
   return val
  }
  await a.commit(a.capture(start),true);throw Error('Crash point not reached')
 }else if(mode==='read-export'){
  const legacy=JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(path.join(root,'downgrade-export.dat')))).result)
  assert.equal(legacy.marker,'after');assert.deepEqual(legacy,start);console.log('Independent encrypted downgrade round-trip OK')
 }else if(mode==='read-old'||mode==='read-after'){
   assert.equal(start.marker,mode.slice(5));console.log('Cold recovery marker '+start.marker)
 }else throw Error('Unknown phase')
 await sleep(1500);app.quit()
})().catch(e=>{console.error(e);app.exit(1)})
