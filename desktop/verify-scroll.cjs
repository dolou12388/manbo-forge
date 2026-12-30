// Unpackaged offline benchmark. Drive the real main-to-renderer projection
// directly to remove provider and watchdog timing from the measurement.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
module.exports=async({win,db,store,action,update,app,jobs})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const js=code=>win.webContents.executeJavaScript(code)
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const frame=()=>js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  win.webContents.setBackgroundThrottling(false)
  win.setContentSize(1240,800)
  global.fetch=async url=>{
    assert.equal(new URL(url).pathname,'/v1/models')
    return Response.json({success:true,data:[{id:'fixture-scroll',context_length:32768,max_output_tokens:4096}]})
  }
  await action('login','offline-fixture-key')
  const s=db.sessions.find(s=>s.id===db.active)
  const answer={role:'assistant',model:s.model,turnId:'turn-399',runState:'running',text:'STREAM ',tools:[],startedAt:Date.now()}
  s.messages=Array.from({length:800},(_,i)=>i===799?answer:{
    role:i%2?'assistant':'user',turnId:'turn-'+Math.floor(i/2),
    text:'Message '+i+' '+(i%2?'中文段落 **Markdown** 和 \u0060sample\u0060。'.repeat(12):'check output'),
    ...(i%2?{model:s.model,tools:[],runState:'succeeded',modelUsage:{v:1,requests:1,reports:1,tokens:320,cacheReports:0,cacheInput:0,cacheRead:0,latest:null}}:{})
  })
  const job=jobs.add({session:s,id:s.id,runId:answer.turnId,answer,recoveryProfile:db.profile,controller:new AbortController()})
  const wc=win.webContents,send=wc.send.bind(wc)
  let bytes=0,packets=0,full=0
  wc.send=(channel,value,...rest)=>{
    if(channel==='state'){
      if(value.kind){packets++;bytes+=Buffer.byteLength(JSON.stringify(value))}
      else full++
    }
    return send(channel,value,...rest)
  }
  update()
  await wait(700)
  await frame()
  await js("window.feed=document.querySelector('.feed');window.bottomGap=()=>feed.scrollHeight-feed.clientHeight-feed.scrollTop;window.row=i=>feed.querySelector('[data-message-index=\u0022'+i+'\u0022]');true")
  assert.ok(await js('!!row(799)'),'tail is mounted')
  const initial=await js('bottomGap()')
  await js('feed.scrollTop=feed.scrollHeight-feed.clientHeight-56')
  await frame()
  const before=await js('feed.scrollTop')
  answer.text+='a new line\n\n'.repeat(8)
  update(job);await frame()
  const drift=await js('feed.scrollTop')-before
  await js('feed.scrollTop=feed.scrollHeight*0.38')
  await frame()
  const index=await js("Number([...feed.querySelectorAll('[data-message-index]')].find(n=>n.getBoundingClientRect().top>feed.getBoundingClientRect().top).dataset.messageIndex)")
  const top=()=>js('row('+index+')?.getBoundingClientRect().top')
  const anchor=await top()
  // Sample the same Electron process group on each build, outside batch timings.
  const workingSetKB=()=>app.getAppMetrics().reduce((sum,p)=>sum+p.memory.workingSetSize,0)
  const startKB=workingSetKB()
  let peakKB=startKB
  const costs=[],laps=[]
  bytes=0;packets=0;full=0
  const cpu=process.cpuUsage(),start=performance.now()
  for(let i=0;i<40;i++){
    const t=performance.now()
    for(let k=0;k<25;k++){
      answer.text+='测试文本 1234567890 '
      const ts=performance.now()
      update(job)
      costs.push(performance.now()-ts)
    }
    // Hidden Electron windows throttle rAF to ~1 Hz. Flush the renderer
    // event loop and measure layout instead of the frame scheduler.
    await js('new Promise(ok=>setTimeout(()=>{void feed.offsetHeight;ok(true)},0))')
    laps.push(performance.now()-t)
    peakKB=Math.max(peakKB,workingSetKB())
  }
  const duration=performance.now()-start,usage=process.cpuUsage(cpu)
  const longDrift=await top()-anchor
  const mounted=await js("feed.querySelectorAll('[data-message-index]').length")
  const count=packets,volume=bytes,resets=full
  await js("feed.querySelector('.earlier-messages').click()")
  await frame()
  const pageDrift=await top()-anchor
  const old=await top()
  s.messages[index-1].text+='Extra content before the anchor. '.repeat(90)
  update();await frame()
  const resizeDrift=await top()-old
  await js('feed.scrollTop=feed.scrollHeight')
  await frame()
  const returnGap=await js('bottomGap()')
  answer.text+='\n\nFINAL_MARKER'
  update(job);await frame()
  assert.ok(await js("row(799)?.innerText.includes('FINAL_MARKER')"),'last stream text missing')
  const finalGap=await js('bottomGap()')
  // Two synthetic inactive jobs must not replace the reader's transcript.
  win.setContentSize(760,700)
  await frame()
  await js('feed.scrollTop=feed.scrollHeight*0.5')
  await frame()
  const at=await js('feed.scrollTop')
  const others=['inactive-a','inactive-b'].map(id=>jobs.add({id,session:{id,title:id,messages:[]},
    answer:{turnId:id,role:'assistant',runState:'running',text:'INACTIVE_TEXT'},runId:id,recoveryProfile:db.profile,controller:new AbortController()}))
  const oldPackets=packets
  for(const other of others)update(other)
  assert.equal(packets,oldPackets)
  answer.text+='\n\nBEFORE_APPROVAL'
  update(job)
  job.approval={info:{kind:'file',title:'example.txt',detail:'sample',id:'review',sessionId:s.id,runId:job.runId,root:s.root}}
  update()
  await frame()
  assert.ok(await js("!!document.querySelector('#allow')&&row(799).innerText.includes('BEFORE_APPROVAL')"))
  job.approval=null
  job.stopping=true
  update()
  await frame()
  assert.ok(await js("!document.querySelector('#allow')&&!feed.innerText.includes('INACTIVE_TEXT')"))
  for(const other of others)jobs.finish(other)
  jobs.finish(job);answer.runState='stopped';update();await frame()
  const narrowDrift=await js('feed.scrollTop')-at
  const stats=values=>{
    values.sort((a,b)=>a-b)
    return [0.5,0.95].map(p=>+values[Math.ceil(values.length*p)-1].toFixed(3))
  }
  await wait(4000)
  const idleKB=workingSetKB()
  const result={startKB,peakKB,idleKB,narrowDrift,initial,drift,longDrift,pageDrift,resizeDrift,returnGap,finalGap,mounted,count,volume,resets,hostMs:stats(costs),batchMs:stats(laps),elapsed:Math.round(duration),cpuMs:Math.round((usage.user+usage.system)/1000)}
  fs.writeFileSync(path.join(store,'scroll.json'),JSON.stringify(result),'utf8')
  console.log(JSON.stringify(result))
  if(process.env.MANBO_THREAD_BASELINE==='1'){app.quit();return}
  assert.equal(count,1000)
  assert.equal(resets,0)
  assert.ok(volume<1000000)
  assert.ok(mounted<=120)
  for(const distance of [narrowDrift,initial,drift,longDrift,pageDrift,resizeDrift,returnGap,finalGap])assert.ok(Math.abs(distance)<2,'anchor drift: '+distance)
  app.quit()
}
