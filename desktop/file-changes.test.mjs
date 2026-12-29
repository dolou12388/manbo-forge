import {test,expect,afterEach} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execute} from './tools.mjs'
import {applyFileChanges,undoFileChange,readTextFile,changeVersion} from './file-changes.mjs'

const fixtures=[]
function fixture(){
  const base=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-p4-change-')))
  fixtures.push(root);return root
}
afterEach(()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  for(const root of fixtures.splice(0)){
    if(path.dirname(root).toLowerCase()!==base.toLowerCase()||!path.basename(root).startsWith('manbo-p4-change-'))throw Error('test cleanup outside fixture')
    fs.rmSync(root,{recursive:true,force:true})
  }
})
const signal=()=>new AbortController().signal
const allow=async()=>true
const put=(root,name,text)=>fs.writeFileSync(path.join(root,name),text)
const get=(root,name)=>fs.readFileSync(path.join(root,name),'utf8')
const sha=value=>createHash('sha256').update(value).digest('hex')
const clone=x=>JSON.parse(JSON.stringify(x))
function checkpointList(){
  const checkpoints=[]
  return {checkpoints,hooks:{checkpoint(r){checkpoints.push(clone(r));return true}}}
}

test('line ranges include the requested first and last line, preserve blanks and never renumber adjacent code',()=>{
  const root=fixture(),file='main.ts'
  put(root,file,'first\r\n\r\nthird\nlast')
  const excerpt=(a,b)=>readTextFile(root,file,a,b).split('\n').slice(1)
  expect(excerpt(1,1)).toEqual(['1: first'])
  expect(excerpt(2,3)).toEqual(['2: ','3: third'])
  expect(excerpt(4,20)).toEqual(['4: last'])
  expect(excerpt(undefined,1)).toEqual(['1: first'])
  expect(()=>excerpt(5,5)).toThrow()
  put(root,file,Array.from({length:1002},(_,i)=>'x'+(i+1)).join('\n'))
  expect(excerpt(2)).toHaveLength(200)
  expect(excerpt(2,1001).at(-1)).toBe('1001: x1001')
  expect(()=>excerpt(2,1002)).toThrow()
})

test('numbered excerpts round trip through exact editing without changing surrounding Markdown or CRLF',async()=>{
  const root=fixture(),file='review.md'
  const prefix='\uFEFF# 综述\r\n\r\n## 第一节\r\n我的手写内容  \r\n\r\n'
  const suffix='\r\n\r\n## 第三节\r\n[1]: https://example.invalid/article\r\n'
  const original=prefix+'## 第二节\r\n旧段落 [1]'+suffix
  put(root,file,original)
  const excerpt=readTextFile(root,file,6,7)
  const oldText=excerpt.split('\n').slice(1).map(line=>line.replace(/^\d+: /,'')).join('\n')
  const {receipt}=await applyFileChanges(root,'edit_file',{path:file,oldText,newText:'## 第二节\n改写 [1]\n补充'},allow,signal())
  expect(get(root,file)).toBe(prefix+'## 第二节\r\n改写 [1]\r\n补充'+suffix)
  expect(receipt.files[0].stats).toEqual({added:2,removed:1})
  await undoFileChange(root,receipt,allow,signal())
  expect(get(root,file)).toBe(original)
})
test('single-line target expanded to several lines uses the host file EOL and preserves exact matching',async()=>{
  const root=fixture(),file='code.ts'
  put(root,file,'// keep\r\nconst n = 1\r\n')
  const edits=[{path:file,operation:'replace',oldText:'const n = 1',newText:'const n = 2\nexport {n}'}]
  await applyFileChanges(root,'apply_patch',{edits},allow,signal())
  expect(get(root,file)).toBe('// keep\r\nconst n = 2\r\nexport {n}\r\n')
  let approvals=0
  const reject=async()=>{approvals++;return false}
  for(const [source,fragment] of [['a\r\nb\r\na\r\nb','a\nb'],['a\r\nb\nc','a\nb'],['a \r\nb','a\nb']]){
    put(root,file,source)
    await expect(applyFileChanges(root,'edit_file',{path:file,oldText:fragment,newText:'other'},reject,signal())).rejects.toThrow()
    expect(get(root,file)).toBe(source)
  }
  expect(approvals).toBe(0)
})
test('a stale full rewrite cannot erase a manual change, even after a narrow edit; a new full read refreshes it',async()=>{
  const root=fixture(),file='draft.md',hooks={observedFiles:new Map()}
  const read=(start,end)=>execute(root,'read_file',{path:file,startLine:start,endLine:end},allow,signal(),hooks)
  let asks=0
  const write=content=>execute(root,'write_file',{path:file,content},async()=>{asks++;return true},signal(),hooks)
  put(root,file,'A\nB');await read()
  put(root,file,'A user\nB');await read(2,2)
  await expect(write('A\nC')).rejects.toThrow(/已变化/)
  await execute(root,'edit_file',{path:file,oldText:'B',newText:'C'},allow,signal(),hooks)
  await expect(write('A\nD')).rejects.toThrow(/已变化/)
  expect(get(root,file)).toBe('A user\nC');expect(asks).toBe(0)
  await read();await write('A user\nD');await write('A user\nE')
  expect(get(root,file)).toBe('A user\nE');expect(asks).toBe(2)
})

