// Real Electron + SDK and production native WebContentsView. Test-only model
// transport + proxy pinned to a synthetic local public-page origin.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
module.exports=async({phase,win,db,state,action,update,js,click,until,wait,send,settled,answer,select,store,app,aid,bid})=>{
  assert.match(path.basename(store),/^manbo-p3-test-/)
  const fixture=require('./p62-browser-fixture.cjs')
  const b=()=>state().interaction.browser,guests=()=>win.contentView.children.filter(v=>v.webContents&&v.webContents!==win.webContents)
  const approve=async allow=>{
    await until(()=>state().approval?.kind==='browser','browser approval')
    assert.equal(b().nativeVisible,false,'trusted approval cannot be occluded')
    await until(()=>js('!!document.querySelector("#allow")'),'approval UI ready')
    assert.equal(await js('document.querySelectorAll(".browser-review #allow").length'),1)
    assert.equal(await js('!!document.querySelector(".shade")'),false)
    if(!b().open){
      assert.equal(await js('!!document.querySelector(".bottom .browser-review")'),true)
      assert.equal(guests().length,0)
      assert.equal(fixture.wire.length,0)
    }
    await click(allow?'#allow':'#deny')
    await until(()=>!state().approval,'approval resolved')
  }
  try{
    if(phase==='p51-p63-browser-reopen'){
      assert.equal(db.browserAllowed,false);assert.equal(b().allowed,false);assert.equal(b().enabled,false);assert.equal(guests().length,0)
      await send('P63_BROWSER_DISABLED_REOPEN');await settled('P63_DISABLED_OK')
      assert.equal(fixture.wire.length,0);assert.equal(guests().length,0)
      console.log('P63_GLOBAL_DENY_REOPEN_OK');return
    }
    await select(aid)
    assert.equal(b().allowed,true);assert.equal(b().enabled,true);assert.equal(b().open,false);assert.equal(b().vision,false);assert.equal(b().embedded,true)
    await send('P63_BROWSER_IDLE');await settled('P63_IDLE_OK');assert.equal(fixture.wire.length,0);assert.equal(guests().length,0)
    await send('P63_BROWSER_DENY')
    await until(()=>state().approval?.kind==='browser','first proposed open')
    assert.equal(guests().length,0);assert.equal(fixture.wire.length,0)
    await approve(false);await settled('P63_DENY_OK')
    assert.equal(guests().length,0);assert.equal(fixture.wire.length,0)
    await send('P63_BROWSER_AUTO');await approve(true);await approve(true);await settled('P63_AUTO_OK')
    assert.equal(guests().length,1);assert.equal(b().open,true);assert.equal(b().visible,true);assert.ok(fixture.wire.length>0)
    const child=guests()[0],wc=child.webContents
    assert.match(await wc.executeJavaScript('document.body.innerText'),/P62_DYNAMIC_FIXTURE/)
    await send('P63_BROWSER_CROSS')
    await approve(true)
    await until(()=>js('!!document.querySelector("#allow-site-read")'),'first site')
    await click('#allow-site-read')
    await until(()=>state().approval?.detail.includes('other.example.org'),'new site navigation')
    await approve(true)
    await until(()=>state().approval?.readOrigin==='http://other.example.org','new origin requires a fresh grant')
    assert.equal(b().siteRead.origin,'http://guide.example.org')
    await approve(true);await settled('P63_AUTO_OK')
    assert.equal(b().siteRead,undefined)
    await send('P63_BROWSER_SITE')
    await until(()=>state().approval?.kind==='browser','navigation requires approval')
    assert.equal(state().approval.readOrigin,undefined)
    await approve(true)
    await until(()=>js('!!document.querySelector("#allow-site-read")'),'explicit site read')
    assert.equal(state().approval.readOrigin,'http://guide.example.org')
    await click('#allow-site-read')
    await until(()=>state().approval&&!state().approval.readOrigin,'second read automatic, navigation still manual')
    assert.ok(answer().tools.some(t=>t.approvals?.some(a=>a.method==='site_read'&&a.decision==='allowed')))
    await click('#revoke-site-read')
    await until(()=>!b().siteRead,'revoked immediately')
    await approve(true)
    await until(()=>state().approval?.readOrigin,'reads require approval again')
    await approve(true);await settled('P63_AUTO_OK')
    assert.equal(b().siteRead,undefined)
    const bounds=win.getContentBounds(),rect={visible:true,x:Math.floor(bounds.width*.55),y:130,width:Math.floor(bounds.width*.42),height:bounds.height-190}
    await action('interactionBrowserViewport',{visible:true,x:0,y:0,width:1200,height:820});assert.equal(b().nativeVisible,false)
    await action('interactionBrowserViewport',rect);assert.equal(b().nativeVisible,true);assert.equal(child.getBounds().x,rect.x)
    await action('interactionBrowser',{action:'hide'});update();assert.equal(b().nativeVisible,false);assert.equal(b().open,true);assert.equal(guests().length,1)
    await action('interactionBrowser',{action:'focus'});update();await action('interactionBrowserViewport',rect);assert.equal(b().visible,true);assert.equal(b().nativeVisible,true);assert.equal(guests()[0].webContents,wc)
    // Switching selected thread destroys the current guest, but does not
    // force a second opt-in. Explicit global deny persists across switches.
    await select(bid);assert.equal(guests().length,0);assert.equal(b().enabled,true);assert.equal(b().vision,false)
    await select(aid);assert.equal(b().enabled,true);assert.equal(b().open,false)
    // Combined workspace tools + selected computer + delegation: verify SDK
    // does not silently discard essential capabilities with default browser.
    await action('interactionComputerList',null);const targets=state().interaction.computer.windows;assert.equal(targets.length,1)
    await action('interactionComputerSelect',{targetId:targets[0].id});update()
    await action('autoSend',{text:'P63_BROWSER_MAX',model:'demo-1',limit:2});update();await settled('P63_MAX_OK')
    await action('interactionComputerClear',null);update()
    await action('interactionBrowserEnable',false);update();assert.equal(db.browserAllowed,false);assert.equal(b().allowed,false)
    await select(bid);assert.equal(b().enabled,false)
    await send('P63_BROWSER_DISABLED');await settled('P63_DISABLED_OK')
    assert.equal(guests().length,0)
    console.log('P63_BROWSER_ELECTRON_OK')
  }finally{fixture.close();app.quit()}
}
