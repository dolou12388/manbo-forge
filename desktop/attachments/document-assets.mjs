// Development-only source fallback. The production bundle plugin substitutes
// exact package assets as embedded strings, so it does not read paths.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const source=path.dirname(require.resolve('pdfjs-dist/package.json'))
export function pdfAsset(kind,name){
  if(typeof name!=='string'||!/^[a-zA-Z0-9_.-]{1,120}$/.test(name))throw Error('Unsupported builtin PDF resource')
  const dir=kind==='cMap'?'cmaps':null
  if(!dir||!name.endsWith('.bcmap'))throw Error('Unsupported builtin PDF resource')
  return new Uint8Array(fs.readFileSync(path.join(source,dir,name)))
}
