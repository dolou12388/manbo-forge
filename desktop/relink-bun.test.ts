import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {relinkBunExecutable} from './relink-bun'
test('absence of relinking input keeps existing production behavior',()=>{
  expect(relinkBunExecutable(undefined)).toBeUndefined()
  for(const p of ['', 'bun.exe', 'C:relative.exe','\\\\server\\share\\bun.exe','C:\\tmp\\bun.exe:stream']){
    expect(()=>relinkBunExecutable(p)).toThrow()
  }
})
test('relink base requires an ordinary canonical Windows x64 PE file',()=>{
  const base=fs.realpathSync.native(os.tmpdir())
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(base,'forge-relink-pe-')))
  const file=path.join(dir,'fixture.exe'),linked=path.join(dir,'alias.exe'),junction=path.join(dir,'linked')
  try{
    const pe=Buffer.alloc(90)
    pe.writeUInt16LE(0x5a4d,0);pe.writeUInt32LE(64,60)
    pe.writeUInt32LE(0x4550,64);pe.writeUInt16LE(0x8664,68)
    pe.writeUInt16LE(2,86);pe.writeUInt16LE(0x20b,88)
    fs.writeFileSync(file,pe)
    expect(relinkBunExecutable(file)).toBe(file)
    expect(()=>relinkBunExecutable(dir+'\\..\\'+path.basename(dir)+'\\fixture.exe')).toThrow()
    fs.linkSync(file,linked)
    expect(()=>relinkBunExecutable(file)).toThrow()
    fs.unlinkSync(linked)
    fs.mkdirSync(path.join(dir,'target'))
    fs.writeFileSync(path.join(dir,'target','fixture.exe'),pe)
    fs.symlinkSync(path.join(dir,'target'),junction,'junction')
    expect(()=>relinkBunExecutable(path.join(junction,'fixture.exe'))).toThrow()
    fs.unlinkSync(junction)
    pe.writeUInt16LE(0x14c,68);fs.writeFileSync(file,pe)
    expect(()=>relinkBunExecutable(file)).toThrow()
    fs.writeFileSync(file,'not an executable')
    expect(()=>relinkBunExecutable(file)).toThrow()
  }finally{
    if(fs.existsSync(junction))fs.unlinkSync(junction)
    if(path.dirname(dir).toLowerCase()!==base.toLowerCase()||
      !path.basename(dir).startsWith('forge-relink-pe-')||
      fs.lstatSync(dir).isSymbolicLink()||fs.realpathSync.native(dir).toLowerCase()!==dir.toLowerCase())
      throw Error('Refuse cleanup outside relink test fixture')
    fs.rmSync(dir,{recursive:true,force:true})
  }
})
