import fs from 'node:fs'
import path from 'node:path'

// Reserve a new named directory atomically. Never merge into an existing
// install, repository directories, junctions or network shares. A sibling
// under a local output parent (or a named subfolder of the repo) is fine.
export function reserveBuildOutput(raw,prefix,repo=process.cwd()){
  if(process.platform!=='win32'||typeof raw!=='string'||!/^[A-Za-z]:[\\/]/.test(raw)||raw.includes('\u0000'))throw Error('Set MANBO_OUTPUT to an absolute local Windows directory')
  const dest=path.resolve(raw), name=path.basename(dest), parent=path.dirname(dest)
  if(!name.startsWith(prefix)||!/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(name)||name.endsWith('.'))throw Error('Output must have a fresh '+prefix+'* name')
  // Parent must already exist; compare its physical path to avoid junctions.
  const canonical=fs.realpathSync.native(parent)
  if(path.normalize(canonical).toLowerCase()!==path.normalize(parent).toLowerCase())throw Error('Build output parent may not redirect through a junction')
  const blocked=['build','desktop','src','node_modules','.git','.github'].map(x=>path.resolve(repo,x))
  if(blocked.some(x=>dest.toLowerCase()===x.toLowerCase()||dest.toLowerCase().startsWith(x.toLowerCase()+path.sep)))throw Error('Refusing output in a source/build input directory')
  fs.mkdirSync(dest) // EEXIST rejects ordinary files, directories and links.
  return dest
}
