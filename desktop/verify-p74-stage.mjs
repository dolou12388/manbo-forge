// Instrument only a disposable development copy: hold an actual native export's return to the host.
// Does not alter product checkout / production workers, open sockets, or read account files.
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const stage=path.resolve(process.argv[2]||'')
assert.match(stage,/^D:\\Manbo-Test-Archive\\p74-temp\\p74-build-[a-f0-9]{32}$/i)
assert.equal(fs.realpathSync.native(stage).toLowerCase(),stage.toLowerCase())
const wp=path.join(stage,'desktop','worker.ts'),hooks=path.join(stage,'p74-export-hooks')
fs.mkdirSync(hooks,{recursive:true})
const source=fs.readFileSync(wp,'utf8')
const anchor='snapshot=await h.experimental.session.export({sessionID:nativeID})\n    finalUsage=await readUsage()'
const s=source.replaceAll('\r\n','\n');assert.equal(s.split(anchor).length,2,'ambiguous export injection')
const receipt=JSON.stringify(hooks+'/'),gate=`if(input.model==='fixture-p74-background'&&input.text==='P74_EXPORT_A'){
      const prefix=${receipt}+input.runId
      await Bun.write(prefix+'.opening','1')
      const transfer=h.experimental.session.export({sessionID:nativeID})
      const native=await transfer
      await Bun.write(prefix+'.exported',native.info.id)
      const until=Date.now()+25000
      while(!await Bun.file(prefix+'.release').exists()&&Date.now()<until)await Bun.sleep(30)
      if(!await Bun.file(prefix+'.release').exists())throw Error('P74 controlled fixture export deadline')
      snapshot=native
    }else `+anchor
fs.writeFileSync(wp,s.replace(anchor,gate))
