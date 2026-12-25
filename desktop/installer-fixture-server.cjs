const http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const root=path.resolve(process.argv[2]),port=Number(process.argv[3])
const server=http.createServer((req,res)=>{
  try{
    const config=JSON.parse(fs.readFileSync(path.join(root,'server.json'),'utf8'))
    const url=new URL(req.url,'http://127.0.0.1')
    const name=url.pathname.slice(1)
    if(!['GET','HEAD'].includes(req.method)||!(/^(?:latest\.yml|Manbo-Agent-Fixture-[a-f0-9]+-Setup-\d+\.\d+\.\d+-x64\.exe(?:\.blockmap)?)$/.test(name)))return res.writeHead(404).end()
    const dir=path.resolve(config.release),file=path.join(dir,name)
    if(!dir.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end()
    if(name==='latest.yml'&&config.mode==='badManifest'){
      const raw=fs.readFileSync(file);raw[0]^=1;res.writeHead(200,{'Content-Length':raw.length});return res.end(raw)
    }
    const total=fs.statSync(file).size
    let start=0,end=total-1,status=200
    if(req.headers.range){
      if(config.mode==='badInstaller')return res.writeHead(416).end()
      const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range)
      if(!m)return res.writeHead(416).end()
      start=Number(m[1]);end=Number(m[2]);status=206
      if(!(start>=0&&end>=start&&end<total))return res.writeHead(416).end()
    }
    res.writeHead(status,{'Content-Type':'application/octet-stream','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(status===206?{'Content-Range':'bytes '+start+'-'+end+'/'+total}:{})})
    if(req.method==='HEAD')return res.end()
    if(config.mode==='badInstaller'&&name.endsWith('.exe')){
      const stream=fs.createReadStream(file,{start,end})
      let first=true
      stream.on('data',chunk=>{if(first){chunk[0]^=1;first=false};res.write(chunk)})
      stream.on('end',()=>res.end());stream.on('error',()=>res.destroy());return
    }
    fs.createReadStream(file,{start,end}).pipe(res)
  }catch{res.writeHead(500).end()}
})
server.listen(port,'127.0.0.1',()=>console.log('fixture release server ready'))
