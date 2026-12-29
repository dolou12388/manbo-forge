import {test,expect} from 'bun:test'
import {byTurn,memberPreview} from './thread-index.mjs'
test('turn index preserves order and excludes orphaned entries',()=>{
 const rows=[{turnId:'a'},{turnId:'b'},{turnId:'a'},{}]
 const groups=byTurn(rows,'turnId')
 expect(groups.size).toBe(2)
 expect(groups.get('a')).toEqual([rows[0],rows[2]])
 expect(byTurn([{originTurnId:'x'}],'originTurnId').get('x')).toHaveLength(1)
})
test('preview only quotes completed reports and preserves truncation warning',()=>{
 expect(memberPreview({status:'待保存',result:'private'})).toBe('待保存')
 expect(memberPreview({status:'已完成',result:' A \n B '})).toBe('A B')
 expect(memberPreview({status:'已完成',result:'文'.repeat(180)+'[报告已截断]'})).toBe('文'.repeat(144)+'… [报告已截断]')
})
