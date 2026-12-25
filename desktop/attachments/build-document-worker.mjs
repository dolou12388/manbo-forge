import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),pkg=path.dirname(require.resolve('pdfjs-dist/package.json'))
const table={}
for(const [kind,folder,ext] of [['cMap','cmaps',/\.bcmap$/]]){
  for(const name of fs.readdirSync(path.join(pkg,folder)).filter(n=>ext.test(n)).sort()){
    if(!/^[A-Za-z0-9_.-]+$/.test(name))throw Error('Invalid bundled PDF resource')
    table[kind+'/'+name]=fs.readFileSync(path.join(pkg,folder,name)).toString('base64')
  }
}
const build=await Bun.build({entrypoints:['desktop/attachments/document-worker.mjs'],outdir:'build',naming:'document-worker.cjs',target:'node',format:'cjs',minify:true,splitting:false,
  external:['electron','@napi-rs/canvas'],plugins:[{name:'embed-pinned-pdf-resources',setup(b){
    b.onResolve({filter:/^\.\/document-assets\.mjs$/},()=>({path:'pinned-assets',namespace:'forge-data'}))
    b.onLoad({filter:/.*/,namespace:'forge-data'},()=>({loader:'js',contents:'const assets='+JSON.stringify(table)+';export function pdfAsset(kind,name){const key=kind+"/"+name;if(!Object.hasOwn(assets,key))throw Error("Unsupported builtin PDF resource");return Uint8Array.from(Buffer.from(assets[key],"base64"))}'}))
  }}]})
if(!build.success)throw new AggregateError(build.logs)
if(build.outputs.length!==1)throw Error('Document worker must be a self-contained single file')
console.log('Document worker bundled; embedded local resources:',Object.keys(table).length)
