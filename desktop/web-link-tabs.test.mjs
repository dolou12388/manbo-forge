import {it,expect} from 'bun:test'
import {EventEmitter} from 'node:events'
import {createLiveBrowserRuntime} from './live-browser-runtime.mjs'

// Local mock of Electron input/window ownership, not a claim of real rendering.
it('only consumes one recent physical gesture for a managed remote tab; untrusted and hidden popups stay denied',async()=>{
  const noop=()=>{},windows=[],ses=Object.assign(new EventEmitter(),{
    setProxy:async()=>{},setPermissionCheckHandler:noop,setPermissionRequestHandler:noop,setDevicePermissionHandler:noop,setDisplayMediaRequestHandler:noop,
    webRequest:{onBeforeRequest:noop,onBeforeSendHeaders:noop,onHeadersReceived:noop},clearStorageData:async()=>{},closeAllConnections:async()=>{}
  })
  class Window extends EventEmitter{
    constructor(){super();windows.push(this);this.url='';this.visible=false;this.webContents=Object.assign(new EventEmitter(),{
      id:windows.length,setWebRTCIPHandlingPolicy:noop,setWindowOpenHandler:h=>this.popup=h,getURL:()=>this.url,getTitle:()=>this.url,isDestroyed:()=>false,stop:noop,isLoadingMainFrame:()=>false})}
    async loadURL(url){this.url=url;this.webContents.emit('did-navigate',{},url,200)}
    show(){this.visible=true}hide(){this.visible=false}focus(){}removeMenu(){}setTitle(){}isDestroyed(){return false}isVisible(){return this.visible}destroy(){this.visible=false}
  }
  const r=createLiveBrowserRuntime({BrowserWindow:Window,session:{fromPartition:()=>ses},proxyFactory:async()=>({sessionConfig:{},close:async()=>{}})})
  try{
    await r.manual('fixture','open','https://example.org/first')
    const w=windows[0]
    const popup=(guest=w,extra={})=>guest.popup({url:'https://example.org/second',disposition:'foreground-tab',...extra})
    const click=(guest=w)=>guest.webContents.emit('before-mouse-event',{preventDefault:noop},{type:'mouseDown',button:'left'})
    expect(r.state('fixture').address).toBe('https://example.org/first')
    expect(popup()).toEqual({action:'deny'});expect(windows.length).toBe(1)
    click();expect(popup(w,{postBody:{}})).toEqual({action:'deny'});expect(windows.length).toBe(1)
    click();expect(popup()).toEqual({action:'deny'});expect(windows.length).toBe(2)
    expect(r.state('fixture').address).toBe('https://example.org/second')
    click();popup();expect(windows.length).toBe(2)
    const now=windows[1];click(now);expect(popup(now,{url:'file:///X:/sample.html'})).toEqual({action:'deny'});expect(windows.length).toBe(2)
    r.setObscured(true);click(now);popup(now);expect(windows.length).toBe(2)
    r.setObscured(false);await r.manual('fixture','hide');expect(r.state('fixture').visible).toBe(false)
    await r.manual('fixture','newTab','https://example.org/third');expect(r.state('fixture').visible).toBe(true)
    expect(r.state('fixture').address).toBe('https://example.org/third')
  }finally{r.reset()}
})
