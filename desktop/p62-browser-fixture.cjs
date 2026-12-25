// Development-only: real Chromium uses the production proxy's pinned-address
// check, with transport mapped to our synthetic, local HTTP site.
const http=require('node:http'),assert=require('node:assert/strict')
const {createBrowserProxy}=require('./browser-proxy.mjs')
const wire=[],writes=[]
let server,ready
const base='http://guide.example.org'
const page='<html><head><title>P62 Dynamic Fixture</title><style>body{font:18px sans-serif;padding:20px}input,button,select{display:block;margin:8px;padding:5px}</style></head><body><h1>P62_DYNAMIC_FIXTURE</h1><label>Project title <input id="name" type="text"></label><label>Theme <select id="theme"><option>Blue</option><option>Green</option></select></label><button id="submit">Submit project</button><button id="reject">Reject remote change</button><a href="/next">Next guide</a><p id="out">Waiting</p><script>const send=async(value)=>{try{await fetch("/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(value)});document.querySelector("#out").textContent="P62_DYNAMIC_SAVED "+value.title}catch{document.querySelector("#out").textContent="P62_DYNAMIC_BLOCKED"}};document.querySelector("#submit").onclick=()=>send({title:document.querySelector("#name").value,theme:document.querySelector("#theme").value});document.querySelector("#reject").onclick=()=>send({title:"rejected"});</script></body></html>'
async function start(){
 if(ready)return ready
 server=http.createServer(async(req,res)=>{
  wire.push({url:req.url,method:req.method})
  if(req.method==='POST'){let body='';for await(const c of req)body+=c;writes.push(body);res.writeHead(200,{'Content-Type':'application/json'});res.end('{"saved":true}');return}
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'})
  res.end(req.url==='/next'?'<h1>P62_SECOND_TAB</h1>':page)
 })
 ready=new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)))
 return ready
}
exports.createOptions=({BrowserWindow})=>{
 class TestGuest extends BrowserWindow{
  constructor(o){super({...o,show:false,webPreferences:{...o.webPreferences,offscreen:true}});this.show=()=>{};this.focus=()=>{}}
 }
 return {BrowserWindow:TestGuest,proxyFactory:async()=>{
  const port=await start()
  return createBrowserProxy({
   resolveHost:async name=>{assert.ok(['guide.example.org','other.example.org'].includes(name));return [{address:'93.184.216.34',family:4}]},
   requestHttp:(options,cb)=>{assert.equal(options.hostname,'93.184.216.34');return http.request({...options,hostname:'127.0.0.1',port},cb)}
  })
 }}
}
exports.wire=wire;exports.writes=writes;exports.close=()=>{server?.close();server?.closeAllConnections?.()}
