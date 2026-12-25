// Bundled ONLY into individually named installer fixtures. Never imported
// by the real installer. Exercises the packaged main process and updater.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {dialog} from 'electron'
import {normalizeStore} from './runtime-state.mjs'
const reportMarker='MANBO_INSTALLER_FIXTURE_REPORT'
export async function runInstalledFixture({app,win,db,store,action,softwareUpdates,save,state,update,distribution}){
  const root=distribution.fixtureRoot,requestPath=path.join(root,'request.json'),reportPath=path.join(root,'report.json')
  let req
  const report=async fields=>{
    const result={marker:reportMarker,version:app.getVersion(),identity:app.getName(),productName:distribution.productName,windowTitle:win.getTitle(),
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
      normalizeStore(db);assert.ok(await save())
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
    if(req.phase==='badManifest'){
      assert.equal(softwareUpdates.view().status,'error');assert.equal(softwareUpdates.view().installAllowed,false)
      await report({phase:req.phase,historyPreserved:true,status:softwareUpdates.view().status,ok:true});app.quit();return
    }
    assert.equal(softwareUpdates.view().status,'available',JSON.stringify({state:softwareUpdates.view(),evidence:softwareUpdates.evidence()}))
    await action('updateDownload')
    if(req.phase==='badInstaller'){
      assert.equal(softwareUpdates.view().status,'error');assert.equal(softwareUpdates.view().installAllowed,false)
      await report({phase:req.phase,historyPreserved:true,status:softwareUpdates.view().status,evidence:softwareUpdates.evidence(),ok:true});app.quit();return
    }
    assert.equal(req.phase,'upgrade')
    assert.equal(softwareUpdates.view().status,'ready',JSON.stringify({state:softwareUpdates.view(),evidence:softwareUpdates.evidence()}))
    const evidence=softwareUpdates.evidence()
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
