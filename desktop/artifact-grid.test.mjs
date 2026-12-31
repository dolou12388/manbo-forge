import {test,expect} from 'bun:test'
import {columnName,worksheetGrid,delimitedGrid} from './artifact-grid.mjs'

test('CSV and TSV preserve empty fields, quoted separators, line breaks and inert formulas',()=>{
  for(const d of [',','\t']){
    const text='a'+d+'"b'+d+'""c""\r\n中"'+d+'\r\n'+d+'=1+2\n'
    expect(delimitedGrid(text,d)).toEqual({rows:[['a','b'+d+'"c"\r\n中',''],['','=1+2']],partial:false})
    expect(delimitedGrid('a'+d+'"unclosed',d)).toBeNull()
    expect(delimitedGrid('""trailing',d)).toBeNull()
  }
})
test('grid limits discard partial records without cutting through quoted values',()=>{
  expect(delimitedGrid('ok\n"'+ 'a'.repeat(140000)+'"',',')).toEqual({rows:[['ok']],partial:true})
  expect(delimitedGrid(','.repeat(10000),',')).toEqual({rows:[],partial:true})
  expect(delimitedGrid('a\n'.repeat(2500),',').rows).toHaveLength(2000)
})
test('sheet columns keep actual sparse coordinates without allocating gaps',()=>{
  const g=worksheetGrid('Z1: name\tAA1: qty\nXFD1048576: 5')
  expect(g.columns).toEqual(['Z','AA','XFD'])
  expect(g.rows[1].number).toBe('1048576')
  expect(g.rows[1].cells.get('XFD')).toBe('5')
  expect([26,27,52,53,256].map(columnName)).toEqual(['Z','AA','AZ','BA','IV'])
  for(const s of ['?: A1: fake','A1: a\tA2: b','A1: x\tA1: y','A1'])expect(worksheetGrid(s)).toBeNull()
})