test('exact unique edit preserves original BOM and CRLF, emits correct diff and receipt',async()=>{
  const root=fixture()
  const old='\uFEFFheader\r\nbefore\r\ntail\r\n',expected='\uFEFFheader\r\nafter\r\ntail\r\n'
  put(root,'exact.txt',old)
  const approvals=[],{checkpoints,hooks}=checkpointList()
  const result=await applyFileChanges(root,'edit_file',{path:'exact.txt',oldText:'before\r\n',newText:'after\r\n'},async a=>{approvals.push(a);return true},signal(),hooks)
  expect(result.text).toBe('已编辑 exact.txt')
  expect(get(root,'exact.txt')).toBe(expected)
  expect(readTextFile(root,'exact.txt')).toBe(expected)
  expect(approvals.length).toBe(1);expect(approvals[0].detail).toContain('-before\r');expect(approvals[0].detail).toContain('+after\r')
  expect(approvals[0].transaction).toMatchObject({index:1,total:1,undo:false})
  const receipt=result.receipt,file=receipt.files[0]
  expect(receipt.version).toBe(changeVersion);expect(receipt.root).toBe(root);expect(receipt.state).toBe('applied')
  expect(file.before.sha256).toBe(sha(old));expect(Buffer.from(file.before.data,'base64').toString('utf8')).toBe(old)
  expect(file.before.length).toBe(Buffer.byteLength(old));expect(file.after.sha256).toBe(sha(expected));expect(file.after.identity).toBeDefined()
  expect(checkpoints.map(r=>r.state)).toContain('prepared');expect(checkpoints.some(r=>r.files[0].state==='writing')).toBe(true);expect(checkpoints.at(-1).state).toBe('applied')
})
test('ambiguous and absent exact matches fail before approval or file changes',async()=>{
  const root=fixture();put(root,'amb.txt','same\nsame\n')
  let approvals=0
  const ask=async()=>{approvals++;return true}
  await expect(applyFileChanges(root,'edit_file',{path:'amb.txt',oldText:'same',newText:'other'},ask,signal())).rejects.toThrow(/多次/)
  await expect(applyFileChanges(root,'edit_file',{path:'amb.txt',oldText:'missing',newText:'other'},ask,signal())).rejects.toThrow(/找不到/)
  expect(approvals).toBe(0);expect(get(root,'amb.txt')).toBe('same\nsame\n')
})
test('multi-file patch denies second approval, no writes or deletions occur',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  const seen=[],{checkpoints,hooks}=checkpointList()
  const result=await applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'delete',oldText:'old2'},
  ]},async a=>{seen.push(a);return seen.length===1},signal(),hooks)
  expect(seen.length).toBe(2);expect(seen[1].transaction).toMatchObject({index:2,total:2});expect(seen[1].delete).toBe(true)
  expect(result.receipt.state).toBe('rejected');expect(result.receipt.files.every(f=>f.state==='not_applied')).toBe(true)
  expect(get(root,'one.txt')).toBe('old1');expect(get(root,'two.txt')).toBe('old2')
  expect(checkpoints.some(r=>r.state==='applying')).toBe(false)
})
test('external content changed before commit invalidates whole patch without overwriting',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  let approvals=0;const {checkpoints,hooks}=checkpointList()
  await expect(applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},async()=>{if(++approvals===2)put(root,'one.txt','external-edit');return true},signal(),hooks)).rejects.toThrow(/已变化/)
  expect(get(root,'one.txt')).toBe('external-edit');expect(get(root,'two.txt')).toBe('old2')
  expect(checkpoints.at(-1).state).toBe('conflict');expect(checkpoints.at(-1).files.every(f=>f.state==='not_applied')).toBe(true)
})
test('approved multi-file modify/create/delete and explicit undo restore original exact bytes',async()=>{
  const root=fixture();put(root,'one.txt','\uFEFFold1\r\n');put(root,'remove.txt','remove\r\n')
  const approvals=[]
  const result=await applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'create.txt',operation:'create',newText:'new-file\r\n'},
    {path:'remove.txt',operation:'delete',oldText:'remove\r\n'},
  ]},async a=>{approvals.push(a);return true},signal(),checkpointList().hooks)
  expect(approvals.length).toBe(3);expect(approvals[1].create).toBe(true);expect(approvals[2].delete).toBe(true)
  expect(result.receipt.state).toBe('applied')
  expect(get(root,'one.txt')).toBe('\uFEFFnew1\r\n');expect(get(root,'create.txt')).toBe('new-file\r\n')
  expect(fs.existsSync(path.join(root,'remove.txt'))).toBe(false)
  expect(result.receipt.files[1].before).toBeNull();expect(result.receipt.files[2].after).toBeNull()
  const undoApprovals=[]
  const undone=await undoFileChange(root,result.receipt,async a=>{undoApprovals.push(a);return true},signal(),checkpointList().hooks)
  expect(undone.receipt.state).toBe('applied');expect(undone.receipt.sourceId).toBe(result.receipt.id)
  expect(undoApprovals.every(a=>a.transaction.undo)).toBe(true)
  expect(get(root,'one.txt')).toBe('\uFEFFold1\r\n');expect(fs.existsSync(path.join(root,'create.txt'))).toBe(false)
  expect(get(root,'remove.txt')).toBe('remove\r\n')
})
test('undo conflicts with external edit before approval and preserves every current file',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  const result=await applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},allow,signal(),checkpointList().hooks)
  put(root,'two.txt','external-edit')
  let calls=0
  await expect(undoFileChange(root,result.receipt,async()=>{calls++;return true},signal())).rejects.toThrow(/撤销冲突/)
  expect(calls).toBe(0);expect(get(root,'one.txt')).toBe('new1');expect(get(root,'two.txt')).toBe('external-edit')
})
test('undo detects modification during approval, leaves externally edited and other files unchanged',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  const result=await applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},allow,signal(),checkpointList().hooks)
  let calls=0
  const undo=await undoFileChange(root,result.receipt,async()=>{if(++calls===2)put(root,'two.txt','external-during-undo');return true},signal(),checkpointList().hooks)
  expect(undo.receipt.state).toBe('conflict')
  expect(get(root,'one.txt')).toBe('new1');expect(get(root,'two.txt')).toBe('external-during-undo')
})
test('collision on second file after first committed rolls back only first, preserves outside write',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  let injected=false,last
  const hooks={checkpoint(r){
    last=clone(r)
    if(!injected&&r.state==='applying'&&r.files[0].state==='applied'){
      injected=true;put(root,'two.txt','external-after-first')
    }
    return true
  }}
  await expect(applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},allow,signal(),hooks)).rejects.toThrow(/回滚/)
  expect(injected).toBe(true);expect(last.state).toBe('rolled_back');expect(last.files[0].state).toBe('rolled_back')
  expect(get(root,'one.txt')).toBe('old1');expect(get(root,'two.txt')).toBe('external-after-first')
})
test('checkpoint fails after first written; no later side effect, unknown conservative receipt',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  let failed=false,last
  const hooks={checkpoint(r){
    last=clone(r)
    if(r.state==='applying'&&r.files[0].state==='applied'){failed=true;return false}
    return true
  }}
  await expect(applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},allow,signal(),hooks)).rejects.toThrow(/日志未能安全保存/)
  expect(failed).toBe(true);expect(last.state).toBe('unknown')
  expect(get(root,'one.txt')).toBe('new1');expect(get(root,'two.txt')).toBe('old2')
  expect(last.files[1].state).not.toBe('applied')
})
test('stop before commit, no side effects and receipt conflict',async()=>{
  const root=fixture();put(root,'one.txt','old1');put(root,'two.txt','old2')
  const controller=new AbortController();let approvals=0
  const {checkpoints,hooks}=checkpointList()
  await expect(applyFileChanges(root,'apply_patch',{edits:[
    {path:'one.txt',operation:'replace',oldText:'old1',newText:'new1'},
    {path:'two.txt',operation:'replace',oldText:'old2',newText:'new2'},
  ]},async()=>{if(++approvals===2)controller.abort();return true},controller.signal,hooks)).rejects.toThrow(/未执行任何写入/)
  expect(get(root,'one.txt')).toBe('old1');expect(get(root,'two.txt')).toBe('old2')
  expect(checkpoints.at(-1).state).toBe('conflict')
})
test('protected paths and links denied before approval',async()=>{
  const root=fixture();put(root,'.env','secrets');put(root,'normal.txt','normal')
  fs.linkSync(path.join(root,'normal.txt'),path.join(root,'alias.txt'))
  let approvals=0;const ask=async()=>{approvals++;return true}
  for(const filename of ['.env','../escaped.txt','alias.txt','normal.txt:stream']){
    await expect(applyFileChanges(root,'write_file',{path:filename,content:'BAD'},ask,signal())).rejects.toThrow()
  }
  expect(approvals).toBe(0);expect(get(root,'.env')).toBe('secrets');expect(get(root,'normal.txt')).toBe('normal')
})
