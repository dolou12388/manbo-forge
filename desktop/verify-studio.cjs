// Dedicated offline development fixture. No real keys, users, model calls or OS files.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {dialog,shell}=require('electron'),{pathToFileURL}=require('node:url')
module.exports=async({win,db,state,action,update,store,app})=>{
  const phase=process.env.MANBO_V6_TEST_PHASE,dir=store+'-workspace',evidence=store+'-evidence',model='fixture-p73-studio',key='offline-fixture-key'
  assert.match(store,/^D:\\.*\\manbo-p3-test-[a-f0-9]{32}$/i)
  for(const p of [dir,evidence])fs.mkdirSync(p,{recursive:true})
  const [p1,p2]=(await import(pathToFileURL(path.join(__dirname,'../scripts/p681-fixture-image.mjs')))).syntheticPair()
  let submitted=0,edit=0,exports=0,deviceGrant=0,attachedBytes=null,priceReads=0,discoveryDelay=0,restricted=false,broken=false
  const deviceKey=n=>'mba_'+String(n).repeat(26)
  shell.openExternal=async url=>{assert.equal(url,'https://manbo.cloud/api/agent/authorize')}
  const receipt=path.join(evidence,'checkpoint.json'),exported=path.join(dir,'output.png')
  const otherModel='fixture-image-draw',rows=[{id:model,input_modalities:['text','image']},{id:'gpt-image-2'},{id:otherModel}],known=new Set(['/v1/models','/api/pricing','/v1/images/generations','/v1/images/edits','/api/agent/device','/api/agent/exchange','/api/agent/revoke'])
  global.fetch=async(input,o={})=>{
    const url=new URL(input?.url||input);assert.equal(url.origin,'https://api.manbo.cloud');assert.ok(known.has(url.pathname),url.pathname)
    const h=new Headers(o.headers)
    if(url.pathname==='/api/agent/device')return Response.json({device_code:'D'.repeat(52),user_code:'ABCDE23456',expires_in:600,interval:5})
    if(url.pathname==='/api/agent/exchange'){assert.equal(JSON.parse(o.body).device,'D'.repeat(52));deviceGrant++;return Response.json({access_token:deviceKey(deviceGrant===1?71:72),refresh_token:'F'.repeat(52),expires_in:1800,user_id:128,username:'测试用户'})}
    if(url.pathname==='/api/agent/revoke'){assert.equal(JSON.parse(o.body).refresh,'F'.repeat(52));return Response.json({revoked:true})}
    if(url.pathname==='/api/pricing'){
      assert.equal(h.get('authorization'),null);priceReads++
      if(discoveryDelay)await new Promise(r=>setTimeout(r,discoveryDelay))
      if(broken)return new Response('',{status:503})
      return Response.json({success:true,data:['gpt-image-2',otherModel].map(model_name=>({model_name,supported_endpoint_types:['image-generation']})),supported_endpoint:{'image-generation':{method:'POST',path:'/v1/images/generations'}}})
    }
    assert.ok(['Bearer '+key,'Bearer offline-fixture-key-B','Bearer '+deviceKey(71),'Bearer '+deviceKey(72)].includes(h.get('authorization')))
    if(url.pathname==='/v1/models')return Response.json({data:restricted?rows.filter(row=>row.id===model):rows},{headers:h.get('authorization')==='Bearer '+deviceKey(72)?{'X-Manbo-Forge-Image-Scopes':'images.generate,images.edit','X-Manbo-Forge-Image-Models':'gpt-image-2'}:{}})
    if(phase.endsWith('device'))assert.equal(h.get('authorization'),'Bearer '+deviceKey(72))
    if(phase==='p73-studio-failure')await new Promise(r=>setTimeout(r,55000))
    assert.equal(o.redirect,'error');assert.equal(o.method,'POST');submitted++
    if(url.pathname.endsWith('/edits')){
      const image=o.body.get('image[]');assert.equal(image.name,'reference.png');assert.deepEqual(Buffer.from(await image.arrayBuffer()),attachedBytes||p1);edit++
    }else {const body=JSON.parse(o.body);assert.equal(body.model,'gpt-image-2');assert.equal(body.n,1)}
    return Response.json({data:[{b64_json:(edit?p2:p1).toString('base64')}]})
  }
  dialog.showMessageBox=async()=>({response:0})
  dialog.showOpenDialog=async()=>({filePaths:[dir],canceled:false});dialog.showSaveDialog=async()=>{exports++;return {filePath:exported,canceled:false}}
  const apply=async(t,v)=>{await action(t,v);update()},session=()=>db.sessions.find(s=>s.id===db.active),js=c=>win.webContents.executeJavaScript(c),J=JSON.stringify
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),checks=[]
  async function until(f,why,ms=40000){const t=Date.now();while(Date.now()-t<ms){if(await f())return;await wait(70)}const a=session()?.messages.at(-1);throw Error(why+' '+J({state:a?.runState,error:a?.error,tools:a?.tools?.map(t=>[t.name,t.status,t.output?.slice(0,180)])}))}
  const pass=t=>{checks.push(t);console.log('P73 PASS '+t)}
  const click=sel=>until(()=>js('(()=>{const e=document.querySelector('+J(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),'click '+sel)
  const openStudioSettings=async()=>{
    await until(()=>js('document.querySelector(".conversation-stage")?.dataset.dropSession==='+J(db.active)),'current signed-in conversation')
    await click('#settings-open')
    await until(()=>js('!!document.querySelector("dialog.preferences[open] #image-studio-enabled")'),'image studio settings actually open')
  }
  const pickerCount=()=>js('document.querySelector("#image-studio-model")?.options.length||0')
  const studioStatus=()=>js('document.querySelector("#image-studio-status")?.textContent||""')
  const pickerUsable=()=>js('(()=>{const e=document.querySelector("#image-studio-model");if(!e||e.disabled)return false;e.focus();return document.activeElement===e})()')
  const list=async()=>{const r=await js('window.manbo.artifacts.list('+J(db.active)+')');assert.ok(!r.error,r.error);return r.items}
  async function send(txt,grant=true,failAfter=false){
    const s=session(),n=s.messages.length;let approvals=0,seen=new Set()
    await until(()=>js('(()=>{const t=document.querySelector(".composer textarea");if(!t||document.querySelector(".conversation-stage")?.dataset.dropSession!=='+J(s.id)+')return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+J(txt)+');t.dispatchEvent(new Event("input",{bubbles:true}));return true})()'),'fill')
    await click('#send')
    await until(async()=>{
      const a=state().approval
      if(a&&!seen.has(a.id)){assert.equal(a.kind,'image_studio');assert.match(a.detail,/gpt-image-2/);seen.add(a.id);approvals++;if(grant==='revoke')await apply('imageStudioEnabled',false);else await click(grant?'#allow':'#deny')}
      return s.messages.length===n+2&&!state().tasks.some(t=>t.id===s.id)&&s.messages.at(-1).runState!=='running'
    },'finish '+txt,failAfter?180000:80000)
    if(failAfter){assert.equal(s.messages.at(-1).runState,'failed');assert.match(s.messages.at(-1).error,/HTTP 503/)}
    else assert.equal(s.messages.at(-1).text,'P73_FIXTURE_DONE',J({txt,error:s.messages.at(-1).error,tools:s.messages.at(-1).tools.map(t=>({name:t.name,phase:t.phase,status:t.status,output:t.output}))}));assert.equal(approvals,['P73_DISABLED','P73_LEGACY'].includes(txt)?0:1,JSON.stringify(s.messages.at(-1).tools.map(t=>[t.name,t.phase,t.status,t.output])))
    return s.messages.at(-1)
  }
  try{
    if(phase==='p73-studio-failure'){
      if(db.key)await apply('logout');await apply('login',key);await apply('newChat');await apply('model',model);await apply('autoSessionTitles',false)
      if(!state().imageStudio.enabled)await apply('imageStudioEnabled',true)
      await apply('imageStudioRefresh');await apply('imageStudioPreference','gpt-image-2')
      const failed=await send('P73_POSTCHAT_FAIL',true,true);assert.equal(submitted,1);assert.equal(failed.tools[0].phase,'completed')
      assert.equal(state().studioArtifacts.length,1,'completed studio result is visible even while recovery is pending')
      await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'image actually renders inline despite following chat failure')
      assert.ok(await js('document.querySelector(".message-error")?.textContent.includes("图片已保存")'))
      const [g]=await list();assert.equal(g.versions.length,1)
      assert.ok(session().recovery.length>0);fs.writeFileSync(path.join(evidence,'failure.json'),J({owner:db.active,native:session().native.data.info.id,version:g.versions[0].id}))
      await wait(350);fs.writeFileSync(path.join(evidence,'studio-inline-failed-chat.png'),(await win.webContents.capturePage()).toPNG())
      pass('55s image success and committed result, simulated subsequent ManboAPI HTTP 503: inline result and accurate error, one paid submission')
    }else if(phase==='p73-studio-failure-reopen'){
      const rec=JSON.parse(fs.readFileSync(path.join(evidence,'failure.json'),'utf8'))
      assert.equal(db.active,rec.owner);assert.equal(session().native.data.info.id,rec.native);assert.equal((await list())[0].versions[0].id,rec.version);assert.equal(submitted,0)
      await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'old stored image rendered inline immediately on recovery')
      await click('#resume');await until(()=>session().messages.at(-1).text==='P73_RESUME_OK'&&!state().tasks.length,'real SDK resume without new image')
      const u=session().messages.at(-2),a=session().messages.at(-1);assert.equal(u.localResume,1);assert.equal(u.text,'继续上次任务');assert.equal(a.runState,'succeeded')
      await until(()=>js('!!document.querySelector(".resume-marker")'),'resume marker rendered')
      assert.ok(await js('!document.body.innerText.includes("根据本机操作记录先核对已执行和结果未知事项")'))
      assert.equal(await js('document.querySelectorAll(".studio-chat-image img").length'),1);assert.equal(submitted,0);assert.equal((await list())[0].versions.length,1)
      await until(()=>js('document.body.innerText.includes("P73_RESUME_OK")&&!document.querySelector(".resume-notice #resume")'),'completed resume is displayed');await wait(350)
      fs.writeFileSync(path.join(evidence,'studio-resume.png'),(await win.webContents.capturePage()).toPNG());pass('cold recovery shows previously stored image and native safe resume without prompt bubble, duplicate paid calls or artifact replacement')
    }else if(phase.endsWith('device')){
      await apply('logout');await apply('browser');assert.equal(db.profile,'user-128');await apply('model',model);await apply('autoSessionTitles',false)
      assert.equal(state().imageStudio.enabled,false);await apply('imageStudioEnabled',true)
      await openStudioSettings();await until(async()=>(await studioStatus()).includes('当前设备尚未授权生图'),'clear legacy device reason without fake options')
      assert.equal(await pickerCount(),1);const before=priceReads;assert.equal(await pickerUsable(),true);await wait(150);assert.equal(priceReads,before)
      fs.writeFileSync(path.join(evidence,'studio-legacy.png'),(await win.webContents.capturePage()).toPNG())
      await click('#settings-back');pass('legacy authorization reason is visible and focus no longer triggers another read')
      const legacy=await send('P73_LEGACY');assert.equal(submitted,0);assert.equal(legacy.tools.length,1);assert.match(legacy.tools[0].output,/设备授权尚未开放/);pass('legacy device authorization cannot submit image calls and has no automatic API Key fallback')
      await apply('logout');await apply('browser');assert.equal(deviceGrant,2);await apply('model',model);await apply('imageStudioRefresh');assert.deepEqual(state().imageStudio.models,[{id:'gpt-image-2',generate:true,edit:true}])
      await apply('imageStudioPreference','gpt-image-2');await send('P73_DEVICE');assert.equal(submitted,1);assert.equal((await list()).length,1);pass('new opted-in device scope and allowed model intersection -> rootless native SDK call, user fee approval and trusted image')
      const uiImport=await js('window.manbo.images.import('+J(db.active)+',{mime:"image/png",bytes:Uint8Array.from(atob('+J(p1.toString('base64'))+'),c=>c.charCodeAt(0))})')
      assert.ok(!uiImport?.error,uiImport?.error);await until(()=>state().imageDraft?.length===1,'normalized current-turn reference')
      const refId=state().imageDraft[0].id,view=await js('window.manbo.images.preview('+J(db.active)+','+J(refId)+',true)');assert.ok(!view.error,view.error)
      const {inspectImage}=await import(pathToFileURL(path.join(__dirname,'attachments/image-format.mjs')));attachedBytes=inspectImage(Buffer.from(Object.values(view.bytes)),view.mime).clean
      await send('P73_EDIT_ATTACHMENT');assert.equal(submitted,2);assert.equal(edit,1);assert.equal((await list()).length,2);pass('real normalized user attachment A1 -> distinct reference edit result without arbitrary file reads')
    }else if(phase.endsWith('reopen')){
      const data=JSON.parse(fs.readFileSync(receipt,'utf8'));assert.equal(state().imageStudio.enabled,true);assert.equal(state().imageStudio.preferred,'gpt-image-2');assert.equal(db.active,data.owner);assert.equal((await list())[0].versions.length,2)
      assert.equal(session().native.data.info.id,data.native);assert.equal(submitted,0);assert.equal(state().studioArtifacts.length,2);await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'historical image rendered inline');pass('restart recovers encrypted versions with no paid replay')
      assert.equal(state().imageStudio.models.length,0);await openStudioSettings()
      await until(async()=>await pickerCount()===3,'reopening settings automatically discovers authorized models')
      assert.equal(priceReads,1);assert.equal(await js('document.querySelector("#image-studio-model").value'),'gpt-image-2')
      assert.equal(await pickerUsable(),true);await wait(120);assert.equal(priceReads,1)
      await click('#settings-back');pass('cold settings open loads roster automatically, keeps chosen model and focusing does not refetch')
    }else{
      await apply('login',key);await apply('folder');await apply('model',model);await apply('autoSessionTitles',false)
      assert.equal(state().imageStudio.enabled,false);await click('#settings-open');await until(()=>js('!!document.querySelector("dialog.preferences[open] #image-studio-enabled")'),'general settings');assert.equal(await js('document.querySelector("#image-studio-enabled").checked'),false)
      discoveryDelay=800
      await click('#image-studio-enabled');await until(async()=>(await studioStatus()).includes('正在获取'),'initial authorized discovery')
      assert.equal(await pickerUsable(),true,'active picker must not disable itself during catalogue load')
      await until(async()=>await pickerCount()===3,'live authorized model picker')
      await wait(120);assert.equal(priceReads,1,'focus never re-fetches');discoveryDelay=0
      assert.deepEqual(state().imageStudio.models.map(x=>x.id).sort(),[otherModel,'gpt-image-2'].sort())
      await js('(()=>{const e=document.querySelector("#image-studio-model");e.value="gpt-image-2";e.dispatchEvent(new Event("change",{bubbles:true}))})()');await until(async()=>state().imageStudio.preferred==='gpt-image-2'&&await js('document.querySelector("#image-studio-model").value')==='gpt-image-2','independent preference and displayed selection')
      fs.writeFileSync(path.join(evidence,'studio-settings.png'),(await win.webContents.capturePage()).toPNG())
      await click('#settings-back');pass('new account defaults off, user picks a separate image model from two authorized models')
      await send('P73_REVOKE','revoke');assert.equal(submitted,0);assert.equal(state().imageStudio.enabled,false);await send('P73_DISABLED');assert.equal(submitted,0);await apply('imageStudioEnabled',true);pass('disabling while awaiting approval prevents submission; reused native runtime no longer has the tool')
      await apply('permission','full');assert.equal(state().permission.mode,'full')
      const denied=await send('P73_DENY',false);assert.equal(submitted,0);assert.equal(denied.tools[0].decision,'denied');assert.equal((await list()).length,0)
      const ok=await send('P73_REPEAT');assert.equal(submitted,1);assert.equal(ok.tools[0].decision,'allowed');assert.equal(ok.tools.length,2)
      const original=(await list())[0];assert.equal(original.source,'studio');assert.equal(original.versions.length,1)
      assert.match(ok.tools[1].status,/未重复提交/);assert.match(ok.tools[1].output,/本轮已有已保存图像/)
      await until(()=>js('!!document.querySelector(".studio-chat-image img")?.naturalWidth'),'generated inline image')
      pass('normal chat -> real SDK tool -> approval, denial, duplicate returns existing receipt and actual inline preview')
      await click('#artifact-toggle');await until(()=>js('!!document.querySelector("#artifact-preview img")?.naturalWidth'),'actual rendered image')
      await click('#artifact-export');await until(()=>fs.existsSync(exported),'export bytes');assert.deepEqual(fs.readFileSync(exported),p1);assert.equal(exports,1)
      await click('#artifact-edit-image')
      const prompt=await js('document.querySelector(".composer textarea").value');assert.ok(prompt.includes(original.versions[0].reference))
      await send(prompt+'蓝色');assert.equal(submitted,2);assert.equal(edit,1)
      const edited=(await list())[0];assert.equal(edited.id,original.id);assert.equal(edited.versions.length,2);assert.equal(state().studioArtifacts.length,2);assert.equal(edited.versions[1].id,original.latestVersionId)
      await click('#artifact-toggle');await until(()=>js('!!document.querySelector("#artifact-preview img")?.naturalWidth'),'edited preview')
      fs.writeFileSync(path.join(evidence,'studio-preview.png'),(await win.webContents.capturePage()).toPNG())
      pass('P72 real preview, original-byte export, continue-edit from selected version -> multipart edit -> v2')
      const owner=db.active,native=session().native.data.info.id;assert.ok(!JSON.stringify(session().native).includes(p1.toString('base64')))
      assert.ok(!JSON.stringify(state()).includes(p1.toString('base64')))
      await apply('projectNew',session().projectId);assert.equal((await list()).length,0)
      const invalid=await js('window.manbo.artifacts.preview('+[owner,edited.id,edited.latestVersionId,1].map(J).join(',')+')');assert.ok(invalid.error)
      await apply('select',owner);await apply('logout');await apply('login','offline-fixture-key-B');assert.equal(state().imageStudio.enabled,false);assert.equal(state().imageStudio.preferred,'')
      restricted=true;await apply('imageStudioEnabled',true);await openStudioSettings()
      try{await until(async()=>(await studioStatus()).includes('当前凭证无可用生图模型'),'empty authorized roster distinct from missing device scope',10000)}catch(e){throw Error(e.message+' '+J({image:state().imageStudio,hint:await studioStatus(),pickerCount:await pickerCount(),priceReads}))}
      assert.equal(await pickerCount(),1);assert.equal(await pickerUsable(),true)
      restricted=false;broken=true;await click('#image-studio-refresh');await until(async()=>(await studioStatus()).includes('获取模型失败'),'network failure reason')
      assert.equal(await pickerCount(),1);broken=false;await click('#image-studio-refresh');await until(async()=>await pickerCount()===3,'explicit refresh recovers authorized roster without relogin')
      assert.equal(await pickerUsable(),true);await click('#settings-back');await apply('imageStudioEnabled',false);pass('restricted API Key roster and temporary discovery failure distinct; explicit refresh restores dropdown')
      await apply('logout');await apply('login',key);await apply('select',owner);assert.equal(state().imageStudio.preferred,'gpt-image-2');assert.equal(state().imageStudio.enabled,true)
      const ciphertext=fs.readFileSync(path.join(store,'sessions.dat'));assert.ok(!ciphertext.includes(Buffer.from(p1.toString('base64'))))
      fs.writeFileSync(receipt,J({owner,native}));pass('cross-session denial, no raw image in model/renderer state, encrypted local persistence')
    }
    fs.writeFileSync(path.join(evidence,phase+'.json'),J({checks,submitted,edit,exports}));console.log('P73 STUDIO OK '+phase);app.quit()
  }catch(e){console.error(e.stack);throw e}
}
