import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
// Copy only the Bun-locked updater closure. Never copy an entire root node_modules.
function copyDependency(name,from,destination,ancestors=[]){
  if(ancestors.includes(name))throw Error('Unexpected dependency cycle '+name)
  const resolved=createRequire(path.join(from,'package.json')).resolve(name+'/package.json')
  const source=path.dirname(resolved),meta=JSON.parse(fs.readFileSync(resolved,'utf8')),target=path.join(destination,...name.split('/'))
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.cpSync(source,target,{recursive:true,filter:p=>path.relative(source,p).split(path.sep)[0]!=='node_modules'})
  for(const dep of Object.keys(meta.dependencies||{}))copyDependency(dep,source,path.join(target,'node_modules'),[...ancestors,name])
}

export function copyUpgrader(root,dest){copyDependency('electron-updater',root,dest)}
export function copyNotices(root,dest){
  for(const name of ['LICENSE','THIRD-PARTY-NOTICES.md','THIRD_PARTY_SOURCE.md','third_party']){
    fs.cpSync(path.join(root,name),path.join(dest,name),{recursive:true,errorOnExist:true,force:false})
  }
}
// Strip products from earlier partial/dev builds: file names are explicit.
export const appFiles=['agent.exe','main.cjs','document-worker.cjs','ui.js','index.html','preload.cjs','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css','computer-uia.ps1','package.json']
export const appAssets=['forge-icon.ico','forge-icon.png','forge-icon-256.png','forge-icon.svg','forge-mark.svg']
export function copyClientApp(root,dest){
  fs.mkdirSync(path.join(dest,'assets'),{recursive:true})
  for(const file of appFiles.concat(appAssets.map(f=>'assets/'+f))){
    const src=path.join(root,'build',file)
    if(!fs.lstatSync(src).isFile())throw Error('Missing plain application file: '+file)
    fs.copyFileSync(src,path.join(dest,file),fs.constants.COPYFILE_EXCL)
  }
}
