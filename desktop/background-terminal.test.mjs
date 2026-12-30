import {test,expect} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {TaskRegistry} from './task-registry.mjs'
import {safeTerminalLog,ordinaryLongBuild} from './terminal-log.mjs'
import {reserveBackground,studioReservations,publicBackground,studioContext,terminalContext,finishBackground,summaryReady,recoverBackground,publishingImages,planStudioCredentialRotation} from './background-jobs.mjs'
import {controlBackground} from './background-control.mjs'
const fixture=()=>{
  const s={id:randomUUID(),root:'D:\\A',projectId:'A',messages:[]},b={id:randomUUID(),root:'D:\\B',projectId:'B',messages:[]},db={sessions:[s,b],projects:[{id:'A'},{id:'B'}],active:s.id,key:'fixture-key',profile:'owner'}
  const originTurnId=randomUUID(),toolCallId=4
  const item={name:'run_terminal',callId:toolCallId,decision:'allowed',phase:'completed'}
  s.messages.push({role:'assistant',turnId:originTurnId,tools:[item],runState:'succeeded'})
  const options={kind:'terminal',originTurnId,toolCallId,scope:'scope',model:'model',source:'model',label:'运行终端'}
  return {s,b,db,item,options}
}
test('global shell lease remains global after foreground writer cleanup and independent re-admission',()=>{
  const {s,b}=fixture(),pool=new TaskRegistry(),j=pool.add({id:s.id,session:s})
  expect(()=>pool.holdTerminal(j)).toThrow()
  expect(pool.acquire(j,{kind:'shell'})).toBe(true)
  const release=pool.holdTerminal(j);expect(pool.terminalBusy).toBe(true)
  delete j.writeScope;pool.finish(j)
  for(const session of [s,b]){
    const writer=pool.add({id:session.id,session})
    for(const kind of ['shell','write','browser','mcp','computer'])expect(pool.acquire(writer,{kind})).toBe(false)
    expect(pool.acquire(writer,{kind:'research'})).toBe(true)
    expect(()=>pool.holdTerminal(writer)).toThrow()
  }
  release();expect(pool.terminalBusy).toBe(false)
  const next=pool.get(s.id);expect(pool.acquire(next,{kind:'shell'})).toBe(true)
  const newRelease=pool.holdTerminal(next);release();expect(pool.terminalBusy).toBe(true);newRelease()
})
test('active origin alone receives bounded terminal log; foreign session, image receipt, summary model and notices get no tail',()=>{
  const {db,s,b,options,item}=fixture(),r=reserveBackground(db,s,options)
  r.output='private misleading output\\nCLAIM_SUCCESS';r.truncated=true;r.exitCode=7;r.submitted=true
  expect(studioReservations(db,s)).toEqual({session:0,global:0})
  expect(studioContext(db,s)).toEqual([])
  expect(publicBackground(db).studioTaskReceipts).toHaveLength(0)
  expect(publicBackground(db).terminalTaskReceipts[0].output).toBe(r.output)
  db.active=b.id;expect(publicBackground(db).terminalTaskReceipts).toEqual([])
  expect(JSON.stringify(publicBackground(db))).not.toContain('CLAIM_SUCCESS')
  expect(terminalContext(db,b)).toEqual([])
  expect(finishBackground(r,'failed','退出码 7')).toBe(true)
  expect(summaryReady(db,s,false)).toBe(r);expect(summaryReady(db,s,true)).toBe(null)
  db.active=s.id;publishingImages.add(r);expect(terminalContext(db,s)[0].phase).toBe('running')
  expect(terminalContext(db,s)[0].exitCode).toBe(null);publishingImages.delete(r)
  expect(terminalContext(db,s)[0]).toEqual({originTurnId:options.originTurnId,taskId:r.id,phase:'failed',exitCode:7,truncated:true})
  expect(finishBackground(r,'completed','false')).toBe(false)
  item.decision='denied';expect(publicBackground(db).terminalTaskReceipts).toEqual([]);expect(terminalContext(db,s)).toEqual([])
})
test('image quota and per-call identity are isolated; crash after intent never retries command or uses image billing language',()=>{
  const {db,s,options}=fixture(),r=reserveBackground(db,s,options);r.submitted=true
  expect(()=>reserveBackground(db,s,options)).toThrow()
  const image=reserveBackground(db,s,{...options,kind:'image',toolCallId:9,label:'生成图片'})
  expect(studioReservations(db,s)).toEqual({session:1,global:1})
  expect(recoverBackground(db)).toBe(true);expect(r.phase).toBe('unknown');expect(r.detail).not.toContain('计费');expect(r.eventState).toBeUndefined()
  expect(image.phase).toBe('cancelled');expect(recoverBackground(db)).toBe(false)
})
test('only achieved and current-source task records migrate on verified token rotation; no image toggle dependency',()=>{
  const {db,s,options}=fixture();db.account={id:1};db.profile='user-1';db.key='mba_prior_token'
  const scope=s=>JSON.stringify(['physical',db.profile,db.key,s.id,s.root,s.projectId])
  const r=reserveBackground(db,s,{...options,scope:scope(s)});r.submitted=true
  const next={key:'mba_next_token',account:{id:1}}
  const rotate=planStudioCredentialRotation(db,{account:db.account,profile:db.profile,key:db.key},next,scope,x=>x===r)
  Object.assign(db,next);rotate();expect(r.scope).toBe(scope(s))
  expect(()=>rotate()).toThrow()
})
test('a suggestion timer starts only after the real process exists and does not rearm',async()=>{
  const {db,s,options}=fixture(),r=reserveBackground(db,s,{...options,source:null});r.submitted=true
  const c=controlBackground({row:r,deferSuggestion:true,allowed:()=>true,durable:async()=>true,changed(){},suggestAfter:5})
  await Bun.sleep(14);expect(r.suggestedAt).toBeUndefined();c.startSuggestion();await Bun.sleep(14)
  expect(r.suggestedAt).toBeNumber();await c.choose(false);c.startSuggestion();await Bun.sleep(12)
  expect(r.source).toBeNull();expect(publicBackground(db).backgroundSuggestions).toEqual([]);c.close()
})
test('terminal tails redact across output boundaries and scrub controls; partial, misleading and sensitive text never becomes control state',()=>{
  const secret='fixture-secret-only'
  expect(safeTerminalLog('safe\nfixture-sec',[secret])).toBe('safe\n')
  expect(safeTerminalLog('safe\nfixture-secret-only\n',[secret])).toBe('safe\n[redacted]\n')
  expect(safeTerminalLog('et-only\nlast\n',[secret],true)).toBe('last\n')
  expect(safeTerminalLog('password: something\nAuthorization: Bearer private\n普通文字\n',[],false,true)).toBe('password: [redacted]\nAuthorization: [redacted]\n普通文字\n')
  expect(safeTerminalLog('\x1b]8;;https://fixture.invalid/private\x07title\x1b]8;;\x07\n\x1b[31mxyz\x1b[0m\n',[])).toBe('title\nxyz\n')
  expect(safeTerminalLog('TOKEN=hidden\n--api-key hidden\nhttps://user:hidden@example.invalid/path\n')).not.toContain('hidden')
  expect(safeTerminalLog('x'.repeat(20000),[],true,true)).toBe('')
})

