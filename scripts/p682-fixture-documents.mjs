// Completely synthetic standard PDF/OOXML inputs. The fixture generators have no
// parser dependency; the Electron tests exercise the real local parser.
import {createHash} from 'node:crypto'
const crc32=b=>{let c=0xffffffff;for(const i of b){c^=i;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^0xffffffff)>>>0}
export function zipFixture(entries){
  const chunks=[],indexes=[];let offset=0,size=0
  for(const [file,value] of entries){
    const name=Buffer.from(file),data=Buffer.isBuffer(value)?value:Buffer.from(value),crc=crc32(data)
    const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt32LE(crc,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26)
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42)
    chunks.push(header,name,data);indexes.push(central,name);offset+=header.length+name.length+data.length;size+=central.length+name.length
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(size,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...chunks,...indexes,end])
}
const xml=t=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+t
const relNS='http://schemas.openxmlformats.org/package/2006/relationships',office='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const types=overrides=>xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+overrides.map(([p,t])=>'<Override PartName="/'+p+'" ContentType="'+t+'"/>').join('')+'</Types>')
const rels=items=>xml('<Relationships xmlns="'+relNS+'">'+items.map(([id,type,target,external])=>'<Relationship Id="'+id+'" Type="'+office+'/'+type+'" Target="'+target+'"'+(external?' TargetMode="External"':'')+'/>').join('')+'</Relationships>')
const doc=(opts={})=>{
  const part='word/document.xml',extra=opts.macro?[['word/vbaProject.bin',Buffer.from('SYNTHETIC_NOT_EXECUTABLE')]]:opts.external?[['word/_rels/document.xml.rels',rels([['rUnsafe','hyperlink','https://example.invalid/P682_EXTERNAL_UNSAFE',true]])]]:[]
  const text='<w:p><w:r><w:t>'+ (opts.macro?'P682_MACRO_POISON':opts.external?'P682_EXTERNAL_VISIBLE':'P682_DOCX_PARAGRAPH') +'</w:t></w:r></w:p>'
  return zipFixture([['[Content_Types].xml',types([[part,opts.macro?'application/vnd.ms-word.document.macroEnabled.main+xml':'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'],...(opts.macro?[['word/vbaProject.bin','application/vnd.ms-office.vbaProject']]:[])])],['_rels/.rels',rels([['rId1','officeDocument',part]])],[part,xml('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="'+office+'"><w:body>'+text+
    '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1200"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>P682_DOCX_TABLE</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'+
    (opts.external?'<w:p><w:hyperlink r:id="rUnsafe"><w:r><w:t>Example external display text</w:t></w:r></w:hyperlink></w:p>':'')+'<w:sectPr/></w:body></w:document>')],...extra])
}
function sheet(){
  const wb='xl/workbook.xml',sh='xl/worksheets/sheet1.xml',sh2='xl/worksheets/sheet2.xml',ss='xl/sharedStrings.xml'
  const s='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const ct='application/vnd.openxmlformats-officedocument.spreadsheetml.'
  return zipFixture([['[Content_Types].xml',types([[wb,ct+'sheet.main+xml'],[sh,ct+'worksheet+xml'],[sh2,ct+'worksheet+xml'],[ss,ct+'sharedStrings+xml']])],['_rels/.rels',rels([['rId1','officeDocument',wb]])],[wb,xml('<workbook xmlns="'+s+'" xmlns:r="'+office+'"><sheets><sheet name="Fixture Data" sheetId="1" r:id="rId1"/><sheet name="Fixture More" sheetId="2" r:id="rId2"/></sheets></workbook>')],['xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','worksheets/sheet2.xml'],['rId3','sharedStrings','sharedStrings.xml']])],
    [ss,xml('<sst xmlns="'+s+'" count="1" uniqueCount="1"><si><t>P682_SHEET_SHARED</t></si></sst>')],
    [sh,xml('<worksheet xmlns="'+s+'"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>P682_SHEET_INLINE</t></is></c><c r="C1"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>')],
    [sh2,xml('<worksheet xmlns="'+s+'"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>P682_SHEET_SECOND</t></is></c></row></sheetData></worksheet>')]])
}
function slides(){
  const p='http://schemas.openxmlformats.org/presentationml/2006/main',a='http://schemas.openxmlformats.org/drawingml/2006/main'
  const presentation='ppt/presentation.xml',slide1='ppt/slides/slide1.xml',slide2='ppt/slides/slide2.xml'
  const ct='application/vnd.openxmlformats-officedocument.presentationml.'
  const slide=(value)=>xml('<p:sld xmlns:p="'+p+'" xmlns:a="'+a+'" xmlns:r="'+office+'"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>'+value+'</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')
  return zipFixture([['[Content_Types].xml',types([[presentation,ct+'presentation.main+xml'],[slide1,ct+'slide+xml'],[slide2,ct+'slide+xml']])],['_rels/.rels',rels([['rId1','officeDocument',presentation]])],[presentation,xml('<p:presentation xmlns:p="'+p+'" xmlns:r="'+office+'"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')],['ppt/_rels/presentation.xml.rels',rels([['rId1','slide','slides/slide1.xml'],['rId2','slide','slides/slide2.xml']])],[slide1,slide('P682_SLIDE_FIRST')],[slide2,slide('P682_SLIDE_SECOND')]])
}
export function mixedPdf(){
  const stream=(body,dict='')=>Buffer.concat([Buffer.from('<< /Length '+Buffer.byteLength(body)+' '+dict+' >>\nstream\n'),Buffer.from(body),Buffer.from('\nendstream')])
  const page1='BT /F1 16 Tf 40 720 Td (P682_PDF_TEXT_PAGE) Tj ET'
  const scan='q 144 0 0 144 72 300 cm /Im1 Do Q'
  const raw=Buffer.from([0,0,0,255,255,255,255,255,255,0,0,0])
  const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 8 0 R >> >> /Contents 7 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',stream(page1),stream(scan),stream(raw,'/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8')]
  const out=[Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n','latin1')],offsets=[0];let size=out[0].length
  for(let i=0;i<objs.length;i++){const b=Buffer.concat([Buffer.from((i+1)+' 0 obj\n'),Buffer.from(objs[i]),Buffer.from('\nendobj\n')]);offsets.push(size);out.push(b);size+=b.length}
  const rows=['0000000000 65535 f ',...offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n ')]
  out.push(Buffer.from('xref\n0 '+offsets.length+'\n'+rows.join('\n')+'\ntrailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+size+'\n%%EOF\n'))
  return Buffer.concat(out)
}
const pack=(name,bytes)=>({name,bytes:Buffer.from(bytes),sha256:createHash('sha256').update(bytes).digest('hex')})
export function syntheticDocuments(){
  return [
    pack('requirements.md','# Fixture\nP682_MD_PRIVATE\n'),
    pack('source.ts','export const fixture = "P682_CODE_PRIVATE";\n'),
    pack('structure.json','{"status":"P682_JSON_PRIVATE","count":2}\n'),
    pack('rows.csv','label,value\nP682_CSV_PRIVATE,42\n'),
    pack('reference.pdf',mixedPdf()),
    pack('instructions.docx',doc()),
    pack('records.xlsx',sheet()),
    pack('slides.pptx',slides()),
    pack('external.docx',doc({external:true})),
    pack('disguised.docx',doc({macro:true})),
    pack('oversized.txt','P682_BUDGET_START\n'+('x'.repeat(45)+'\n').repeat(980)+'P682_BUDGET_END'),
    pack('notes.txt','P682_TXT_PRIVATE\n')
  ]
}
