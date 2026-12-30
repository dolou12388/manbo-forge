import {test,expect} from 'bun:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import {createWorkspaceDocumentReader as create,workspaceDocumentLimits as L} from './workspace-document-reader.mjs'
import {inspectDocument,documentLimits} from './attachments/document-parser.mjs'
import {records,zipFixture,pdfFixture} from './attachments/document-fixtures.mjs'
import {openFileAccess} from './external-files.mjs'
import {execute} from './tools.mjs'
import {instructionTargets} from './project-instructions.mjs'

const windows=process.platform==='win32'?test:test.skip
const json=result=>JSON.parse(result.output.split('\n').slice(1).join('\n'))
const sig=()=>new AbortController().signal
async function fixture(run){
  const root=await fs.mkdtemp(path.join(process.cwd(),'forge-docread-test-')),workspace=path.join(root,'workspace')
  await fs.mkdir(workspace)
  const put=async(name,bytes,base=workspace)=>{const file=path.join(base,name);await fs.writeFile(file,bytes);return file}
  const make=options=>create({workspace,valid:()=>true,roots:()=>[],parse:inspectDocument,...options})
  try{await run({root,workspace,put,make})}finally{
    if(!/^forge-docread-test-[a-zA-Z0-9]+$/.test(path.relative(process.cwd(),root)))throw Error('unsafe fixture cleanup')
    await fs.rm(root,{recursive:true,force:true})
  }
}
windows('actual local DOCX, XLSX, PPTX and PDF through guarded workspace reader; empty PDF page not OCR',async()=>{
  await fixture(async({workspace,put,make})=>{
    const docs=[['离线文档（详细稿）.docx',zipFixture(records.docx()),'DOCX 42 & 中文'],['预算.xlsx',zipFixture(records.xlsx()),'Second Sheet'],['演示.pptx',zipFixture(records.pptx()),'Slide A 中文'],['参考.pdf',pdfFixture(),'PDF page one 8174']]
    const r=make(),read=async(path)=>json(await r.read({path},sig()))
    for(const [name,bytes,match] of docs){
      await put(name,bytes)
      const v=await read(name)
      expect(v.kind).toBe(name.split('.').at(-1));expect(v.text).toContain(match);expect(v.hasText).toBe(true)
      expect(v.complete).toBe(true);expect(v.nextCursor).toBeNull()
      if(v.kind==='pdf')expect(v.warnings.join(' ')).toMatch(/OCR|文字层|文字/)
    }
    await put('fifth.docx',docs[0][1]);await expect(r.read({path:'fifth.docx'},sig())).rejects.toThrow('上限')
    await expect(execute(workspace,'read_file',{path:docs[0][0]},()=>false,sig())).rejects.toThrow()
    expect(instructionTargets('read_document',{path:'sub/doc.docx'})).toEqual(['sub/doc.docx'])
    await expect(execute(workspace,'read_document',{path:docs[0][0]},()=>false,sig())).rejects.toThrow('未授权')
  })
},60000)
windows('path traversal, absent full permission, hard link, junction, protected root, malformed and oversize bytes denied',async()=>{
  await fixture(async({root,workspace,put,make})=>{
    const bytes=zipFixture(records.docx()),outside=await put('external.docx',bytes,root),normal=await put('normal.docx',bytes)
    await fs.link(normal,path.join(workspace,'linked.docx'))
    await fs.symlink(root,path.join(workspace,'junction'),'junction')
    await put('broken.docx',Buffer.from('not a package'))
    const huge=await put('huge.docx',Buffer.from('x'));await fs.truncate(huge,documentLimits.raw+1)
    await put('plain.txt','hello')
    let parsed=0;const r=make({parse:async(input)=>{parsed++;return inspectDocument(input)}})
    for(const file of ['../external.docx',outside,'linked.docx','junction/external.docx','huge.docx','plain.txt'])await expect(r.read({path:file},sig())).rejects.toThrow()
    expect(parsed).toBe(0)
    await expect(r.read({path:'broken.docx'},sig())).rejects.toThrow();expect(parsed).toBe(1)
    const protectedDir=path.join(workspace,'protected');await fs.mkdir(protectedDir);await put('blocked.docx',bytes,protectedDir)
    await expect(make({roots:()=>[protectedDir]}).read({path:'protected/blocked.docx'},sig())).rejects.toThrow()
    expect(parsed).toBe(1)
    let live=true;const access=openFileAccess(workspace,[outside],()=>live)
    expect(json(await make().read({path:outside},sig(),access)).text).toContain('DOCX 42')
    live=false;await expect(make().read({path:outside},sig(),access)).rejects.toThrow()
  })
},60000)
windows('bounded one-use cursor, unchanged snapshot, turn ownership, cancellation and attempt/byte ceilings',async()=>{
  await fixture(async({root,workspace,put,make})=>{
    const bytes=zipFixture(records.docx()),file=await put('paged.docx',bytes)
    const text='甲🌲\n'.repeat(3000),large={kind:'docx',sections:[{label:'Page 1',text},{label:'Page 2',text}],warnings:[],truncated:false}
    let live=true,parses=0;const r=make({valid:()=>live,parse:async()=>{parses++;return large}})
    const first=await r.read({path:'paged.docx'},sig()),a=json(first);expect(a.nextCursor).toBeTruthy();expect(a.complete).toBe(false);expect(Buffer.byteLength(first.output)).toBeLessThanOrEqual(L.pageBytes)
    let total=Buffer.byteLength(first.output),cursor=a.nextCursor
    await expect(make().read({path:'paged.docx',cursor},sig())).rejects.toThrow('游标')
    await expect(r.read({path:'paged.docx'},sig())).rejects.toThrow('已读取')
    const second=await r.read({path:'paged.docx',cursor},sig()),b=json(second);total+=Buffer.byteLength(second.output)
    expect(b.text.length).toBeGreaterThan(0);expect(parses).toBe(1)
    await expect(r.read({path:'paged.docx',cursor},sig())).rejects.toThrow('游标')
    for(let c=b.nextCursor;c;){
      const next=await r.read({path:'paged.docx',cursor:c},sig());total+=Buffer.byteLength(next.output);const v=json(next);c=v.nextCursor
      expect(v.turnTruncated||v.complete||!!c).toBe(true)
    }
    expect(total).toBeLessThanOrEqual(L.turnBytes)
    live=false;expect(first.current()).toBe(false);await expect(r.read({path:'paged.docx'},sig())).rejects.toThrow('授权')
    const stale=make({parse:async()=>large}),p=json(await stale.read({path:'paged.docx'},sig()))
    await fs.appendFile(file,'changed')
    await expect(stale.read({path:'paged.docx',cursor:p.nextCursor},sig())).rejects.toThrow()
    // A change during a parser run cannot result in delivery of a stale body.
    await put('stale.docx',bytes)
    await expect(make({parse:async()=>{await fs.appendFile(path.join(path.dirname(file),'stale.docx'),'changed');return large}}).read({path:'stale.docx'},sig())).rejects.toThrow()
    await put('cancel.docx',bytes)
    const controller=new AbortController(),cancelled=make({parse:async()=>{controller.abort();return large}})
    await expect(cancelled.read({path:'cancel.docx'},controller.signal)).rejects.toThrow('授权')
    await expect(make({initialDocumentContext:'x'.repeat(30000)}).read({path:'cancel.docx'},sig())).rejects.toThrow('上限')
    const originalRoot=make();await fs.rename(workspace,path.join(root,'workspace-old'));await fs.mkdir(workspace);await put('cancel.docx',bytes)
    await expect(originalRoot.read({path:'cancel.docx'},sig())).rejects.toThrow('授权')
  })
},60000)
