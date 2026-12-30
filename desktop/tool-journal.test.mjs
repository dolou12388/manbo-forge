import {expect,test} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {sessionArchive} from './session-archive.mjs'
import {toolJournal} from './tool-journal.mjs'
import {execute} from './tools.mjs'

// Exercise the real write_file broker and the real small-profile storage
// writer. Only sealing is synthetic. Inject failures only in this fixture's
// head, and observe the flag passed to the OS writer, not just save(true).
async function runCase(fault=''){
  const base=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(base,'forge-tool-ack-'))
  const root=path.join(dir,'workspace'),record=path.join(dir,'sessions.dat'),file=path.join(root,'sample.txt')
  fs.mkdirSync(root)
  const db={item:{name:'write_file',callId:1}},events=[]
  const original=fs.writeFileSync,link=fs.linkSync,rename=fs.renameSync
  let stage='',fileWrites=0,ack=0
  const seal={encryptStringAsync:async x=>Buffer.from('fixture:'+x),decryptStringAsync:async x=>({result:x.toString().slice(8)})}
  const a=sessionArchive({record,safeStorage:seal})
  const journal=toolJournal(async flush=>{
    try{await a.commit(a.capture(db),flush);return true}catch{return false}
  })
  try{
    await a.read()
    fs.writeFileSync=function(target,...args){
      if(target===record+'.tmp'){
        events.push({stage,flush:args[1]?.flush,exists:fs.existsSync(file)})
        if(fault&&stage===fault)throw Error('injected fixture head write failure')
      }
      return original.call(this,target,...args)
    }
    const countTarget=publish=>function(source,target,...rest){
      const result=publish.call(this,source,target,...rest)
      if(target===file)fileWrites++
      return result
    }
    fs.linkSync=countTarget(link);fs.renameSync=countTarget(rename)
    const item=db.item, signal=new AbortController().signal
    await execute(root,'write_file',{path:'sample.txt',content:'synthetic'},async()=>{
      item.approvals=[{decision:'allowed'}]
      stage='decision';return journal.barrier()
    },signal,{checkpoint:r=>{
      item.changeId=r.id;db.change=structuredClone(r)
      stage='journal:'+r.state+':'+r.files[0].state
      return journal.barrier()
    }})
    stage='outcome';if(await journal.outcome(item))ack++
    const restarted=await sessionArchive({record,safeStorage:seal,readOnly:true}).read()
    return {events,fileWrites,ack,restarted}
  }finally{
    fs.writeFileSync=original;fs.linkSync=link;fs.renameSync=rename
    if(path.dirname(dir)!==base||!path.basename(dir).startsWith('forge-tool-ack-'))throw Error('invalid fixture root')
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
test('small-profile tool decision and change journal flush before actual write; final outcome flushes before ACK',async()=>{
  const r=await runCase()
  expect(r.events.length).toBeGreaterThan(3)
  expect(r.events.every(e=>e.flush===true)).toBe(true)
  expect(r.events.find(e=>e.stage==='decision')?.exists).toBe(false)
  expect(r.events.find(e=>e.stage==='journal:applying:writing')?.exists).toBe(false)
  expect(r.events.at(-1)).toEqual({stage:'outcome',flush:true,exists:true})
  expect(r.ack).toBe(1);expect(r.restarted.change.state).toBe('applied')
})
test('a failed pre-execution grant never writes; a failed post-execution ACK does not encourage re-execution',async()=>{
  const grant=await runCase('decision')
  expect(grant.fileWrites).toBe(0);expect(grant.restarted.change.state).toBe('rejected')
  const outcome=await runCase('outcome')
  expect(outcome.fileWrites).toBe(1);expect(outcome.ack).toBe(0)
  expect(outcome.restarted.change.state).toBe('applied')
})
test('plain local read results retain regular saves; permission decisions, including denials, use barriers',async()=>{
  const modes=[],j=toolJournal(async flag=>{modes.push(flag);return true})
  for(const item of [{name:'read_file'},{name:'git_diff'},{decision:'denied'},{approvals:[{decision:'cancelled'}]},{decision:'not_granted',hostIssue:'fullLocalForbidden',approvals:[{method:'policy',decision:'forbidden'}]},{changeId:'id'}])expect(await j.outcome(item)).toBe(true)
  expect(modes).toEqual([false,false,true,true,true,true])
})
