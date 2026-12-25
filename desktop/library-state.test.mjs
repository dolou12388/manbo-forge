import {test,expect} from 'bun:test'
import {libraryRows,matchingRows,restoreTarget} from './library-state.mjs'
const projects=[{id:'a',name:'源项目',root:'D:/demo/a',archived:true},{id:'b',name:'日常',root:'D:/demo/b'}]
const sessions=[{id:'1',projectId:'a',title:'约定',updatedAt:1},{id:'2',projectId:'a',title:'旧计划',archived:true},{id:'3',projectId:'b',title:'约定归档',archived:true},{id:'4',title:'随手记'}]
const rows=libraryRows(projects,sessions)
test('archive covers inherited and explicit chats, keeps original state and exposes only supplied profile metadata',()=>{
  expect(matchingRows(rows).map(r=>r.id).sort()).toEqual(['1','2','3','a'])
  expect(sessions[0].archived).toBeUndefined()
  expect(rows.every(r=>!('messages' in r)&&!('tools' in r))).toBe(true)
  expect(libraryRows()).toEqual([])
})
test('search matches title plus project but statuses and project drilldown remain distinct',()=>{
  expect(matchingRows(rows,{query:'源项目 约定'}).map(r=>r.id)).toEqual(['1'])
  expect(matchingRows(rows,{project:'a',kind:'chat'}).length).toBe(2)
  expect(matchingRows(rows,{mode:'search',query:'随手记'})[0].id).toBe('4')
  expect(matchingRows(rows,{kind:'project',query:'D:/demo/a'})[0].id).toBe('a')
})
test('restore targets parent for inherited/individually archived children; second restore belongs to explicit child only',()=>{
  for(const id of ['a','1','2'])expect(restoreTarget(rows.find(r=>r.id===id))).toEqual({type:'archiveProject',id:'a',name:'源项目'})
  const restored=libraryRows(projects.map(p=>({...p,archived:false})),sessions)
  expect(restoreTarget(restored.find(r=>r.id==='1'))).toBe(null)
  expect(restoreTarget(restored.find(r=>r.id==='2'))).toEqual({type:'archiveSession',id:'2',name:'旧计划'})
  expect(restoreTarget(rows.find(r=>r.id==='3')).type).toBe('archiveSession')
})

