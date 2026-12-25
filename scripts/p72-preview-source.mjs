// Reproducible supplemental source/build-input archive for the P72 PDF raster
// path. No network, credentials, project workspaces, or signing/publishing.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const pkg=path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
if(JSON.parse(fs.readFileSync(path.join(pkg,'package.json'),'utf8')).version!=='6.5.438')throw Error('Pinned PDF.js version mismatch')
const files=['LICENSE','package.json','build/pdf.min.mjs','build/pdf.worker.min.mjs','cmaps/LICENSE','standard_fonts/LICENSE_FOXIT','standard_fonts/LICENSE_LIBERATION',
  ...fs.readdirSync(path.join(pkg,'cmaps')).filter(f=>/^[A-Za-z0-9._-]+\.bcmap$/.test(f)).map(f=>'cmaps/'+f),
  ...fs.readdirSync(path.join(pkg,'standard_fonts')).filter(f=>/^[A-Za-z0-9._-]+\.(pfb|ttf)$/.test(f)).map(f=>'standard_fonts/'+f)].sort()
if(files.filter(n=>n.endsWith('.bcmap')).length!==168)throw Error('CMap inventory differs')
const data=new Map(files.map(name=>[name,fs.readFileSync(path.join(pkg,name))]))
const sha=b=>createHash('sha256').update(b).digest('hex')
const sums=[...data].map(([n,b])=>sha(b)+'  '+n).join('\n')+'\n'
const pinned=fs.readFileSync(path.join(root,'third_party','pdfjs-dist-6.5.438','PREVIEW-INPUT-SHA256.txt'),'utf8').replace(/\r\n/g,'\n')
if(pinned!==sums)throw Error('Pinned PDF raster inputs differ, review before distributing')
if(!process.argv[2]){console.log('Verified '+files.length+' pinned PDF preview inputs');process.exit(0)}
const target=path.resolve(process.argv[2])
if(!target.endsWith('.tar.gz'))throw Error('Expected explicit new .tar.gz file')
data.set('SHA256SUMS',Buffer.from(sums))
data.set('BUILD.txt',Buffer.from('Manbo Forge P72 uses pinned pdfjs-dist 6.5.438, npm artifact SHA-256 7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa. Browser builds/fonts/CMaps unchanged. See THIRD_PARTY_SOURCE.md and THIRD-PARTY-NOTICES.md in the corresponding client source.\n'))
const chunks=[]
for(const [n,b] of data){
  const h=Buffer.alloc(512)
  if(Buffer.byteLength(n)>=100)throw Error('Unexpected path length')
  const oct=(v,i,len)=>h.write(v.toString(8).padStart(len-1,'0')+'\0',i,len,'ascii')
  h.write(n);oct(420,100,8);oct(0,108,8);oct(0,116,8);oct(b.length,124,12);oct(0,136,12)
  h.fill(32,148,156);h[156]=48;h.write('ustar\0',257);h.write('00',263)
  h.write(h.reduce((a,x)=>a+x,0).toString(8).padStart(6,'0')+'\0 ',148,8,'ascii')
  chunks.push(h,b,Buffer.alloc((512-b.length%512)%512))
}
chunks.push(Buffer.alloc(1024))
const out=gzipSync(Buffer.concat(chunks),{level:9})
fs.writeFileSync(target,out,{flag:'wx'})
console.log(sha(out)+'  '+path.basename(target)+' ('+files.length+' inputs)')
