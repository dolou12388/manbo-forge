// Isolated Electron→real SDK→synthetic transport. No actual user account/host.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{dialog}=require('electron')
module.exports=async({db,state,action,update,until,settled,answer,store,app})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  // Source workspace must not overlap even the synthetic app's protected store.
  const root=fs.mkdtempSync(path.join(path.dirname(store),'manbo-p58-policy-work-')),file=path.join(root,'unperformed.txt')
  const showDir=dialog.showOpenDialog,confirm=dialog.showMessageBox
  try{
    dialog.showOpenDialog=async()=>({filePaths:[root],canceled:false})
    await action('addProject');update()
    assert.equal(db.sessions.find(s=>s.id===db.active).root,root)
    dialog.showMessageBox=async(_win,opts)=>{assert.match(opts.message,/完整访问/);return {response:0}}
    await action('permission','full');update()
    assert.equal(state().permission.mode,'full');assert.equal(state().skills.conservative,false)
    const profile={name:'Policy fixture',model:'demo-1',capability:'CURRENT_ROLE_FIRST',enabled:true}
    await action('saveAgentProfile',profile)
    const id=state().agentProfiles.find(p=>p.name===profile.name).id
    for(const phase of ['FRESH','UPDATED','LATER']){
      if(phase==='UPDATED')await action('saveAgentProfile',{...profile,id,capability:'CURRENT_ROLE_SECOND'})
      const text='P58_ROSTER_POLICY_'+phase
      if(phase==='LATER')await action('send',text)
      else await action('autoSend',{text,mode:'roster',limit:1})
      update()
      await until(()=>!!state().approval,'explicit approval required in '+phase)
      assert.equal(state().permission.mode,'full')
      assert.match(state().approval.policyReason,/参考/)
      assert.equal(answer().localGuidance,true);assert.equal(answer().team,undefined)
      assert.equal(fs.existsSync(file),false)
      await action('approve',{id:state().approval.id,allow:false});update()
      await settled('P58_ROSTER_POLICY_OK')
      assert.equal(fs.existsSync(file),false);assert.equal(state().skills.conservative,true)
    }
    console.log('P58 ROSTER POLICY OK')
  }finally{dialog.showOpenDialog=showDir;dialog.showMessageBox=confirm;if(!fs.readdirSync(root).length)fs.rmdirSync(root)}
  app.quit()
}
