import {inspectOdf} from './document-odf.mjs'
import {inspectRtf} from './document-rtf.mjs'
import {documentLimits as L} from './document-limits.mjs'
import {zipFixture} from './document-fixtures.mjs'
import {describe,test,expect} from 'bun:test'

const n=Object.fromEntries(['office','text','table','draw','style','presentation','manifest','script','form'].map(x=>[x,'urn:oasis:names:tc:opendocument:xmlns:'+x+':1.0']))
n.draw='urn:oasis:names:tc:opendocument:xmlns:drawing:1.0'
n.meta='urn:oasis:names:tc:opendocument:xmlns:meta:1.0'
n.xlink='http://www.w3.org/1999/xlink'
const xmlns=Object.entries(n).map(([p,u])=>' xmlns:'+p+'="'+u+'"').join('')
const mimes={odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',odp:'application/vnd.oasis.opendocument.presentation'}
const body={odt:'text',ods:'spreadsheet',odp:'presentation'}
const xml=(kind,inside)=>'<?xml version="1.0" encoding="UTF-8"?><office:document-content'+xmlns+' office:version="1.3"><office:scripts/><office:body><office:'+body[kind]+'>'+inside+'</office:'+body[kind]+'></office:body></office:document-content>'
const entry=(p,t)=>'<manifest:file-entry manifest:full-path="'+p+'" manifest:media-type="'+t+'"/>'
const mf=(kind,extras=[])=>'<manifest:manifest xmlns:manifest="'+n.manifest+'" manifest:version="1.3">'+entry('/',mimes[kind])+entry('content.xml','text/xml')+extras.join('')+'</manifest:manifest>'
const odf=(kind,inside,{extra=[],manifest=mf(kind,extra.filter(([p])=>!p.endsWith('/')).map(([p])=>entry(p,p.endsWith('.png')?'image/png':'text/xml'))),content=xml(kind,inside),mimetype=mimes[kind],deflate=false,descriptor=false,reorder=false}={})=>{
  let rows=[['mimetype',mimetype],['content.xml',content],...extra,['META-INF/manifest.xml',manifest]]
  if(reorder)rows=[rows[1],rows[0],...rows.slice(2)]
  return zipFixture(rows,{deflate,descriptor})
}
const text=r=>r.sections.map(s=>s.text).join('')
const rtf=s=>inspectRtf(Buffer.from(s,'latin1'))
const R=String.raw

describe('narrow OASIS OpenDocument extraction',()=>{
  test('ODT: paragraph, inline rich text, repeated spaces/tab/newline, hidden/revision/comments omitted; cached text only',()=>{
    const r=inspectOdf('odt',odf('odt','<text:h>中文标题</text:h><text:p>前<text:span>接续</text:span><text:s text:c="3"/>后<text:tab/>列<text:line-break/>末<text:a xlink:href="#anchor">锚点</text:a><office:annotation><text:p>不应看到的批注</text:p></office:annotation><text:hidden-text>不应看到的隐藏</text:hidden-text></text:p><text:tracked-changes><text:deletion><text:p>旧修订</text:p></text:deletion></text:tracked-changes><table:table><table:table-row><table:table-cell><text:p>单元格文本</text:p></table:table-cell></table:table-row></table:table>'))
    expect(r.kind).toBe('odt');expect(text(r)).toContain('中文标题\n前接续   后\t列\n末锚点');expect(text(r)).toContain('单元格文本')
    expect(text(r)).not.toContain('不应看到');expect(text(r)).not.toContain('旧修订');expect(r.truncated).toBe(false)
  })
  test('ODS: current sheets, cached formula values, repeated ranges, empty ranges not allocated, hidden row labeled; no recalculation',()=>{
    const r=inspectOdf('ods',odf('ods','<table:table table:name="预算"><table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3" office:value-type="float" office:value="42" table:formula="of:=SUM([.A1:.A2])"/><table:table-cell table:number-columns-repeated="500000"/><table:table-cell office:value-type="boolean" office:boolean-value="true"/></table:table-row><table:table-row table:number-rows-repeated="1000000"/><table:table-row table:visibility="collapse"><table:table-cell><text:p>隐藏行数据</text:p><office:annotation><text:p>隐藏批注</text:p></office:annotation></table:table-cell><table:table-cell table:formula="of:=SUM([.A1:.A2])"/></table:table-row></table:table><table:table table:name="第二表"><table:table-row><table:table-cell office:value-type="date" office:date-value="2026-12-30"/></table:table-row></table:table>'))
    expect(r.kind).toBe('ods');expect(r.sections.map(s=>s.label)).toEqual(['工作表 预算','工作表 第二表'])
    expect(text(r)).toContain('R1–2 C1–3：42');expect(text(r)).toContain('C500004：true');expect(text(r)).toContain('R1000003 C1（隐藏行）：隐藏行数据')
    expect(text(r)).toContain('[公式结果未缓存]');expect(text(r)).toContain('2026-12-30');expect(text(r)).not.toContain('SUM(');expect(text(r)).not.toContain('隐藏批注')
    expect(text(r).length).toBeLessThan(1000);expect(r.warnings.join(' ')).toContain('未计算公式')
  })
  test('ODP: actual slide order and text, notes and annotations omitted; no imaging',()=>{
    const r=inspectOdf('odp',odf('odp','<draw:page draw:name="封面"><draw:frame><draw:text-box><text:p>标题</text:p></draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>不读取讲稿</text:p></draw:text-box></draw:frame></presentation:notes></draw:page><draw:page draw:name="第二页"><draw:frame><draw:text-box><text:p>第二页文字</text:p></draw:text-box></draw:frame></draw:page>'))
    expect(r.kind).toBe('odp');expect(r.sections.map(s=>s.label)).toEqual(['幻灯片 1 · 封面','幻灯片 2 · 第二页']);expect(text(r)).toContain('标题\n第二页文字');expect(text(r)).not.toContain('不读取讲稿')
  })
  test('local image entry allowed only as validated ignored binary; all XML and manifest semantics checked',()=>{
    const r=inspectOdf('odt',odf('odt','<text:p>图前<draw:frame><draw:image xlink:href="./Pictures/a.png"/></draw:frame>图后</text:p>',{extra:[['Pictures/a.png',Buffer.from([137,80,78,71,13,10,26,10])],['styles.xml','<office:document-styles'+xmlns+'/>']]}))
    expect(text(r)).toContain('图前图后')
    const bad=[odf('odt','<text:p>x</text:p>',{deflate:true}),odf('odt','<text:p>x</text:p>',{descriptor:true}),odf('odt','<text:p>x</text:p>',{reorder:true}),odf('odt','<text:p>x</text:p>',{mimetype:mimes.ods}),
      odf('odt','<text:p>x</text:p>',{manifest:mf('ods')}),odf('odt','<text:p>x</text:p>',{manifest:mf('odt',[entry('content.xml','text/xml')])}),
      odf('odt','<text:p>x</text:p>',{manifest:mf('odt',[entry('missing.xml','text/xml')])}),
      odf('odt','<text:p>x</text:p>',{extra:[['styles.xml','<office:document-styles'+xmlns+'/>']],manifest:mf('odt')}),
      odf('odt','<text:p>x</text:p>',{content:xml('ods','<table:table table:name="x"/>')}),
      odf('odt','<text:p>x</text:p>',{content:'<!DOCTYPE x><office:document-content'+xmlns+'/>'}),
      odf('odt','<text:p>x</text:p>',{extra:[['styles.xml','<!DOCTYPE x><x/>']]})
    ]
    for(const b of bad)expect(()=>inspectOdf('odt',b)).toThrow()
  })
  test('reject encryption, script, active controls, DDE, fields, aliases, external and embedded even in skipped XML/after output cap',()=>{
    const badInside=[
      '<text:p><text:a xlink:href="https://example.invalid/a">x</text:a></text:p>',
      '<draw:frame><draw:image xlink:href="../other.png"/></draw:frame>',
      '<draw:frame><draw:image xlink:href="Pictures/missing.png"/></draw:frame>',
      '<draw:frame><draw:image xlink:href="Pictures/%61.png"/></draw:frame>',
      '<text:p xml:base="https://example.invalid/">x</text:p>',
      '<text:p><draw:object xlink:href="#x"/></text:p>',
      '<draw:object-ole/>','<office:binary-data>AAAA</office:binary-data>','<text:execute-macro/>','<text:section-source/>','<text:dde-connection/>','<draw:control/>',
      '<office:annotation><script:event-listener/></office:annotation>',
      '<text:p>'+('x'.repeat(L.chars+200))+'</text:p><draw:object/>'
    ]
    for(const inside of badInside)expect(()=>inspectOdf('odt',odf('odt',inside))).toThrow()
    for(const name of ['Basic/Standard/Module1.xml','Scripts/python/a.py','Object 1/content.xml','Pictures/a.svg','Configurations2/active.xml','~/escape.xml','../escape.xml'])expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{extra:[[name,'<a/>']]}))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{content:xml('odt','<text:p>x</text:p>').replace('<office:scripts/>','<office:scripts><office:script/></office:scripts>')}))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{manifest:mf('odt').replace(entry('content.xml','text/xml'),'<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"><manifest:encryption-data/></manifest:file-entry>')}))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{extra:[['styles.xml','<office:document-styles'+xmlns+'><text:a xlink:href="http://example.invalid/"/></office:document-styles>']]}))).toThrow()
    for(const formula of ['of:=WEBSERVICE("x")','of:=DDE("x")','of:=["file:///a#b"]','of:=HYPERLINK("x")']){
      const val=formula.replaceAll('"','&quot;')
      expect(()=>inspectOdf('ods',odf('ods','<table:table table:name="x"><table:table-row><table:table-cell table:formula="'+val+'" office:value-type="float" office:value="1"/></table:table-row></table:table>'))).toThrow()
    }
  })
  test('complexity limits, no repeat explosion, CRC/malformed XML rejection; cap still scans remaining data',()=>{
    const huge=inspectOdf('odt',odf('odt','<text:p>开始<text:s text:c="1000000000"/>尾</text:p>'))
    expect(huge.truncated).toBe(true);expect(text(huge).length).toBeLessThanOrEqual(L.chars)
    for(const value of ['0','-1','1.5','9999999999','9999999999999999'])expect(()=>inspectOdf('ods',odf('ods','<table:table table:name="x"><table:table-row table:number-rows-repeated="'+value+'"/></table:table>'))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>'+('<text:span>'.repeat(L.xmlDepth)+'x'+'</text:span>'.repeat(L.xmlDepth))+'</text:p>'))).toThrow()
    const corrupted=odf('odt','<text:p>crc</text:p>');corrupted[45]^=1;expect(()=>inspectOdf('odt',corrupted)).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>'+('n'.repeat(L.xml))+'</text:p>'))).toThrow()
    const many=inspectOdf('odp',odf('odp','<draw:page><text:p>页</text:p></draw:page>'.repeat(L.pages+1)))
    expect(many.truncated).toBe(true);expect(many.sections.length).toBe(L.pages)
    const blank=inspectOdf('odp',odf('odp','<draw:page draw:name="空页"/><draw:page draw:name="有内容"><text:p>内容</text:p></draw:page>'))
    expect(blank.sections.map(x=>[x.label,x.text])).toEqual([['幻灯片 1 · 空页',''],['幻灯片 2 · 有内容','内容\n']])
    expect(()=>inspectOdf('ods',odf('ods','<table:table table:name="重复"/><table:table table:name="重复"/>'))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{content:xml('odt','<text:p>x</text:p>').replace('<office:scripts/>','<office:scripts>active</office:scripts>')}))).toThrow()
    expect(()=>inspectOdf('odt',odf('odt','<text:p>x</text:p>',{manifest:mf('odt').replace('<manifest:manifest','<manifest:manifest xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://example.invalid/"')}))).toThrow()
  })
})
describe('narrow RTF byte grammar',()=>{
  test('Unicode signed code-unit, escaped characters, scoped fallback, emoji, ANSI/DBCS runs',()=>{
    const a=rtf(R`{\rtf1\ansi\ansicpg1252\uc1\u20013?\u25991? \u-10179?\u-8576? \par \{x\} \\ \tab \'e9 {\uc2\u20013xx} \u25991?}`)
    expect(text(a)).toBe('中文 🚀 \n{x} \\ \té 中 文') // scoped count drops exactly its fallback
    const b=rtf(R`{\rtf1\ansi\ansicpg936 \'d6\'d0\'ce\'c4 {\uc2\u20013\'d6\'d0}\u25991?}`)
    expect(text(b)).toBe('中文 中文')
    const c=rtf(R`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fnil\fcharset0 Latin;}{\f1\fnil\fcharset134 Chinese;}}\f0 \'e9 \f1 \'d6\'d0\'ce\'c4}`)
    expect(text(c)).toBe('é 中文')
  })
  test('metadata, ignored destinations, font/hidden/deleted groups, pictures skipped, plain reset',()=>{
    const a=rtf(R`{\rtf1\ansi{\fonttbl{\f0\fnil TestFont;}}{\info{\title SecretTitle}}{\*\unknown NeverRead}A{\pict\pngblip 89504e47}X{\v Hidden}Y{\deleted Old}Z{\webhidden WebHidden}\v Hidden\plain Visible}`)
    expect(text(a)).toBe('AXYZVisible');expect(a.warnings.join(' ')).toContain('略过图片')
  })
  test('reject active/linked/embedded/field/encryption, even hidden/fallback or after output cap',()=>{
    for(const s of [
      R`{\rtf1 A{\object\objemb{\*\objdata 414243}}}`,R`{\rtf1 A{\field{\*\fldinst INCLUDETEXT "x"}{\fldrslt x}}}`,
      R`{\rtf1 {\*\unknown\objdata 1234}}`,R`{\rtf1\uc1\u65\objlink A}`,R`{\rtf1\bin3 ABC}`,
      R`{\rtf1\fromhtml1 <x>}`,R`{\rtf1{\*\template \\server}}`,R`{\rtf1\passwordhash x}`,R`{\rtf1\filetbl{x}}`,
      '{\\rtf1 '+('x'.repeat(L.chars+1))+'{\\object}}'
    ])expect(()=>rtf(s)).toThrow()
  })
  test('malformed root/braces/hex/UTF/depth/limits rejected; skip complex Unicode destinations honestly',()=>{
    for(const s of [R`arbitrary`,R`{\rtf2 x}`,R`{\rtf1{A}`,R`{\rtf1 X}}x`,R`{\rtf1\'zz}`,R`{\rtf1\uc999\u42?}`,R`{\rtf1\u65535?}`,R`{\rtf1\u-10179?}`,R`{\rtf1\ansi\ansicpg936\'d6}`,R`{\rtf1 {\upr{a}{\*\ud b}}}`,
      '{\\rtf1 '+('{'.repeat(L.xmlDepth))+'x'+('}'.repeat(L.xmlDepth))+'}'
    ])expect(()=>rtf(s)).toThrow()
    const big=rtf('{\\rtf1 '+('x'.repeat(L.chars+50))+'}')
    expect(big.truncated).toBe(true);expect(text(big).length).toBe(L.chars)
    const prefix=rtf('{\\rtf1 '+('x'.repeat(L.chars-1))+R`\u-10179?\u-8576?Z}`)
    expect(prefix.truncated).toBe(true);expect(text(prefix)).toBe('x'.repeat(L.chars-1))
    expect(()=>rtf(R`{\rtf1\ansi\ansicpg437\'80}`)).toThrow()
  })
})
