import {test,expect} from 'bun:test'
import {generateCatalog,checkCatalog,attachReleaseNotes,readCatalogIndex} from '../scripts/changelog-catalog.mjs'
import {noteLines,signedNoteLines} from './changelog-format.mjs'
test('bundled records match reviewed documentation and never treat a local-only candidate as published history',()=>{
  const records=generateCatalog();expect(()=>checkCatalog()).not.toThrow()
  expect(records.every((r,i)=>r.version&&r.lines.length&&(!i||records[i-1].version!==r.version))).toBe(true)
  expect(records.find(r=>r.version==='0.28.0')?.published).toBe(true)
  for(const v of ['0.27.0','0.27.1','0.27.2'])expect(records.some(r=>r.version===v)).toBe(false)
  for(const r of records)expect(noteLines(r.lines.join('\n'))).toEqual(r.lines)
})
test('installer preparation only adds exact-version release record, never discovers unrelated notes',()=>{
  const records=[{version:'0.29.0',lines:['离线浏览']}]
  const info={version:'0.29.0',path:'installer',releaseName:'unreviewed',releaseNotes:'unreviewed'}
  expect(attachReleaseNotes(info,records)).toEqual({version:'0.29.0',path:'installer',releaseNotes:[{version:'0.29.0',note:'- 离线浏览'}]})
  expect(signedNoteLines(info.version,info.releaseNotes)).toEqual(records[0].lines)
  expect(attachReleaseNotes({...info,version:'0.30.0'},records)).toEqual({version:'0.30.0',path:'installer'})
})

test('draft labels, malformed release tables, and unsafe/ambiguous highlight blocks do not produce public history',()=>{
  const table=(rows)=>'## 版本说明\n'+rows.join('\n')+'\n## 其它\n| [9.9.9](not a release) | ignored |'
  const row='| [3.1.0 开发中](RELEASE-3.1.0.md) | 当前测试 |',published='| [3.0.0](RELEASE-3.0.0.md) | 已确认发布 |'
  const good='no opt-in block'
  expect(readCatalogIndex(table([row,published]),()=>good).map(x=>x.published)).toEqual([false,true])
  for(const rows of [[row,row],[row.replace('RELEASE-3.1.0','RELEASE-3.2.0')],[row.replace('开发中','maybe')]])expect(()=>readCatalogIndex(table(rows),()=>good)).toThrow()
  for(const source of ['<!-- client-notes -->','<!-- /client-notes -->','<!-- client-notes -->\n- https://example.org/release\n<!-- /client-notes -->','<!-- client-notes -->\n- <b>Unsafe</b>\n<!-- /client-notes -->'])
    expect(()=>readCatalogIndex(table([row]),()=>source)).toThrow()
})
