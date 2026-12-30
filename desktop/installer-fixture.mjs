// Bundled ONLY into individually named installer fixtures. Never imported
// by the real installer. Exercises the packaged main process and updater.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {dialog} from 'electron'
import {planChat} from './chat-directory.mjs'
import {normalizeStore} from './runtime-state.mjs'
const reportMarker='MANBO_INSTALLER_FIXTURE_REPORT'
export async function runInstalledFixture({app,win,db,store,action,softwareUpdates,save,state,update,distribution}){
  const root=distribution.fixtureRoot,requestPath=path.join(root,'request.json'),reportPath=path.join(root,'report.json')
  let req
  const report=async fields=>{
    const result={marker:reportMarker,mode:distribution.mode,version:app.getVersion(),identity:app.getName(),productName:distribution.productName,windowTitle:win.getTitle(),
      executable:path.basename(process.execPath),appPath:app.getAppPath(),store,...fields}
    await fs.writeFile(reportPath+'.tmp',JSON.stringify(result,null,2));await fs.rename(reportPath+'.tmp',reportPath)
  }
  try{
    req=JSON.parse(await fs.readFile(requestPath,'utf8'))
    assert.ok(app.isPackaged&&app.getName()===distribution.exeName)
    assert.equal(win.getTitle(),distribution.productName)
    assert.equal(path.basename(process.execPath),distribution.exeName+'.exe')
    if(distribution.mode==='brand-fixture')assert.equal(softwareUpdates.view().status,'disabled')
    assert.equal(path.resolve(store).toLowerCase(),path.join(root,'profile').toLowerCase())
    if(req.phase==='seed'){
      assert.equal(db.sessions.length,0)
      Object.assign(db,{schemaVersion:5,key:'installer-synthetic-not-a-real-api-key',profile:'key-installer-fixture',models:['fixture-model'],active:'fixture-session',projects:[],profiles:{},sessions:[{
        id:'fixture-session',root:'',projectId:null,title:'安装升级历史夹具',titleCustomized:true,model:'fixture-model',archived:false,createdAt:1000,updatedAt:1000,
        messages:[{role:'user',turnId:'fixture-turn',text:'INSTALLER_SYNTHETIC_HISTORY'},{role:'assistant',model:'fixture-model',turnId:'fixture-turn',runState:'succeeded',text:'保留既有历史',tools:[]}],
        native:{version:1,scope:{profile:'key-installer-fixture',session:'fixture-session',root:''},data:{info:{id:'fixture-native',metadata:{manboSession:'fixture-session'}},messages:[{id:'native-fixture-msg',type:'user',text:'native synthetic transfer marker'}]}},recovery:[],changes:[],localEvents:[]
      }]})
      normalizeStore(db)
      // Match startup directory planning before snapshotting the synthetic history.
      assert.ok(planChat(db,db.sessions[0],root))
      assert.ok(await save())
      const cipher=await fs.readFile(path.join(store,'sessions.dat'))
      assert.ok(!cipher.includes(Buffer.from('INSTALLER_SYNTHETIC_HISTORY')))
      await fs.writeFile(path.join(root,'history.json'),JSON.stringify({sessions:db.sessions,profile:db.profile,active:db.active,cipherSHA256:createHash('sha256').update(cipher).digest('hex')}))
      await report({phase:'seed',historyPreserved:true,encrypted:true,ok:true});app.quit();return
    }
    const expected=JSON.parse(await fs.readFile(path.join(root,'history.json'),'utf8'))
    assert.equal(db.active,expected.active);assert.equal(db.profile,expected.profile)
    assert.deepEqual(JSON.parse(JSON.stringify(db.sessions)),expected.sessions)
    const cipher=await fs.readFile(path.join(store,'sessions.dat'))
    assert.ok(!cipher.includes(Buffer.from('INSTALLER_SYNTHETIC_HISTORY')),'history remains encrypted')
    if(req.phase!=='verify'||distribution.mode==='brand-fixture')assert.equal(createHash('sha256').update(cipher).digest('hex'),expected.cipherSHA256,'existing encrypted file unchanged')
    if(req.phase==='verify'){
      assert.equal(app.getVersion(),req.version)
      await report({phase:'verify',historyPreserved:true,encrypted:true,ok:true});app.quit();return
    }
    assert.equal(app.getVersion(),req.version)
    await action('updateCheck')
    if(req.phase==='bootstrapCurrent'||req.phase==='currentAfterMigration'){
      assert.equal(distribution.mode,req.phase==='bootstrapCurrent'?'ed25519-fixture':'fixture')
      assert.equal(softwareUpdates.view().status,'current')
      assert.equal(softwareUpdates.view().downloadAllowed,false)
      assert.equal(softwareUpdates.view().installAllowed,false)
      assert.ok(!softwareUpdates.evidence().downloaded)
      assert.equal(softwareUpdates.evidence().metrics,null)
      await report({phase:req.phase,historyPreserved:true,encrypted:true,status:softwareUpdates.view().status,ok:true});app.quit();return
    }
    if(req.phase==='badManifest'){
      assert.equal(softwareUpdates.view().status,'error');assert.equal(softwareUpdates.view().installAllowed,false)
      await report({phase:req.phase,historyPreserved:true,status:softwareUpdates.view().status,ok:true});app.quit();return
    }
    if(req.phase==='replayOld'||req.phase==='replayTemporary'){
      assert.equal(distribution.mode,req.phase==='replayOld'?'ed25519-fixture':'fixture')
      assert.equal(softwareUpdates.view().status,'error',req.phase==='replayOld'?'previously accepted B manifest establishes a persistent version floor':'formal trust must not accept even a higher temporary manifest')
      assert.equal(softwareUpdates.view().downloadAllowed,false)
      assert.equal(softwareUpdates.view().installAllowed,false)
      assert.ok(!softwareUpdates.evidence().downloaded)
      assert.equal(softwareUpdates.evidence().metrics,null)
      await report({phase:req.phase,historyPreserved:true,encrypted:true,status:softwareUpdates.view().status,ok:true});app.quit();return
    }
    assert.equal(softwareUpdates.view().status,'available',JSON.stringify({state:softwareUpdates.view(),evidence:softwareUpdates.evidence()}))
    await action('updateDownload')
    if(req.phase==='badInstaller'){
      assert.equal(softwareUpdates.view().status,'error');assert.equal(softwareUpdates.view().installAllowed,false)
      await report({phase:req.phase,historyPreserved:true,status:softwareUpdates.view().status,evidence:softwareUpdates.evidence(),ok:true});app.quit();return
    }
    assert.equal(softwareUpdates.view().status,'ready',JSON.stringify({state:softwareUpdates.view(),evidence:softwareUpdates.evidence()}))
    assert.equal(softwareUpdates.view().version,req.nextVersion)
    const evidence={...softwareUpdates.evidence(),trustMode:softwareUpdates.view().trustMode,targetTrustMode:softwareUpdates.view().targetTrustMode}
    if(distribution.mode==='ed25519-fixture'){
      assert.equal(evidence.trustMode,'ed25519')
      assert.equal(evidence.targetTrustMode,req.expectMigration?'authenticode':'ed25519')
      assert.equal(evidence.metrics.rangeRequests,0)
      assert.equal(evidence.metrics.rangeBytes,0)
      assert.ok(evidence.metrics.fullRequests>=1&&evidence.metrics.fullBytes>0,'real unsigned update requires full download')
      if(req.phase==='decline'){
        let prompted=0
        dialog.showMessageBox=async()=>{prompted++;return {response:0,checkboxChecked:false}}
        await action('updateInstall')
        assert.equal(prompted,1,'decline must go through real install confirmation')
        assert.equal(softwareUpdates.view().status,'ready')
        assert.equal(app.getVersion(),req.version)
        const unchanged=await fs.readFile(path.join(store,'sessions.dat'))
        assert.equal(createHash('sha256').update(unchanged).digest('hex'),expected.cipherSHA256)
        await report({phase:req.phase,historyPreserved:true,encrypted:true,confirmation:'declined',status:softwareUpdates.view().status,evidence,ok:true});app.quit();return
      }
      if(req.phase==='replacedInstaller'){
        // Damage only the exact downloaded fixture payload in the synthetic
        // pending directory. The real app must revalidate before launching.
        const downloaded=path.resolve(evidence.downloaded)
        const pending=path.join(root,'cache','manbo-agent-fixture-'+distribution.appId.split('.').at(-1)+'-updater','pending')
        assert.equal(path.dirname(downloaded).toLowerCase(),pending.toLowerCase())
        assert.equal(path.basename(downloaded),distribution.artifactPrefix+'-Setup-'+req.nextVersion+'-x64.exe')
        assert.equal(path.resolve(await fs.realpath(downloaded)).toLowerCase(),downloaded.toLowerCase())
        assert.ok((await fs.lstat(downloaded)).isFile())
        const handle=await fs.open(downloaded,'r+')
        try{
          const bytes=Buffer.alloc(1)
          assert.equal((await handle.read(bytes,0,1,0)).bytesRead,1)
          bytes[0]^=1
          assert.equal((await handle.write(bytes,0,1,0)).bytesWritten,1)
          await handle.sync()
        }finally{await handle.close()}
        let prompted=0
        dialog.showMessageBox=async()=>{prompted++;return {response:1,checkboxChecked:false}}
        await action('updateInstall')
        assert.equal(prompted,1,'tamper test must approve the real install confirmation')
        assert.equal(softwareUpdates.view().status,'error')
        assert.equal(softwareUpdates.view().installAllowed,false)
        assert.equal(app.getVersion(),req.version)
        const unchanged=await fs.readFile(path.join(store,'sessions.dat'))
        assert.equal(createHash('sha256').update(unchanged).digest('hex'),expected.cipherSHA256)
        await report({phase:req.phase,historyPreserved:true,encrypted:true,confirmation:'approved-but-rejected',status:softwareUpdates.view().status,evidence:softwareUpdates.evidence(),ok:true});app.quit();return
      }
    }
    assert.equal(req.phase,'upgrade')
    if(req.expectDifferential)assert.ok(evidence.metrics.rangeRequests>0&&evidence.metrics.fullRequests===0&&evidence.metrics.rangeBytes>0,'actual range differential required')
    await fs.writeFile(path.join(root,'upgrade-proof.json'),JSON.stringify(evidence,null,2))
    await fs.writeFile(requestPath,JSON.stringify({phase:'verify',version:req.nextVersion}))
    // Simulated affirmative response in the compiled fixture only, through
    // the real main IPC path/native confirmation/install/quit handler.
    dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})
    await action('updateInstall')
    if(softwareUpdates.view().status!=='installing')throw Error('Install handoff did not start')
    // Normal Electron updater now stops this process and launches the installed fixture.
  }catch(e){await report({phase:req?.phase||'unknown',ok:false,error:String(e.message||e).slice(0,420)});app.exit(1)}
}
