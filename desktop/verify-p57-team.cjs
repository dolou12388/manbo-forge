// Real Electron renderer checks. Only called from synthetic P51 tests, never in production.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
async function verifyP57Team({win,store,stage}){
  assert.match(path.basename(store),/^manbo-p3-test-/)
  assert.ok(['complete','auto','reopen','running'].includes(stage))
  const js=s=>win.webContents.executeJavaScript(s),pause=ms=>new Promise(r=>setTimeout(r,ms))
  const selector='.answer .tw-shell'
  async function render(fn,...args){
    return js('('+fn.toString()+')([...document.querySelectorAll('+JSON.stringify(selector)+')].at(-1),...'+JSON.stringify(args)+')')
  }
  async function until(fn,what){for(let i=0;i<60;i++){if(await fn())return;await pause(75)}throw Error('Team workspace: '+what)}
  const inspect=()=>render(el=>{
    if(!el)return null
    const q=s=>el.querySelector(s),t=s=>q(s)?.textContent||''
    return {open:el.open,report:t('.tw-report'),heading:t('h3'),model:t('.tw-meta'),selected:q('[aria-selected="true"]')?.dataset.member,
      marks:t('.tw-legend'),members:el.querySelectorAll('[role=tab]').length,reads:q('.tw-reads')?.open,log:t('.tw-read pre'),
      canStop:!!q('.stop-assistant'),layout:q('.tw-layout')?getComputedStyle(q('.tw-layout')).display:null,
      overflow:document.documentElement.scrollWidth>innerWidth+1,
      paneOut:q('.tw-pane')?q('.tw-pane').getBoundingClientRect().right>innerWidth+1:false,
      rawResultInClosed:!el.open&&!!q('.tw-report'),scrollableLog:!!q('.tw-read')}
  })
  async function click(sel){assert.ok(await render((el,s)=>{const n=el.querySelector(s);if(!n)return false;n.click();return true},sel),sel);await pause(80)}
  async function shot(name){
    await render(el=>el.scrollIntoView({block:'center'}))
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    win.webContents.invalidate();await pause(180)
    const image=await win.webContents.capturePage()
    assert.ok(image.getSize().width>500);fs.writeFileSync(path.join(store,'p57-team-'+name+'.png'),image.toPNG())
  }
  await until(()=>render(el=>!!el),'renderer ready')
  let v=await inspect();assert.equal(v.open,false);assert.equal(v.rawResultInClosed,false)
  const before=win.getSize()
  try{
    if(stage==='complete'){win.setSize(1240,820);await pause(300)}
    await click('.tw-launch')
    v=await inspect();assert.ok(v.open);assert.equal(v.canStop,stage==='running')
    assert.equal(v.members,stage==='auto'?4:3)
    assert.match(v.marks,stage==='auto'?/3 \/ 3 完成/:stage==='running'?/2 位分析中/:stage==='reopen'?/2 已停止/:/2 \/ 2 完成/)
    if(stage==='complete'){
      assert.equal(v.layout,'grid');assert.equal(v.report,'P53_REPORT_A');assert.match(v.heading,/P53_FIRST/)
      assert.equal(v.reads,false);await click('.tw-reads > summary');await click('.tw-read > summary')
      v=await inspect();assert.equal(v.reads,true);assert.match(v.log,/read_file.*src\/file\.txt/)
      await shot('wide');await click('[data-member="1"]')
      v=await inspect();assert.equal(v.report,'P53_REPORT_B');assert.equal(v.scrollableLog,false)
      await render(el=>el.querySelector('[data-member="1"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true})))
      await until(async()=>(await inspect()).selected==='-1','switch to lead with keyboard')
      assert.equal((await inspect()).report,'');await click('.tw-jump')
      await until(async()=>!(await inspect()).open,'collapse when revealing real response')
      assert.equal(await js('document.activeElement.textContent.trim()'),'P53_MERGED')
      await click('.tw-launch')
      win.setSize(760,560);await pause(300);await click('[data-member="0"]')
      v=await inspect();assert.equal(v.layout,'block');assert.ok(!v.overflow&&!v.paneOut)
      assert.equal(v.report,'P53_REPORT_A');await shot('narrow')
    }else if(stage==='running'){
      assert.match(v.model,/分析中/);assert.equal(v.selected,'0')
      await click('[data-member="1"]');v=await inspect();assert.equal(v.canStop,true);assert.equal(v.selected,'1')
      await shot('running');await click('[data-member="0"]')
    }else if(stage==='auto'){
      for(let i=0;i<3;i++){await click('[data-member="'+i+'"]');assert.equal((await inspect()).report,'report-part-'+(i+1))}
      await shot('auto')
    }else{
      await click('[data-member="1"]');assert.equal((await inspect()).report,'');assert.equal((await inspect()).canStop,false)
    }
    await click('.tw-launch');assert.equal((await inspect()).open,false)
  }finally{if(stage==='complete'){win.setSize(...before);await pause(150)}}
  console.log('P57 TEAM WORKSPACE OK '+stage)
}
module.exports={verifyP57Team}