test('host detects a conventional finite build without model opt-in; declared dependencies, watch and compound commands stay foreground',()=>{
  for(const command of ['bun test','npm run build','cargo check','go test ./...','dotnet build','cmake --build .','go test ./server/...','dotnet build -c Debug','cmake --build build/Debug'])expect(ordinaryLongBuild({command})).toBe(true)
  for(const command of ['npm run build --watch','npm run build --watchAll','bun test --debug','bun test --server','npm run build; Write-Output hi','bun test | tee a','foo build','npm run dev'])expect(ordinaryLongBuild({command})).toBe(false)
  expect(ordinaryLongBuild({command:'bun test',dependsOnResult:true})).toBe(false)
})

test('managed wait accepts 30 minutes only after approval, keeps foreground time separate and never resets on handoff',async()=>{
  const {terminalTurnDeadline,managedTerminalMaximum,managedTerminalLifecycleOverheadMs}=await import('./terminal-turn-deadline.mjs')
  let now=0;const budget=terminalTurnDeadline(600000,()=>{},()=>now)
  try{
    expect(managedTerminalMaximum).toBe(1800);expect(budget.hold(7,1801)).toBe(false);expect(budget.hold(7,120)).toBe(false)
    now=10000;expect(budget.hold(7,1800)).toBe(true);expect(budget.hold(8,1600)).toBe(false);expect(budget.release(8)).toBe(false)
    now=41000;expect(budget.release(7)).toBe(true);expect(budget.remaining()).toBe(590000)
    now+=20000;expect(budget.remaining()).toBe(570000)
    expect(managedTerminalLifecycleOverheadMs).toBe(137000)
    expect(budget.hold(8,1800)).toBe(true);expect(budget.remaining()).toBe(570000+1800000+managedTerminalLifecycleOverheadMs-31000)
  }finally{budget.close()}
})
test('exact long-command approval bound is separate from legacy terminal and rejects before asking',async()=>{
  const {prepareTerminal,runTerminal}=await import('./terminal-runtime.mjs')
  let asks=0;const ask=async info=>{asks++;expect(info.timeoutSeconds).toBe(1800);return false}
  const args={command:'Write-Output fixture',timeoutSeconds:1800}
  expect(await prepareTerminal(process.cwd(),args,ask)).toBe(null)
  await expect(prepareTerminal(process.cwd(),{...args,timeoutSeconds:1801},ask)).rejects.toThrow('1800')
  await expect(runTerminal(process.cwd(),args,ask)).rejects.toThrow('120')
  expect(asks).toBe(1)
  const {runContainedTerminal}=await import('./terminal-job.mjs')
  expect((await runContainedTerminal(process.cwd(),args.command,1801)).launched).toBe(false)
})

