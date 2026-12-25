import https from 'node:https'
import {lookup} from 'node:dns'
import {isIPv4} from 'node:net'
import {ensure} from './mcp-config.mjs'

export function publicV4(ip){
  return isIPv4(ip)&&! /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.(0|168|88\.99)|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.(1[89]|51\.100)|203\.0\.113|22[4-9]|2[3-5]\d)\./.test(ip)
}
function resolve(host,options,cb){
  lookup(host,{family:4},(err,address)=>{
    if(err||!publicV4(address))return cb(Error('不允许的地址'))
    cb(null,address,4)
  })
}
export function remoteTransport(c,onClose,post=https.request){
  const url=new URL(c.url)
  ensure(url.protocol==='https:'&&!isIPv4(url.hostname)&&!url.hostname.includes(':')&&url.port==='','仅允许公网 HTTPS 域名和默认端口')
  let sid,current,closed=false
  function close(){
    if(closed)return
    closed=true
    current?.destroy(Error('MCP 连接关闭'))
    onClose()
  }
  return {close,send(msg,version){
    return new Promise((resolveResponse,reject)=>{
      ensure(!closed)
      const headers={'content-type':'application/json',accept:'application/json, text/event-stream',...c.headers}
      if(sid)headers['Mcp-Session-Id']=sid
      if(version)headers['MCP-Protocol-Version']=version
      if(c.token)headers.Authorization='Bearer '+c.token
      const req=current=post(url,{method:'POST',family:4,lookup:resolve,agent:false,headers},res=>{
        const fail=()=>{reject(Error('MCP HTTP 响应无效'));res.destroy()}
        res.on('error',()=>reject(Error('MCP 断开'))).on('aborted',fail)
        if(![200,202].includes(res.statusCode))return fail()
        const next=res.headers['mcp-session-id']
        if(next){
          if(!/^[!-~]{1,256}$/.test(next)||sid&&sid!==next)return fail()
          sid=next
        }
        if(msg.id===undefined){resolveResponse();res.destroy();return}
        const mime=res.headers['content-type']?.split(';')[0].trim()
        if(!['application/json','text/event-stream'].includes(mime))return fail()
        let buf='',size=0,done=false
        res.setEncoding('utf8')
        res.on('data',s=>{
          if(done)return
          size+=Buffer.byteLength(s)
          if(size>524288)return fail()
          buf+=s
          if(mime==='text/event-stream'){
            const blocks=buf.split(/\r?\n\r?\n/)
            buf=blocks.pop()
            for(const b of blocks){
              const data=b.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n')
              if(!data)continue
              try{
                const r=JSON.parse(data)
                if(r.method==='notifications/tools/list_changed')return fail()
                if(r.id===msg.id){done=true;resolveResponse(r);res.destroy();return}
              }catch{return fail()}
            }
          }
        })
        res.on('end',()=>{
          if(done)return
          try{ensure(mime==='application/json');resolveResponse(JSON.parse(buf))}catch{fail()}
        })
      })
      req.on('error',()=>reject(Error('MCP 网络错误')))
      req.end(JSON.stringify(msg))
    })
  }}
}
