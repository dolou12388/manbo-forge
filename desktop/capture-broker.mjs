import {randomBytes} from 'node:crypto'
import {createCapturePlatform} from './capture-platform.mjs'
import {inspectImage,limits} from './attachments/image-format.mjs'

// Tokens designate a source in one user-initiated picker, not a desktop handle,
// permission grant, browser tab id, model tool or reusable image reference.
const token=()=>randomBytes(18).toString('hex')
const cancelled=()=>({cancelled:true})
const clean=s=>String(s??'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,100)
const fail=msg=>{throw Error(msg)}
const expired=()=>fail('截图选择已失效，请重新选择')
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const idRE=/^[a-f0-9]{36}$/
function packet(result) {
  if(result?.cancelled===true)return cancelled()
  if(result?.image?.mimeType==='image/png') {
    const i=result.image,v=i.base64
    if(typeof v!=='string'||v.length>Math.ceil(limits.raw/3)*4)fail('截图过大')
    result={bytes:Buffer.from(v,'base64'),mime:'image/png',width:i.width,height:i.height}
  }else if(result?.toPNG&&result?.getSize){
    if(result.isEmpty())fail('截图不可用')
    const dims=result.getSize()
    if(dims.width*dims.height>limits.pixels||dims.width<1||dims.height<1)fail('截图尺寸超限')
    result={bytes:result.toPNG(),mime:'image/png',...dims}
  }
  if(result?.mime!=='image/png'||!(result.bytes instanceof Uint8Array)||!result.bytes.byteLength||result.bytes.byteLength>limits.raw)fail('截图为空或过大')
  const bytes=Buffer.from(result.bytes.buffer,result.bytes.byteOffset,result.bytes.byteLength)
  let meta;try{meta=inspectImage(bytes,'image/png')}catch{fail('截图格式不正确')}
  if(Math.max(meta.width,meta.height)>4096)fail('截图尺寸过大，请缩小选区')
  if(meta.width!==result.width||meta.height!==result.height)fail('截图格式不正确')
  return {mime:'image/png',width:meta.width,height:meta.height,bytes:new Uint8Array(meta.clean)}
}
export function createCaptureBroker(options) {
  const {context,browser=()=>null,parent,now=Date.now}=options
  const platform=options.platform||createCapturePlatform(options)
  let current=null
  function reset(){const t=current;if(!t)return;current=null;clearTimeout(t.timer);t.abort.abort();t.sources.clear()}
  function valid(t) {
    const w=parent()
    return t===current&&!t.abort.signal.aborted&&t.until>now()&&w===t.win&&!w?.isDestroyed?.()&&w?.webContents?.mainFrame===t.frame&&context(t.sid)===t.scope
  }
  function watch(t,ms){clearTimeout(t.timer);t.until=now()+ms;t.timer=setTimeout(()=>{if(current===t)reset()},ms);t.timer.unref?.()}
  async function perform(op,sid,payload) {
    const scope=context(sid),w=parent()
    if(typeof scope!=='string'||!scope||!w||w.isDestroyed?.()||!w.webContents?.mainFrame)expired()
    if(op==='list'){
      if(payload!=null&&(!exact(payload,[])))expired()
      reset()
      const t={win:w,frame:w.webContents.mainFrame,scope,sid,ticket:token(),sources:new Map(),abort:new AbortController(),timer:0}
      current=t;watch(t,120000)
      try{
        let entries=[],nativeUnavailable=false,missingDisplays=false
        try{const data=await platform.list({signal:t.abort.signal});entries=Array.isArray(data)?data:data.sources;missingDisplays=data?.missingDisplays===true}catch{nativeUnavailable=true}
        if(!valid(t))expired()
        const b=browser(sid)
        if(b?.id&&typeof b.capture==='function')t.sources.set(token(),{kind:'browser',id:b.id,label:'当前内置浏览器'})
        if(nativeUnavailable&&!t.sources.size)fail('无法列出截图来源，请确认系统允许屏幕捕获')
        const seen=new Set()
        for(const s of entries||[]){
          const key=s?.kind+':'+s?.id
          if(t.sources.size>=160||!['region','window'].includes(s?.kind)||typeof s.id!=='string'||!s.id||seen.has(key))continue
          seen.add(key);t.sources.set(token(),s)
        }
        return {ticket:t.ticket,...(missingDisplays?{notice:'部分屏幕无法安全定位，可改截窗口或内置浏览器。'}:nativeUnavailable?{notice:'系统未允许桌面截图，可选择内置浏览器。'}:{}),sources:[...t.sources].map(([id,s])=>({id,kind:s.kind,label:clean(s.label)||'未命名窗口'}))}
      }catch(e){if(current===t)reset();throw e}
    }
    const t=current
    if(!t||!valid(t)||t.sid!==sid||!idRE.test(payload?.ticket||'')||t.ticket!==payload.ticket)expired()
    if(op==='cancel'&&exact(payload,['ticket'])){reset();return cancelled()}
    if(op!=='take'||!exact(payload,['ticket','id'])||!idRE.test(payload.id)||t.taking)expired()
    const s=t.sources.get(payload.id);if(!s)expired()
    t.taking=true;t.sources.clear();watch(t,s.kind==='region'?100000:25000)
    try{
      let result
      if(s.kind==='browser'){
        const page=browser(sid)
        if(!page||page.id!==s.id)expired()
        result=await page.capture({signal:t.abort.signal})
        if(browser(sid)?.id!==s.id)expired()
      }else result=await platform.take(s,{signal:t.abort.signal})
      if(!valid(t))expired()
      return packet(result)
    }catch(e){
      if(!valid(t))expired()
      const msg=String(e?.message||'')
      // Never expose an internal URL/path, renderer exception payload, or a
      // window title returned by an OS error. Only allow known local text.
      const local=['截图为空或过大','截图无内容','截图过大','截图尺寸过大，请缩小选区','截图尺寸超限','截图格式不正确','截图选择已失效，请重新选择','窗口或屏幕已关闭','窗口已变化，请重新选择','显示设置已变化，请重新选择','选区已超时','无法覆盖所选屏幕','选区无效','截图来源无响应','无法读取所选画面，请确认窗口可见且未受保护']
      if(local.includes(msg))throw Error(msg)
      fail(s.kind==='browser'?'无法截取当前浏览器页面，请确认页面可见且不含受保护内容':'无法读取所选画面，请确认窗口可见且未受保护')
    }finally{if(current===t)reset()}
  }
  return {perform,reset}
}