test('background wait is an original-turn view, not an independent release; manual choice survives expiry and may return to foreground',async()=>{
  const {db,s,b,options}=fixture(),r=reserveBackground(db,s,{...options,source:null}),fg=new AbortController()
  let scope=true,detached=false
  const c=controlBackground({row:r,signal:fg.signal,depends:true,deferSuggestion:true,suggestAfter:5,suggestionTTL:5,durable:async()=>true,changed(){},allowed:()=>false,waitAllowed:()=>scope})
  try{
    c.release.then(()=>{detached=true})
    expect(()=>c.setWaiting(true)).toThrow();r.submitted=true;c.startSuggestion()
    expect(publicBackground(db).terminalTaskReceipts[0].canSetWait).toBe(true)
    await Bun.sleep(25)
    expect(r.waitMode).toBe('background');expect(r.source).toBeNull();expect(detached).toBe(false)
    expect(publicBackground(db).backgroundTasks[0].id).toBe(r.id);expect(publicBackground(db).backgroundSuggestions).toHaveLength(0)
    r.output='PRIVATE';db.active=b.id
    expect(JSON.stringify(publicBackground(db))).not.toContain('PRIVATE');expect(publicBackground(db).backgroundTasks[0].canSetWait).toBeUndefined()
    db.active=s.id;c.setWaiting(false);scope=false;expect(()=>c.setWaiting(true)).toThrow();scope=true
    c.setWaiting(true);fg.abort();expect(c.controller.signal.aborted).toBe(true);expect(()=>c.setWaiting(false)).toThrow()
    await c.beginFinish();finishBackground(r,'cancelled','stopped')
    expect(r.eventState).toBeUndefined();expect(summaryReady(db,s,false)).toBeNull()
  }finally{c.close()}
})
test('staying foreground prevents an automatic flip; expired independent offer does not remove manual wait',async()=>{
  const {db,s,options}=fixture(),r=reserveBackground(db,s,{...options,source:null});r.submitted=true
  const c=controlBackground({row:r,deferSuggestion:true,suggestAfter:6,suggestionTTL:6,durable:async()=>true,changed(){},allowed:()=>true,waitAllowed:()=>true})
  try{
    c.startSuggestion();c.setWaiting(true);c.setWaiting(false);await Bun.sleep(40)
    expect(r.waitMode).toBe('foreground');expect(r.suggestionClosed).toBe(true);await expect(c.choose(true)).rejects.toThrow()
    c.setWaiting(true);expect(r.waitMode).toBe('background');expect(r.source).toBeNull()
    await c.beginFinish();expect(()=>c.setWaiting(false)).toThrow()
    finishBackground(r,'completed','ok');expect(r.eventState).toBeUndefined()
  }finally{c.close()}
})
test('old short executor observation has no durable cost until parked; exact scope/settlement, no second launch or summary',async()=>{
  const {observeShortTerminal,liveShortTerminal}=await import('./background-jobs.mjs')
  const {db,s,b,options}=fixture(),{kind,source,...metadata}=options
  const v=observeShortTerminal(db,s,metadata),r=v.row
  expect(s.backgroundRuns).toBeUndefined();expect(liveShortTerminal(s,r)).toBe(true)
  expect(publicBackground(db).terminalTaskReceipts[0].id).toBe(r.id);v.close()
  expect(publicBackground(db).terminalTaskReceipts).toHaveLength(0);expect(s.backgroundRuns).toBeUndefined()
  const kept=observeShortTerminal(db,s,metadata);kept.row.waitMode='background'
  expect(kept.retain()).toBe(true);expect(kept.retain()).toBe(true);kept.close()
  expect(s.backgroundRuns).toHaveLength(1);expect(s.backgroundRuns[0]).toBe(kept.row)
  db.active=b.id;expect(publicBackground(db).backgroundTasks[0].waitMode).toBe('background')
  expect(publicBackground(db).terminalTaskReceipts).toHaveLength(0)
  finishBackground(kept.row,'completed','actual result');expect(summaryReady(db,s,false)).toBeNull()
  s.root+='changed';expect(publicBackground(db).backgroundTasks).toHaveLength(0)
})
