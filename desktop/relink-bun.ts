// Build-time-only override for recipients rebuilding LGPL components of Bun.
// Accept a user-supplied native Windows x64 executable, never a runtime setting.
import fs from 'node:fs'
import path from 'node:path'
export function relinkBunExecutable(input:string|undefined):string|undefined{
  if(input===undefined)return undefined
  if(process.platform!=='win32'||!input||!/^[A-Za-z]:[\\/]/.test(input)||
    /[\x00-\x1f:]/.test(input.slice(2))||path.extname(input).toLowerCase()!=='.exe')
    throw Error('MANBO_RELINK_BUN must be an absolute local Windows x64 executable')
  const full=path.resolve(input)
  const same=(a:string,b:string)=>a.replaceAll('/','\\').toLowerCase()===b.replaceAll('/','\\').toLowerCase()
  if(!same(input,full))throw Error('MANBO_RELINK_BUN must be a canonical path')
  const root=path.parse(full).root
  let current=root
  for(const segment of path.relative(root,full).split(path.sep)){
    current=path.join(current,segment)
    if(fs.lstatSync(current).isSymbolicLink())throw Error('MANBO_RELINK_BUN cannot use junctions or links')
  }
  const st=fs.lstatSync(full)
  if(!st.isFile()||st.nlink!==1||!same(full,fs.realpathSync.native(full)))
    throw Error('MANBO_RELINK_BUN must be a plain local file')
  const fd=fs.openSync(full,'r')
  try{
    const dos=Buffer.alloc(64)
    if(fs.readSync(fd,dos,0,dos.length,0)!==dos.length||dos.readUInt16LE(0)!==0x5a4d)
      throw Error('MANBO_RELINK_BUN is not a valid PE executable')
    const offset=dos.readUInt32LE(60),pe=Buffer.alloc(26)
    if(offset<64||offset>1024*1024||offset>st.size-pe.length||
      fs.readSync(fd,pe,0,pe.length,offset)!==pe.length||pe.readUInt32LE(0)!==0x4550||
      pe.readUInt16LE(4)!==0x8664||!(pe.readUInt16LE(22)&2)||pe.readUInt16LE(24)!==0x20b)
      throw Error('MANBO_RELINK_BUN must be a Windows x64 PE32+ executable')
  }finally{fs.closeSync(fd)}
  return full
}
