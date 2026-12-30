// Offline Electron harness. Only foreground progress is synthetic. Both
// approval-bound SDK jobs and their isolated Git worktrees are real.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({app,win,db,store,jobs,one,two,origin,select,approve,id1,id2,done,update,js,until,wait,hosts,memory,state})=>{
  assert.equal(one.worker.mode,'git')
  assert.notEqual(one.root,two.root)
  await select(origin)
  const s=db.sessions.find(t=>t.id===origin)
  const answer={role:'assistant',text:'STREAM ',turnId:'mixed-399',model:s.model,runState:'running',tools:[],startedAt:Date.now()}
  s.messages=Array.from({length:800},(_,i)=>i===799?answer:{
    role:i%2?'assistant':'user',turnId:'mixed-'+Math.floor(i/2),text:'History '+i+' 中文段落 **Markdown**。'.repeat(16),
    ...(i%2?{model:s.model,runState:'succeeded',tools:[]}:{} )})
  const job=jobs.add({id:s.id,session:s,answer,runId:answer.turnId,recoveryProfile:db.profile,controller:new AbortController()})
  assert.equal(jobs.size,3)
  assert.throws(()=>jobs.admit('fourth'),/3/)
  const wc=win.webContents,send=wc.send.bind(wc)
  let ticks=0,bytes=0,full=0,peakKB=0
  const times=[],drifts=[]
  wc.send=(name,value,...rest)=>{
    if(name==='state'){
      if(value.kind){ticks++;bytes+=Buffer.byteLength(JSON.stringify(value))}
      else full++
    }
    return send(name,value,...rest)
  }
  const layout=()=>js('new Promise(r=>setTimeout(()=>{void document.body.offsetHeight;r(true)},40))')
  wc.debugger.attach('1.3')
  async function position(width){
    win.setContentSize(width,750)
    await until(()=>js('innerWidth==='+width+'&&!!document.querySelector("[data-message-index=\\"799\\"]")'),'visible stream')
    await layout()
    const {x,y}=await js('window.mixedFeed=document.querySelector(".feed");(()=>{const r=mixedFeed.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
    await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-1200})
    await until(()=>js('mixedFeed.scrollTop>120&&mixedFeed.scrollHeight-mixedFeed.clientHeight-mixedFeed.scrollTop>300'),'wheel up')
    await layout()
    return js('mixedFeed.scrollTop')
  }
  async function burst(top){
    for(let batch=0;batch<10;batch++){
      for(let i=0;i<25;i++){
        answer.text+='测试文本 1234567890 '
        const before=performance.now()
        update(job)
        times.push(performance.now()-before)
      }
      await layout()
      peakKB=Math.max(peakKB,app.getAppMetrics().reduce((n,x)=>n+x.memory.workingSetSize,0))
    }
    await until(()=>js('mixedFeed.querySelector("[data-message-index=\\"799\\"]").textContent.split("测试文本").length-1').then(n=>n===times.length),'all foreground tokens rendered')
    const drift=await js('mixedFeed.scrollTop')-top
    console.log('batch',times.length,top,drift)
    drifts.push(drift)
    assert.ok(Math.abs(drift)<2,'reader drift '+drift)
    assert.ok(await js('document.querySelectorAll("[data-message-index]").length<=120'))
  }
  // state() advances the full-snapshot revision. Observe before publishing,
  // otherwise the probe itself forces a resync on the first progress tick.
  assert.equal(state().workers.filter(r=>r.pending).length,2)
  update()
  const wide=await position(1240)
  assert.equal(await js('devicePixelRatio'),1.5)
  await burst(wide)
  // Inject a lost SDK host before permission is granted, without touching user processes.
  assert.equal(jobs.get(one.id).approval.info.id,id1)
  assert.ok(hosts[0].child.kill())
  await done(one)
  assert.equal(one.worker.processStatus,'unknown')
  assert.equal(jobs.get(two.id).approval.info.id,id2)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(one.root,'client.json'),'utf8')),{})
  await burst(wide)
  await select(two.id)
  await assert.rejects(approve(id1),/过期/)
  await approve(id2)
  await select(origin)
  const narrow=await position(760)
  await burst(narrow)
  await done(two)
  assert.equal(two.worker.processStatus,'completed')
  assert.equal(JSON.parse(fs.readFileSync(path.join(two.root,'server.json'),'utf8')).url,'/api/orders')
  await burst(narrow)
  assert.equal(ticks,1000)
  assert.ok(bytes<1000000,'unexpected full progress payloads')
  assert.equal(jobs.size,1)
  answer.text+=' FINAL_MIXED_MARKER'
  answer.runState='succeeded'
  jobs.finish(job);update()
  await layout()
  assert.ok(Math.abs(await js('mixedFeed.scrollTop')-narrow)<2)
  await js('mixedFeed.scrollTop=mixedFeed.scrollHeight')
  await until(()=>js('document.querySelector(".feed").innerText.includes("FINAL_MIXED_MARKER")'),'final marker')
  assert.ok(!await js('mixedFeed.innerText.includes("WORKER_FINISHED")'))
  await wait(4000)
  memory('idle')
  assert.ok(hosts.every(h=>h.closed)&&!jobs.size)
  times.sort((a,b)=>a-b)
  wc.debugger.detach()
  const report={ticks,bytes,full,drifts,peakKB,p50:times[499],p95:times[949],workers:[one.worker.processStatus,two.worker.processStatus]}
  fs.writeFileSync(path.join(store,'mixed.json'),JSON.stringify(report),'utf8')
  console.log('MIXED PASS',JSON.stringify(report))
}
