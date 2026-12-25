// Only the broker may attach user-approved browser pixels. No image is
// accepted from model tool arguments or the ordinary renderer IPC channel.
export function checkedBrowserImage(image){
  if(!image||image.mimeType!=='image/png'||typeof image.base64!=='string'||image.base64.length>1572864||image.base64.length<40||!(/^[A-Za-z0-9+/]+={0,2}$/).test(image.base64)||image.base64.length%4!==0)throw Error('浏览器截图格式或大小不受支持')
  const bytes=Buffer.from(image.base64,'base64'),signature=Buffer.from([137,80,78,71,13,10,26,10])
  if(bytes.length<33||!bytes.subarray(0,8).equals(signature)||bytes.subarray(12,16).toString()!=='IHDR'||bytes.readUInt32BE(8)!==13)throw Error('浏览器截图不是有效 PNG')
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20)
  if(!width||!height||width>4096||height>4096||width*height>12000000)throw Error('浏览器截图超出尺寸限制')
  return {mimeType:'image/png',base64:image.base64,width,height}
}
// A screenshot is useful only in its current browser turn. The native
// tool-message shape supports text/file items. Remove image attachment
// payloads before encrypted checkpoint so later models cannot replay them.
export function stripBrowserImageContent(value){
  if(Array.isArray(value))return value.map(stripBrowserImageContent)
  if(!value||typeof value!=='object')return value
  if(value.type==='file'&&typeof value.uri==='string'&&value.uri.startsWith('data:image/png;base64,'))return {type:'text',text:'[上一轮网页截图已省略；需重新审批观察。]'}
  return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,stripBrowserImageContent(entry)]))
}
