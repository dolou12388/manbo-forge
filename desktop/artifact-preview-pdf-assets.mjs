// Build-time only Bun macro. Read only pinned npm-package resources. No
// runtime path resolution, dependency lookup, user files or network access.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
export function pinnedPdfResources(){
  const pkg=path.dirname(require.resolve('pdfjs-dist/package.json'))
  if(JSON.parse(fs.readFileSync(path.join(pkg,'package.json'),'utf8')).version!=='6.5.438')throw Error('Review PDF preview resources before updating the pinned parser')
  const assets={}
  for(const [folder,ext] of [['cmaps',/\.bcmap$/],['standard_fonts',/\.(pfb|ttf)$/]]){
    for(const name of fs.readdirSync(path.join(pkg,folder)).filter(n=>ext.test(n)).sort()){
      if(!/^[a-zA-Z0-9_.-]+$/.test(name))throw Error('Unexpected PDF asset')
      assets[folder+'/'+name]=fs.readFileSync(path.join(pkg,folder,name)).toString('base64')
    }
  }
  const read=rel=>fs.readFileSync(path.join(pkg,rel),'utf8')
  // Serialize at build time to keep Bun's macro value small and portable.
  return JSON.stringify({pdf:read('build/pdf.min.mjs'),worker:read('build/pdf.worker.min.mjs'),assets,
    notices:[read('LICENSE'),read('cmaps/LICENSE'),read('standard_fonts/LICENSE_FOXIT'),read('standard_fonts/LICENSE_LIBERATION')]})
}
