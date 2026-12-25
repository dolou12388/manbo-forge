const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
module.exports=async({phase,win,db,state,action,update,js,click,until,wait,input,select,store,app,aid,bid,cid} )=>{
  const alpha='p51-alpha-project',beta='p51-beta-project'
  const sel=(attr,id)=>'['+attr+'="'+id+'"]'
  const exists=selector=>js('!!document.querySelector('+JSON.stringify(selector)+')')
  const actual=id=>db.sessions.find(x=>x.id===id)
  const menu=async(kind,id,what)=>{await click(sel('data-'+kind+'-menu',id));await click('.side-context [data-action='+what+']')}
  async function shot(file,w,h){
    win.setSize(w,h);await wait(350);await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    assert.ok(await js('document.documentElement.scrollWidth<=innerWidth+1'),'page horizontal overflow')
    const bitmap=await win.webContents.capturePage();assert.ok(bitmap.getSize().width>=700)
    fs.writeFileSync(path.join(store,'p57-'+file+'.png'),bitmap.toPNG())
  }
  const openArchive=async()=>{await click('#settings-open');await click('#archive-open')}
  const goBack=async()=>click(await exists('dialog.preferences[open]')?'#settings-back':'#library-back')
  const ctrlK=()=>js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"k",ctrlKey:true}))')
  if(phase==='p51-library-reopen'){
    assert.equal(db.active,aid);assert.ok(db.projects.find(x=>x.id===beta).archived);assert.ok(actual(cid).archived)
    await openArchive();await until(()=>exists(sel('data-library-row',bid)),'archive survived restart')
    await input('#library-query','决策备忘');await until(()=>exists(sel('data-library-row',cid)),'archived chat after restart')
    assert.equal(actual(aid).messages[0].text,'帮我检查这一版的交互，列出最值得先改的地方。')
    assert.ok(!await js('document.body.textContent.includes("另一 API Key")'))
    console.log('P57 LIBRARY REOPEN OK');app.quit();return
  }
  // All records and UI text below belong to the synthetic fixture, never the real profile.
  assert.match(path.basename(store),/^manbo-p3-test-/)
  await action('renameProject',{id:alpha,name:'工作台改版'});await action('renameProject',{id:beta,name:'探索笔记'})
  await action('renameSession',{id:aid,title:'审阅工作台交互'});await action('renameSession',{id:bid,title:'筛选器草案'});await action('renameSession',{id:cid,title:'决策备忘'})
  const files=['desktop/ui.jsx','desktop/workspace.css','desktop/library.jsx','desktop/tasks.jsx']
  actual(aid).messages=[{role:'user',text:'帮我检查这一版的交互，列出最值得先改的地方。'},{role:'assistant',model:'demo-1',text:'归档入口现在位于设置，项目里的对话也能按标题找回。\n\n建议先走一遍完整路径：归档一条对话，切换项目，再通过搜索恢复。这样能同时检查导航是否清楚，以及恢复后是否回到正确的项目。',tools:files.map(label=>({name:'read_file',label,status:'已完成',output:'synthetic fixture'}))}]
  db.sessions.forEach(x=>{x.updatedAt=1798005000000});update()
  await openArchive();await until(()=>js('document.querySelector(".library-empty h2")?.textContent==="这里还没有归档内容"'),'zero archive entry')
  await goBack();await until(()=>exists('.operation-toggle'),'chat');assert.equal(await js('document.querySelector(".operation-toggle").getAttribute("aria-expanded")'),'false')
  await shot('conversation-wide',1240,820)
  await menu('session',cid,'archive');await until(()=>actual(cid).archived,'chat archived')
  await click('.library-feedback button');await until(()=>exists(sel('data-restore-row',cid)),'archive feedback links to matching row')
  await click(sel('data-restore-row',cid));await until(()=>!actual(cid).archived,'inline restore')
  assert.ok(await exists('.library-view'));await goBack()
  await click(sel('data-project-new',beta)); const child=db.active
  await action('renameSession',{id:child,title:'接口命名讨论'})
  await menu('session',child,'archive')
  await menu('project',beta,'archive');await menu('session',cid,'archive');await openArchive()
  await until(()=>exists(sel('data-library-row',bid)),'implicit child in archive')
  assert.ok(await js('document.querySelector('+JSON.stringify(sel('data-restore-row',bid))+').innerText.includes("恢复项目")'))
  assert.ok(await js('document.querySelector('+JSON.stringify(sel('data-library-row',child))+').innerText.includes("已单独归档")'))
  await shot('archive-wide',1240,820)
  await input('#library-query','筛选器');await until(()=>js('document.querySelectorAll(".library-row").length===1'),'query archived project child')
  await input('#library-query','');await click('[data-library-kind=project]');await until(()=>js('document.querySelectorAll(".library-row").length===1'),'project filter')
  await click(sel('data-library-row',beta)+' .library-info');await until(()=>js('document.querySelectorAll(".library-row").length===2'),'parent detail')
  await click(sel('data-restore-row',bid));await until(()=>!db.projects.find(x=>x.id===beta).archived,'restore archived project')
  assert.ok(actual(child).archived);assert.ok(!actual(bid).archived);
  await until(()=>exists(sel('data-restore-row',child)),'explicit child remains');await until(async()=>!await exists(sel('data-library-row',bid)),'inherited child leaves archive')
  await click(sel('data-restore-row',child));await until(()=>!actual(child).archived,'restore independently')
  await goBack();await ctrlK();await until(()=>exists('#library-query'),'keyboard global search')
  await input('#library-query','接口命名');await until(()=>exists(sel('data-library-row',child)),'find active child')
  await click(sel('data-library-row',child)+' .library-info');await until(()=>db.active===child,'search selection')
  assert.ok(!await exists('.library-view'));await shot('new-conversation',1240,820)
  await menu('project',beta,'archive');await select(aid)
  await openArchive();await shot('archive-narrow',760,560)
  assert.ok(await js('!!document.querySelector("dialog.preferences[open]")&&document.querySelector("#library-query").getBoundingClientRect().right<innerWidth'))
  await goBack();await until(async()=>!await exists('dialog.preferences[open]'),'return from archive settings')
  if(!await exists('.side'))await click('.main-header .sidebar-toggle')
  await until(()=>exists('.side #settings-open'),'narrow drawer settings entry')
  await openArchive();await goBack();await until(()=>exists('.thread'),'return to conversation')
  if(await exists('.rail-scrim'))await click('.rail-scrim')
  await shot('conversation-narrow',760,560)
  assert.equal(state().permission.mode,'default');assert.ok(db.projects.find(x=>x.id===alpha).archived===false)
  console.log('P57 LIBRARY OK');app.quit()
}

