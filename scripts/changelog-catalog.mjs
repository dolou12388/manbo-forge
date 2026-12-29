// Public input is allowlisted: the version table and explicit, plain-text
// highlights. Never ship a raw release document, internal report or URL.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {releaseVersion,noteLines,compareNoteVersions} from '../desktop/changelog-format.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
export function generateCatalog(base=root){
  const text=fs.readFileSync(path.join(base,'DOCUMENTATION.md'),'utf8').replaceAll('\r\n','\n')
  return readCatalogIndex(text,version=>fs.readFileSync(path.join(base,'RELEASE-'+version+'.md'),'utf8').replaceAll('\r\n','\n'))
}
export function readCatalogIndex(text,readDoc){
  const section=text.split(/^## 版本说明\s*$/m)[1]?.split(/^## /m)[0]
  if(!section)throw Error('Missing release documentation index')
  const entries=[],seen=new Set()
  for(const line of section.split('\n')){
    if(!/^\|\s*\[/.test(line))continue
    const row=line.match(/^\|\s*\[([\d.]+)( 开发中)?\]\(RELEASE-([\d.]+)\.md\)\s*\|\s*(.+?)\s*\|\s*$/)
    if(!row||row[1]!==row[3]||!releaseVersion(row[1])||seen.has(row[1])||noteLines(row[4]).length!==1)throw Error('Invalid or duplicated client release index entry')
    const [,version,candidate,,title]=row
    seen.add(version)
    const doc=readDoc(version)
    const marker='<!-- client-notes -->',end='<!-- /client-notes -->'
    let lines=[title]
    if(doc.includes(marker)||doc.includes(end)){
      const blocks=[...doc.matchAll(/^<!-- client-notes -->\n([\s\S]*?)\n<!-- \/client-notes -->$/gm)]
      if(blocks.length!==1||doc.split(marker).length!==2||doc.split(end).length!==2||!blocks[0][1].split('\n').every(s=>s.startsWith('- ')))throw Error('Invalid client-notes in '+version)
      lines=noteLines(blocks[0][1]);if(!lines.length)throw Error('Unsafe or oversized client-notes in '+version)
    }
    entries.push({version,title,published:!candidate,lines})
  }
  if(!entries.length||entries.length>300)throw Error('Invalid release index size')
  return entries.sort((a,b)=>compareNoteVersions(b.version,a.version))
}
export function attachReleaseNotes(info,records){
  // Never inherit an incidental electron-builder releaseNotes / releaseName
  // (e.g. a discovered Markdown file, elsewhere in the checkout).
  delete info.releaseNotes;delete info.releaseName
  const rec=records.find(x=>x.version===info.version)
  if(rec)info.releaseNotes=[{version:info.version,note:rec.lines.map(s=>'- '+s).join('\n')}]
  return info
}
export function checkCatalog(base=root,write=false){
  const file=path.join(base,'desktop','changelog-data.json'),data=JSON.stringify(generateCatalog(base),null,2)+'\n'
  if(write)fs.writeFileSync(file,data)
  else if(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')!==data)throw Error('Stale changelog: run node scripts/changelog-catalog.mjs --write')
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))checkCatalog(root,process.argv[2]==='--write')
