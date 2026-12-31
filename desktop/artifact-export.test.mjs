import fs from 'node:fs'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {describe,test,expect,beforeEach,afterEach} from 'bun:test'
import {inspectRestore,inspectExportDestination,writeArtifactExport} from './artifact-export.mjs'

describe.skipIf(process.platform!=='win32')('Windows native artifact export to a user-selected path',()=>{
  const check=(name,fn)=>test(name,fn,30000)
  let base,root,src,out,notes,chosen
  beforeEach(()=>{
    const temp=process.env.TEMP||os.tmpdir()
    const fallback=fs.existsSync('D:\\Temp')?'D:\\Temp':path.dirname(path.dirname(fileURLToPath(import.meta.url)))
    base=fs.realpathSync.native(/^d:\\/i.test(temp)&&!temp.toLowerCase().includes('\\appdata\\')?temp:fallback)
    root=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'manbo-native-export-')))
    notes=Buffer.from([0xef,0xbb,0xbf,65,13,10,66,13,10]);src=path.join(root,'notes.txt');out=path.join(root,'另存副本.TXT')
    fs.writeFileSync(src,notes)
    chosen=(destination=out,options={})=>inspectExportDestination({destination,source:src,name:path.basename(src),...options})
  })
  afterEach(()=>{
    if(!root||path.dirname(root).toLowerCase()!==base.toLowerCase()||!/^manbo-native-export-[\w-]+$/.test(path.basename(root))||!fs.lstatSync(root).isDirectory()||fs.lstatSync(root).isSymbolicLink()||fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase())throw Error('invalid fixture root')
    fs.rmSync(root,{recursive:true,force:true})
  })
  check('restore tickets bind both the snapshot and the original target, and cannot be replayed',()=>{
    const bytes=Buffer.from('before'),hash=x=>createHash('sha256').update(x).digest('hex')
    const inspect=()=>inspectRestore({destination:src,digest:hash(bytes)})
    const t=inspect()
    expect(t.currentHash).toBe(hash(notes))
    expect(()=>writeArtifactExport(t,Buffer.from('other'))).toThrow()
    expect(()=>writeArtifactExport(t,bytes)).toThrow()
    expect(fs.readFileSync(src)).toEqual(notes)
    const raced=inspect()
    fs.writeFileSync(src,'outside')
    expect(()=>writeArtifactExport(raced,bytes)).toThrow()
    expect(fs.readFileSync(src,'utf8')).toBe('outside')
    expect(()=>inspectRestore({destination:out,digest:hash(bytes)})).toThrow()
    expect(()=>inspectRestore({destination:src,digest:hash(bytes),protectedRoots:[root]})).toThrow()
  })
  check('read-only inspection and cancellation; authentic one-use ticket writes original bytes, never path data from a caller',()=>{
    const cancelled=chosen();expect(cancelled.exists).toBe(false)
    expect(fs.readdirSync(root)).toEqual(['notes.txt'])
    expect(()=>writeArtifactExport({...cancelled},notes)).toThrow()
    const t=chosen();expect(Object.isFrozen(t)).toBe(true)
    expect(writeArtifactExport(t,notes)).toEqual({ok:true,bytes:notes.length})
    expect(fs.readFileSync(out)).toEqual(notes);expect(fs.readFileSync(src)).toEqual(notes)
    expect(()=>writeArtifactExport(t,notes)).toThrow()
  })
  check('existing ordinary file changes only after the confirmed ticket is used',()=>{
    fs.writeFileSync(out,'existing')
    const t=chosen();expect(t.exists).toBe(true);expect(fs.readFileSync(out,'utf8')).toBe('existing')
    writeArtifactExport(t,notes)
    expect(fs.readFileSync(out)).toEqual(notes);expect(fs.readdirSync(root).sort()).toEqual([path.basename(out),'notes.txt'].sort())
  })
  check('appeared, edited (same size), deleted or replaced after the picker: preserve the latest state',()=>{
    let t=chosen();fs.writeFileSync(out,'one')
    expect(()=>writeArtifactExport(t,notes)).toThrow();expect(fs.readFileSync(out,'utf8')).toBe('one')
    t=chosen();fs.writeFileSync(out,'two')
    expect(()=>writeArtifactExport(t,notes)).toThrow();expect(fs.readFileSync(out,'utf8')).toBe('two')
    t=chosen();fs.unlinkSync(out)
    expect(()=>writeArtifactExport(t,notes)).toThrow();expect(fs.existsSync(out)).toBe(false)
    fs.writeFileSync(out,'two');t=chosen();fs.renameSync(out,path.join(root,'old.txt'));fs.writeFileSync(out,'two')
    expect(()=>writeArtifactExport(t,notes)).toThrow();expect(fs.readFileSync(out,'utf8')).toBe('two')
  })
  check('a replaced parent or changed source cancels even with a matching path and target contents',()=>{
    const dir=path.join(root,'folder');fs.mkdirSync(dir)
    const destination=path.join(dir,'copy.txt'),t=chosen(destination)
    fs.renameSync(dir,path.join(root,'previous'));fs.mkdirSync(dir)
    expect(()=>writeArtifactExport(t,notes)).toThrow();expect(fs.readdirSync(dir)).toEqual([])
    const u=chosen(destination);fs.appendFileSync(src,'after')
    expect(()=>writeArtifactExport(u,notes)).toThrow();expect(fs.readdirSync(dir)).toEqual([])
  })
  check('extension/canonical path, application/system/credential roots and source aliases are refused before writing',()=>{
    for(const dest of [src,src.toUpperCase(),path.join(root,'script.exe'),path.join(root,'report.docm'),path.join(root,'copy.url'),path.join(root,'summary.pdf'),path.join(root,'credentials.txt'),path.join(root,'.notes.txt'),path.join(root,'AppData','copy.txt'),path.join(root,'Startup','copy.txt'),path.join(process.env.SystemRoot,'copy.txt'),'relative.txt',root+'\\..\\copy.txt']){
      expect(()=>chosen(dest)).toThrow()
    }
    expect(()=>chosen(out,{protectedRoots:[root]})).toThrow()
    const secret=path.join(root,'private-settings');fs.mkdirSync(secret)
    expect(()=>chosen(path.join(secret,'copy.txt'),{protectedRoots:[secret]})).toThrow()
    const alias=path.join(root,'linked.txt');fs.linkSync(src,alias)
    try{expect(()=>chosen(alias)).toThrow();expect(()=>chosen(out)).toThrow()}finally{fs.unlinkSync(alias)}
    const junction=path.join(root,'junction');fs.symlinkSync(secret,junction,'junction')
    try{expect(()=>chosen(path.join(junction,'copy.txt'))).toThrow()}finally{fs.unlinkSync(junction)}
    expect(fs.readFileSync(src)).toEqual(notes);expect(fs.existsSync(out)).toBe(false)
  })
  check('native hidden file and native hidden directory (without dot names) refuse overwrite or new copies',()=>{
    fs.writeFileSync(out,'existing')
    const folder=path.join(root,'hidden-dir');fs.mkdirSync(folder)
    const attr=(f,h)=>{const r=spawnSync(path.join(process.env.SystemRoot,'System32','attrib.exe'),[h?'+H':'-H',f],{windowsHide:true,shell:false,timeout:2000});expect(r.status).toBe(0)}
    try{
      attr(out,true);attr(folder,true)
      expect(()=>chosen()).toThrow();expect(()=>chosen(path.join(folder,'copy.txt'))).toThrow()
      expect(fs.readFileSync(out,'utf8')).toBe('existing')
    }finally{attr(out,false);attr(folder,false)}
  })
  check('limit bounds and a malformed or reused ticket never modify an existing file',()=>{
    fs.writeFileSync(out,'original')
    const t=chosen();expect(()=>writeArtifactExport(t,'not bytes')).toThrow();expect(()=>writeArtifactExport(t,notes)).toThrow()
    const u=chosen();expect(()=>writeArtifactExport(u,Buffer.alloc(16*1024*1024+1))).toThrow()
    const v=chosen();expect(()=>writeArtifactExport(v,new Uint8Array(new SharedArrayBuffer(1)))).toThrow()
    fs.truncateSync(out,16*1024*1024+1);expect(()=>chosen()).toThrow()
    expect(fs.lstatSync(out).size).toBe(16*1024*1024+1);expect(fs.readFileSync(src)).toEqual(notes)
  })
  check('ordinary late publisher is not overwritten; displaced original stays recoverable if the name was taken',()=>{
    fs.writeFileSync(out,'previous-data');const t=chosen(),link=fs.linkSync
    // No production hooks. Emulate an independent editor saving a new file
    // between parking the old one and publishing this copy.
    fs.linkSync=(a,b)=>{if(b===out&&path.basename(a)==='pending')fs.writeFileSync(out,'external-data',{flag:'wx'});return link(a,b)}
    let error;try{writeArtifactExport(t,notes)}catch(e){error=e}finally{fs.linkSync=link}
    expect(error?.code).toBe('ARTIFACT_EXPORT_RECOVERY');expect(error.message).not.toContain(root)
    expect(fs.readFileSync(error.recoveryPath,'utf8')).toBe('previous-data')
    expect(fs.readFileSync(out,'utf8')).toBe('external-data')
    const tmp=fs.readdirSync(root).find(x=>x.startsWith('.forge-export-'));expect(tmp).toBeTruthy()
    expect(fs.readFileSync(path.join(root,tmp,'original'),'utf8')).toBe('previous-data');expect(fs.readFileSync(src)).toEqual(notes)
  })
})
