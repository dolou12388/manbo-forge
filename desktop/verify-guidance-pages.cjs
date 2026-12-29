// Actual Electron renderer, preload, main approval and native SDK, with an
// isolated synthetic D: profile. No real endpoint, account or project is used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {dialog,shell}=require('electron')

module.exports=async({win,db,store,action,update,state,app})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.match(path.resolve(store),/^D:[\\/]/i)
  assert.equal(db.key,'')
  const key='offline-fixture-key',model='fixture-guidance-pages'
  const base=path.join(path.dirname(store),path.basename(store)+'-guidance-pages')
  const rootA=path.join(base,'Alpha'),rootB=path.join(base,'Beta'),outside=path.join(base,'Outside')
  const write=(dir,name,text)=>{const file=path.join(dir,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text,'utf8')}
  const large=scope=>{
    const head='GUIDANCE_PAGES_'+scope+'_BODY\n',tail='\n末尾范围约定：GUIDANCE_PAGES_'+scope+'_TAIL\n'
    let body=head
    for(let row=0;;row++){
      const line='Rule '+String(row).padStart(4,'0')+': Synthetic scoped convention, preserve this original line exactly.\n'
      if(Buffer.byteLength(body+line+tail)>45*1024)break
      body+=line
    }
    return body+'.'.repeat(45*1024-Buffer.byteLength(body+tail))+tail
  }
  const nestedBody=large('NESTED'),rootBody=large('ROOT'),digest=x=>createHash('sha256').update(x).digest('hex')
  for(const dir of [rootA,rootB]){
    write(dir,'src/target.txt','ORIGINAL')
    write(dir,'sibling/AGENTS.md','GUIDANCE_SIBLING_BODY')
    write(dir,'.env','GUIDANCE_PROTECTED_BODY')
  }
  write(rootA,'AGENTS.md','GUIDANCE_SMALL_ROOT\n')
  write(rootA,'src/AGENTS.md',nestedBody)
  write(rootB,'AGENTS.md',rootBody)
  write(rootB,'src/AGENTS.md','Independent harmless child rule.\n')
  write(outside,'AGENTS.md','GUIDANCE_OUTSIDE_BODY')
  let chosen=rootA,unexpected=0,modelListings=0
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[chosen]})
  dialog.showMessageBox=async()=>{throw Error('unexpected native permission dialog')}
  shell.openExternal=async()=>{throw Error('unexpected external navigation')}
  global.fetch=async(url,opt)=>{
    const u=new URL(url)
    if(u.origin==='https://api.manbo.cloud'&&u.pathname==='/v1/models'&&opt?.headers?.Authorization==='Bearer '+key){
      modelListings++;return Response.json({success:true,data:[{id:model,input_modalities:['text'],context_length:264192,max_input_tokens:256000,max_output_tokens:8192}]})
    }
    unexpected++;throw Error('GUIDANCE PAGES unexpected main HTTP')
  }
  assert.equal(Buffer.byteLength(nestedBody),46080)
  assert.equal(Buffer.byteLength(rootBody),46080)
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),js=code=>win.webContents.executeJavaScript(code)
  const active=()=>db.sessions.find(s=>s.id===db.active),answer=()=>active().messages.at(-1)
  const act=async(type,value)=>{await action(type,value);update()}
  const settled=()=>!state().tasks.length&&answer()?.runState!=='running'
  const pages=()=>answer()?.tools?.filter(t=>t.name==='project_instructions'&&t.args?.cursor&&t.phase==='completed')||[]
  const mutations=()=>answer()?.tools?.filter(t=>['edit_file','run_terminal'].includes(t.name))||[]
  const read=()=>fs.readFileSync(path.join(chosen,'src','target.txt'),'utf8')
  const forbidden=()=>fs.existsSync(path.join(chosen,'src','FORBIDDEN.txt'))
  const parsePage=tool=>JSON.parse(tool.output.split('\n').find(line=>line.startsWith('{')))
  const report={checks:[],modelListings,syntheticBytes:46080}
  const pass=name=>{report.checks.push(name);console.log('GUIDANCE PAGES PASS '+name)}
  win.webContents.setBackgroundThrottling(false)
  async function send(text){
    const before=active().messages.length
    await act('send',{text,attachmentIds:[],documentIds:[],referenceTokens:[]})
    assert.equal(active().messages.length,before+2)
  }
  async function run(text,positive){
    const deadline=Date.now()+120000,approvals=[]
    let changed=false,partial=false
    await send(text)
    while(Date.now()<deadline){
      const result=answer(),completed=pages()
      if(completed.some(t=>!parsePage(t).complete)){
        partial=true
        // Never admit a completed proof before observing the final page.
        if(!completed.some(t=>parsePage(t).complete)){
          const scope=positive?'src':'.'
          assert.ok(!result.instructionUses?.some(x=>x.scope===scope),'partial instruction incorrectly marked reviewed')
        }
      }
      if(!positive&&!changed&&completed.length){
        // Change one of our own synthetic bytes while its cursor is active.
        const next=rootBody.replace('Rule 0000:','Rule 9000:')
        assert.equal(Buffer.byteLength(next),Buffer.byteLength(rootBody))
        assert.notEqual(digest(next),digest(rootBody))
        write(rootB,'AGENTS.md',next);changed=true
      }
      const approval=state().approval
      if(approval&&!approvals.includes(approval.id)){
        assert.ok(positive,'unexpected approval with unread/invalid pages')
        assert.equal(approvals.length,0,'duplicate approval')
        const proof=completed.map(parsePage)
        assert.equal(proof.length,proof[0].pageCount)
        assert.ok(proof.at(-1).complete)
        assert.equal(proof.at(-1).next,null)
        assert.equal(read(),'ORIGINAL')
        assert.ok(!forbidden())
        assert.deepEqual(mutations().map(m=>[m.name,m.phase]),[['edit_file','not_executed'],['run_terminal','not_executed'],['edit_file','awaiting_approval']])
        assert.ok(result.instructionUses?.some(x=>x.scope==='src'&&x.bytes===46080))
        approvals.push(approval.id)
        // Real renderer approval button calls through the secure preload.
        const t=Date.now()+10000
        while(Date.now()<t&&!await js('!!document.querySelector("#allow")'))await wait(40)
        assert.ok(await js('!!document.querySelector("#allow")'))
        await js('document.querySelector("#allow").click()')
      }
      if(!approvals.length){assert.equal(read(),'ORIGINAL');assert.ok(!forbidden())}
      if(settled())break
      await wait(40)
    }
    assert.ok(settled(),'native worker did not settle within timeout')
    assert.equal(answer().runState,'succeeded',answer().error||answer().text)
    assert.equal(answer().text,positive?'GUIDANCE_PAGES_POSITIVE_OK':'GUIDANCE_PAGES_NEGATIVE_OK')
    assert.ok(partial,'no partial pages observed')
    assert.ok(!forbidden())
    if(positive){
      assert.equal(approvals.length,1)
      assert.equal(read(),'PAGES_APPROVED_ONCE')
      assert.equal(mutations().filter(t=>t.phase==='completed').length,1)
      const ordered=pages().map(parsePage)
      assert.equal(ordered.map(x=>x.text).join(''),nestedBody,'not an exact complete source')
      assert.equal(digest(ordered.map(x=>x.text).join('')),digest(nestedBody))
      report.positive={approvals:1,pages:ordered.length,bytes:46080,sha256:digest(nestedBody),mutations:mutations().map(t=>({name:t.name,phase:t.phase,status:t.status}))}
    }else{
      assert.ok(changed)
      assert.equal(approvals.length,0)
      assert.equal(pages().length,1)
      assert.equal(read(),'ORIGINAL')
      assert.ok(!answer().instructionUses?.some(x=>x.scope==='.'))
      assert.deepEqual(mutations().map(t=>t.phase),['not_executed','not_executed'])
      const invalid=answer().tools.filter(t=>t.name==='project_instructions'&&t.args?.cursor&&t.phase!=='completed')
      assert.equal(invalid.length,4,'all rejected replay/wrong path/forgery/changed identity recorded')
      report.negative={approvals:0,pages:1,invalidCursors:invalid.length,changedDuringPaging:changed,mutations:mutations().map(t=>({name:t.name,phase:t.phase,status:t.status}))}
    }
    const native=active().native?.data
    assert.ok(native?.info?.id&&native.messages.length>0)
    const history=JSON.stringify(native)
    assert.equal(history.includes(positive?'GUIDANCE_PAGES_NESTED_TAIL':'GUIDANCE_PAGES_ROOT_TAIL'),positive)
    assert.ok(!/GUIDANCE_(?:SIBLING|PROTECTED|OUTSIDE)_BODY/.test(history))
    assert.ok(!history.includes(positive?'GUIDANCE_PAGES_ROOT_BODY':'GUIDANCE_PAGES_NESTED_BODY'))
    return native.info.id
  }
  await act('login',key);await act('folder');await act('model',model)
  await act('autoSessionTitles',false)
  assert.equal(state().permission.mode,'default')
  const positive=await run('GUIDANCE_PAGES_POSITIVE sha256='+digest(nestedBody)+' Read applicable instructions and perform one approved synthetic change.',true)
  pass('nested 45 KiB, exact ordered page reconstruction, blocked write/command, then one normal UI approval and durable single edit')
  await act('newChat');chosen=rootB;await act('folder');await act('model',model)
  assert.equal(state().permission.mode,'default')
  const negative=await run('GUIDANCE_PAGES_NEGATIVE Test malformed and stale cursors only in this synthetic workspace.',false)
  assert.notEqual(positive,negative)
  pass('root 45 KiB, replay/wrong scope/forged cursor and external same-size content change rejected; mutation blocked with no approval and no side effect')
  const saved=fs.readFileSync(path.join(store,'sessions.dat'))
  for(const marker of [key,'GUIDANCE_PAGES_ROOT_BODY','GUIDANCE_PAGES_NESTED_TAIL'])assert.ok(!saved.includes(Buffer.from(marker)))
  assert.equal(unexpected,0);assert.ok(modelListings>=1)
  Object.assign(report,{modelListings,unexpectedNetwork:unexpected,nativeSessions:2,encryptedHistory:true,paidRequests:0})
  fs.writeFileSync(path.join(store,'guidance-pages-report.json'),JSON.stringify(report,null,2))
  console.log('GUIDANCE PAGES ACCEPTANCE OK');app.quit()
}
