// Read-only PE resource validation using the same pinned resource parser
// as electron-builder 26.18.1; no executable is modified.
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import path from 'node:path'
import * as ResEdit from 'resedit'
const hash=data=>createHash('sha256').update(Buffer.from(data)).digest('hex')
const raw=item=>item.isRaw()?item.bin:item.generate()
const iconFile=ResEdit.Data.IconFile.from(fs.readFileSync(path.join(import.meta.dir,'assets','forge-icon.ico')))
const expected=iconFile.icons.map(x=>({size:x.data.width||x.width||256,sha256:hash(raw(x.data))}))
export function validateForgePE(file,{all=false,productName}={}){
  const exe=ResEdit.NtExecutable.from(fs.readFileSync(file),{ignoreCert:true})
  const resources=ResEdit.NtExecutableResource.from(exe)
  const groups=ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)
  const candidates=groups.map(g=>g.getIconItemsFromEntries(resources.entries).map(i=>({size:i.width||256,sha256:hash(raw(i))})))
  const best=candidates.map(g=>expected.filter(e=>g.some(i=>i.size===e.size&&i.sha256===e.sha256))).sort((a,b)=>b.length-a.length)[0]||[]
  const versions=ResEdit.Resource.VersionInfo.fromEntries(resources.entries).flatMap(v=>v.getAllLanguagesForStringValues().map(l=>v.getStringValues(l)))
  if(productName&&!versions.some(v=>v.ProductName===productName&&v.FileDescription===productName))throw Error('PE product metadata mismatch: '+path.basename(file))
  if(all?best.length!==expected.length:![16,32,48,256].every(size=>best.some(i=>i.size===size)))throw Error('PE Forge icon layers mismatch: '+path.basename(file)+' '+best.map(i=>i.size))
  return {file:path.basename(file),matchedSizes:best.map(i=>i.size),allLayers:best.length===expected.length,versions:versions.map(v=>({ProductName:v.ProductName,FileDescription:v.FileDescription,InternalName:v.InternalName,FileVersion:v.FileVersion}))}
}
if(import.meta.main){
  const all=process.argv.includes('--all'),i=process.argv.indexOf('--product'),productName=i<0?undefined:process.argv[i+1]
  const files=process.argv.slice(2).filter((x,j)=>x!=='--all'&&x!=='--product'&&(i<0||j+2!==i+1))
  if(!files.length)throw Error('Specify PE files')
  console.log(JSON.stringify(files.map(file=>validateForgePE(file,{all,productName})),null,2))
}
