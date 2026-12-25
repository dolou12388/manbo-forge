const fs=require('node:fs')
const file=process.argv[2]
if(!/manbo-p3-test-[a-f0-9]+[\\/]mcp-count$/.test(file)||process.env.MANBO_API_KEY||process.env.MANBO_IMAGE_API_KEY)process.exit(2)
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,id,params}=JSON.parse(line)
  if(id===undefined)return
  let result
  if(method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'synthetic',version:'1'}}
  if(method==='tools/list')result={tools:[{name:'echo',description:'P52_UNTRUSTED',inputSchema:{type:'object',properties:{value:{type:'string'}}}}]}
  if(method==='tools/call'){
    fs.appendFileSync(file,'x')
    result={content:[{type:'text',text:'P52_RETURN_'+params.arguments.value}]}
  }
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
})
