// True Electron + installed SDK + real isolated Chromium; only the fixture
// network transport and model SSE are synthetic. No user profile or paid call.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({win,db,state,action,update,js,click,until,wait,send,settled,answer,select,store,app,aid,bid})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const fixture=require('./p62-browser-fixture.cjs')
  const b=()=>state().interaction.browser
  async function approved(allow,title,detail){
    await until(()=>state().approval?.kind==='browser','browser approval '+title)
    const a=state().approval;assert.equal(a.title,title)
    if(detail)assert.match(a.detail,detail)
    assert.match(a.policyReason,/逐项/)
    await until(()=>js('!!document.querySelector("#allow")'),'visible browser approval')
    await click(allow?'#allow':'#deny')
    await until(()=>state().approval?.id!==a.id,'approval resolved')
  }
  try{
    await select(aid);await action('interactionBrowserEnable',false);update();await send('P62_BROWSER_DISABLED');await settled('P62_DISABLED_OK')
    await action('interactionBrowserEnable',true);update();assert.equal(b().enabled,true)
    await action('interactionBrowserVision',true);update();assert.equal(b().vision,true)
    await send('P62_BROWSER_DYNAMIC')
    await approved(true,'打开网页',/guide\.example\.org/)
    await approved(true,'读取网页')
    await approved(true,'输入网页内容',/Orchid/)
    await approved(true,'读取网页')
    await approved(true,'选择网页选项',/Green/)
    await approved(true,'读取网页')
    await approved(true,'点击网页元素',/Submit project/)
    await approved(true,'批准网页网络提交',/Orchid/)
    await approved(true,'读取网页')
    await approved(true,'网页截图')
    await settled('P62_DYNAMIC_OK')
    assert.deepEqual(fixture.writes,['{"title":"Orchid","theme":"Green"}'])
    assert.ok(answer().tools.some(t=>t.name==='browser_screenshot'&&t.phase==='completed'))
    assert.ok(!JSON.stringify(answer().tools).includes('Orchid'))
    assert.ok(!JSON.stringify(answer().tools).includes('data:image/png'))
    const s=db.sessions.find(x=>x.id===aid)
    const raw=JSON.stringify(s.native?.data)
    if(/data:image\/png;base64,/.test(raw)){
      // Report only data shape, never screenshot bytes; no personal input.
      const shapes=[]
      function walk(v,path=[]){
        if(!v||typeof v!=='object')return
        for(const [k,x] of Object.entries(v)){
          if(typeof x==='string'&&x.includes('data:image/png;base64,'))shapes.push({path:[...path,k].join('.'),keys:Object.keys(v),type:v.type})
          else if(typeof x==='object')walk(x,[...path,k])
        }
      }
      walk(s.native.data);console.log('P62_SNAPSHOT_MEDIA_SHAPE '+JSON.stringify(shapes))
    }
    assert.ok(!raw.includes('data:image/png;base64,'),'no persisted screenshot pixels')
    await action('interactionBrowserVision',false);update()
    await send('P62_BROWSER_DENY')
    await approved(true,'读取网页')
    await approved(true,'点击网页元素',/Reject remote change/)
    await approved(false,'批准网页网络提交',/rejected/)
    await settled('P62_DENY_OK')
    assert.equal(fixture.writes.length,1,'no denied POST')
    await send('P62_BROWSER_AGENT_TAKEOVER')
    await approved(true,'请求用户接管浏览器',/手动/)
    await settled('P62_AGENT_TAKEOVER_OK')
    assert.equal(b().takeover,true)
    await send('P62_BROWSER_DISABLED_WHILE_TAKEOVER');await settled('P62_DISABLED_OK')
    await action('interactionBrowser',{action:'release'});update();assert.equal(b().takeover,false)
    await send('P62_BROWSER_MANUAL_TAKEOVER')
    await until(()=>state().approval?.kind==='browser','pending browser observation')
    assert.equal(b().runAccess,true)
    await action('interactionBrowser',{action:'takeover'});update()
    assert.equal(b().takeover,true);assert.equal(b().runAccess,false)
    await settled('P62_MANUAL_TAKEOVER_OK')
    await action('interactionBrowser',{action:'release'});update()
    await action('interactionBrowser',{action:'close'});update();assert.equal(b().open,false)
    await select(bid);assert.equal(b().enabled,true);assert.equal(b().open,false);assert.equal(b().vision,false)
    console.log('P62_INTERACTION_ELECTRON_OK')
  }finally{await Promise.resolve(action('interactionBrowserEnable',false)).catch(()=>{});fixture.close()}
  app.quit()
}
