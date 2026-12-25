import {crc32,deflateRawSync} from 'node:zlib'
export function zipFixture(entries,{deflate=true,descriptor=false}={}){
  const chunks=[],central=[]
  let offset=0
  for(const [name,source] of entries){
    const data=Buffer.from(source),nm=Buffer.from(name),comp=deflate?deflateRawSync(data):data,crc=crc32(data),method=deflate?8:0,flag=descriptor?8:0
    const a=Buffer.alloc(30);a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt16LE(flag,6);a.writeUInt16LE(method,8)
    if(!descriptor){a.writeUInt32LE(crc,14);a.writeUInt32LE(comp.length,18);a.writeUInt32LE(data.length,22)}
    a.writeUInt16LE(nm.length,26)
    const d=Buffer.alloc(descriptor?16:0)
    if(descriptor){d.writeUInt32LE(0x08074b50,0);d.writeUInt32LE(crc,4);d.writeUInt32LE(comp.length,8);d.writeUInt32LE(data.length,12)}
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(flag,8);c.writeUInt16LE(method,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(comp.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(nm.length,28);c.writeUInt32LE(offset,42)
    chunks.push(a,nm,comp,d);central.push(c,nm);offset+=a.length+nm.length+comp.length+d.length
  }
  const c=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(c.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...chunks,c,end])
}
export const n={w:'http://schemas.openxmlformats.org/wordprocessingml/2006/main',s:'http://schemas.openxmlformats.org/spreadsheetml/2006/main',p:'http://schemas.openxmlformats.org/presentationml/2006/main',a:'http://schemas.openxmlformats.org/drawingml/2006/main',r:'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
const rel=rows=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+rows.map(([id,type,target,mode])=>'<Relationship Id="'+id+'" Type="'+n.r+'/'+type+'" Target="'+target+'"'+(mode?' TargetMode="'+mode+'"':'')+'/>').join('')+'</Relationships>'
const types=(entries)=>'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+entries.map(([part,type])=>'<Override PartName="/'+part+'" ContentType="'+type+'"/>').join('')+'</Types>'
export const records={
 docx:()=>[
 ['[Content_Types].xml',types([['word/document.xml','application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml']])],
 ['_rels/.rels',rel([['rId1','officeDocument','word/document.xml']])],
 ['word/document.xml','<w:document xmlns:w="'+n.w+'"><w:body><w:p><w:r><w:t>DOCX 42 &amp; 中文</w:t></w:r><w:r><w:tab/><w:t>Alpha</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>']],
 xlsx:()=>[
 ['[Content_Types].xml',types([['xl/workbook.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml']])],
 ['_rels/.rels',rel([['rId1','officeDocument','xl/workbook.xml']])],
 ['xl/workbook.xml','<workbook xmlns="'+n.s+'" xmlns:r="'+n.r+'"><sheets><sheet name="Budget" r:id="r2"/><sheet name="Notes" r:id="r1"/></sheets></workbook>'],
 ['xl/_rels/workbook.xml.rels',rel([['r1','worksheet','worksheets/sheet1.xml'],['r2','worksheet','worksheets/sheet2.xml'],['strings','sharedStrings','sharedStrings.xml']])],
 ['xl/sharedStrings.xml','<sst xmlns="'+n.s+'"><si><r><t>Shared </t></r><r><t>中文</t></r></si></sst>'],
 ['xl/worksheets/sheet1.xml','<worksheet xmlns="'+n.s+'"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Second Sheet</t></is></c></row></sheetData></worksheet>'],
 ['xl/worksheets/sheet2.xml','<worksheet xmlns="'+n.s+'"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>SUM(2,3)</f><v>5</v></c></row></sheetData></worksheet>']],
 pptx:()=>[
 ['[Content_Types].xml',types([['ppt/presentation.xml','application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml']])],
 ['_rels/.rels',rel([['rId1','officeDocument','ppt/presentation.xml']])],
 ['ppt/presentation.xml','<p:presentation xmlns:p="'+n.p+'" xmlns:r="'+n.r+'"><p:sldIdLst><p:sldId id="256" r:id="r2"/><p:sldId id="257" r:id="r1"/></p:sldIdLst></p:presentation>'],
 ['ppt/_rels/presentation.xml.rels',rel([['r1','slide','slides/slide1.xml'],['r2','slide','slides/slide2.xml']])],
 ['ppt/slides/slide1.xml','<p:sld xmlns:p="'+n.p+'" xmlns:a="'+n.a+'"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Line B</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'],
 ['ppt/slides/slide2.xml','<p:sld xmlns:p="'+n.p+'" xmlns:a="'+n.a+'"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide A 中文</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>']]
}
export function pdfFixture(){
  // Genuine PDF cross-reference table, Helvetica text on first page, raster-only
  // second page. No real human information or image file.
  const stream=x=>'<< /Length '+Buffer.byteLength(x,'ascii')+' >>\nstream\n'+x+'\nendstream'
  const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 240] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 240] /Resources << /XObject << /Im 8 0 R >> >> /Contents 7 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  stream('BT /F1 14 Tf 40 180 Td (PDF page one 8174) Tj ET'),
  stream('q 100 0 0 100 10 10 cm /Im Do Q'),
  '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 3 >>\nstream\n\xFF\x80\x20\nendstream']
  return makePdf(objects)
}
export function pdfChineseFixture(){
  const s='BT /F1 14 Tf 40 180 Td <4E2D65876D4B8BD5> Tj ET'
  return makePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>',
    '<< /Length '+s.length+' >>\nstream\n'+s+'\nendstream'
  ])
}
function makePdf(objects){
  let text='%PDF-1.4\n%\xF1\xF2\xF3\xF4\n'
  let offsets=[]
  for(let i=0;i<objects.length;i++){offsets.push(text.length);text+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}
  const xref=text.length;text+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')
  text+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
  return Buffer.from(text,'latin1')
}
