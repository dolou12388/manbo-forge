import {copyFileSync,mkdirSync,writeFileSync,cpSync,readFileSync,unlinkSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {reserveBuildOutput} from './build-output.mjs'
import {copyUpgrader,copyNotices,copyClientApp} from './distribution-inputs.mjs'
import {createRequire} from 'node:module'
import {validDistributionPolicy,isInstallerFixture,BRAND_NAME,LEGACY_IDENTITY} from './release-policy.mjs'
import {checkCatalog} from '../scripts/changelog-catalog.mjs'
const require=createRequire(import.meta.url)
checkCatalog()
const rootVersion=JSON.parse(readFileSync('package.json','utf8')).version
const installerStage=process.argv.includes('--installer-stage')
const option=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1]}
const policy=installerStage?JSON.parse(readFileSync(option('--policy'),'utf8')):null
const version=installerStage?(option('--version')||rootVersion):rootVersion
if(installerStage&&(!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)||!validDistributionPolicy(policy)))throw Error('Installer stage configuration invalid')
const fixture=installerStage&&isInstallerFixture(policy)
const bun=(...args)=>execFileSync(process.execPath,args,{stdio:'inherit'})
if(process.argv.includes('--ui')&&(process.argv.includes('--package')||installerStage))throw Error('Packaging requires a full production worker build')
const dest=process.argv.includes('--package')?reserveBuildOutput(process.env.MANBO_OUTPUT,'manbo-portable-'):null
mkdirSync('build',{recursive:true})
const packaging=process.argv.includes('--package')||installerStage
if(!process.argv.includes('--ui'))bun('desktop/compile.ts',...(packaging?['--production']:[]))
bun('desktop/attachments/build-document-worker.mjs')
bun('build','desktop/ui.jsx','--target=browser','--minify','--outfile=build/ui.js')
if(packaging){
  // Bundle only the production entry. A runtime false flag alone can leave
  // CommonJS test modules in the generated bundle; physically omit marked
  // development code and verify that no fault-injection marker remains.
  const source=readFileSync('desktop/main.mjs','utf8')
  const re=/^[ \t]*\/\/ MANBO_DEV_ONLY_BEGIN[^\r\n]*\r?\n[\s\S]*?^[ \t]*\/\/ MANBO_DEV_ONLY_END[^\r\n]*\r?\n/gm
  const blocks=[...source.matchAll(re)]
  if(blocks.length!==6)throw Error('Development-only source boundary mismatch')
  let stripped=source.replace(re,'')
  // Test harness admitted only when building a separate, immutable fixture
  // identity; regular legacy/formal install builds physically exclude it.
  if(fixture){
    const prefix=policy.mode==='brand-fixture'?'manbo-brand-fixture-':'manbo-installer-fixture-'
    if(!validDistributionPolicy(policy)||!path.isAbsolute(policy.fixtureRoot)||!path.basename(policy.fixtureRoot).startsWith(prefix))throw Error('Fixture policy identity invalid')
    const hook='    win.show()'
    if(stripped.split(hook).length!==2)throw Error('Fixture hook boundary invalid')
    stripped="import {runInstalledFixture} from './installer-fixture.mjs'\n"+stripped.replace(hook,"    await runInstalledFixture({app,win,db,store,action,softwareUpdates,save,state,update,distribution})")
  }
  if(stripped.includes('studioNoticeRecords')||stripped.includes('p74-e2e-')||stripped.includes('verify-p74-e2e')||stripped.includes('verify-p743-e2e')||stripped.includes('p743-terminal-timer'))throw Error('P74 development fixture leaked into production')
  if(stripped.includes('MANBO_DEV_ONLY_BEGIN')||stripped.includes('MANBO_DEV_ONLY_END'))throw Error('Development-only source remains')
  const entry='desktop/.manbo-package-main-'+randomUUID()+'.mjs'
  writeFileSync(entry,stripped,{flag:'wx',encoding:'utf8'})
  try{bun('build',entry,'--target=node','--external=electron','--external=electron-updater','--format=cjs','--outfile=build/main.cjs','--define','process.env.MANBO_UI_TEST=undefined',...(installerStage?['--define','MANBO_DISTRIBUTION_POLICY='+JSON.stringify(policy)]:[]),'--minify')}
  finally{unlinkSync(entry)}
  const bundle=readFileSync('build/main.cjs','utf8')
  if(!fixture&&['MANBO_INSTALLER_FIXTURE_REPORT','installer-fixture.mjs'].some(marker=>bundle.includes(marker)))throw Error('Installer fixture leaked into production')
  if(['verify-studio.cjs','p73-studio-reopen','P73 STUDIO OK'].some(marker=>bundle.includes(marker)))throw Error('Image Studio fixture leaked into production')
  if(['verify-p683.cjs','p683-reopen','P683 MEDIA ACCEPTANCE OK','P683 MEDIA REOPEN OK'].some(marker=>bundle.includes(marker)))throw Error('Media acceptance fixture leaked into production')
  if(['verify-artifacts.cjs','p72-artifacts-reopen','P72_ARTIFACTS_OK'].some(marker=>bundle.includes(marker)))throw Error('Artifact acceptance fixture leaked into production')
  if(['verify-p70-notifications.cjs','P70 NOTIFICATIONS ACCEPTANCE OK','P70 NOTIFICATIONS REOPEN ACCEPTANCE OK','p70-notifications-reopen'].some(marker=>bundle.includes(marker)))throw Error('Task-notification acceptance fixture leaked into production')
  if(['verify-p69-delete.cjs','P69 DELETE ACCEPTANCE OK','P69 DELETE REOPEN ACCEPTANCE OK'].some(marker=>bundle.includes(marker)))throw Error('Deletion acceptance fixture leaked into production')
  if(['verify-guidance-pages.cjs','verify-guidance-pages-transport','GUIDANCE PAGES ACCEPTANCE OK'].some(marker=>bundle.includes(marker)))throw Error('Paged-guidance acceptance fixture leaked into production')
  if(['verify-p693-references.cjs','P693 REFERENCES ACCEPTANCE OK','P693 REFERENCES REOPEN ACCEPTANCE OK'].some(marker=>bundle.includes(marker)))throw Error('Quick-reference acceptance fixture leaked into production')
  if(['verify-p70-graph.cjs','P70 GRAPH ACCEPTANCE OK','P70 GRAPH REOPEN ACCEPTANCE OK','p70-graph-reopen'].some(marker=>bundle.includes(marker)))throw Error('Advanced collaboration fixture leaked into production')
  if(['verify-p70-reply.cjs','P70 REPLY ACCEPTANCE OK','P70 REPLY REOPEN ACCEPTANCE OK','p70-reply-reopen'].some(marker=>bundle.includes(marker)))throw Error('Message-reply acceptance fixture leaked into production')
  if(['verify-p70-retract.cjs','P70 RETRACT ACCEPTANCE OK','P70 RETRACT REOPEN ACCEPTANCE OK','p70-retract-reopen','P702 edit cancellation','P702_EDIT_REPLACEMENT'].some(marker=>bundle.includes(marker)))throw Error('Message-retraction acceptance fixture leaked into production')
  if(['verify-p69-context.cjs','P69 CONTEXT ACCEPTANCE OK','P69 CONTEXT REOPEN ACCEPTANCE OK'].some(marker=>bundle.includes(marker)))throw Error('Context acceptance fixture leaked into production')
  if(['verify-p71-schedules.cjs','P71 SCHEDULE ACCEPTANCE OK','P71 SCHEDULE REOPEN ACCEPTANCE OK','P71 SCHEDULE CRASH','P71 SCHEDULE CLOCK AND DISK ACCEPTANCE OK'].some(marker=>bundle.includes(marker)))throw Error('Schedule acceptance fixture leaked into production')
  if(['verify-p682-documents.cjs','verify-large-file-refs.cjs','LARGE FILE REFS ACCEPTANCE OK','P682 DOCUMENT ACCEPTANCE OK','P682 DOCUMENT REOPEN OK'].some(marker=>bundle.includes(marker)))throw Error('Document acceptance fixture leaked into production')
  if(['verify-p681-images.cjs','P681 IMAGE ACCEPTANCE OK','P681 REOPEN ACCEPTANCE OK','p62-browser-fixture.cjs','verify-p62-interaction.cjs','P62_INTERACTION_ELECTRON_OK','P63_BROWSER_ELECTRON_OK','P67 TITLE NATIVE OK','P67 TITLE REOPEN OK','verify-p67-title.cjs','P63_GLOBAL_DENY_REOPEN_OK','verify-p63-browser.cjs','p60-computer-fixture.cjs','P60_INTERACTION_ELECTRON_OK','verify-p60-interaction.cjs','P58 PEER UI OK','P58 PEER REOPEN OK','P58 ROSTER POLICY OK','P58 ROSTER UI OK','P58 ROSTER REOPEN OK','P57 LIBRARY OK','P57 LIBRARY REOPEN OK','P57 TEAM WORKSPACE OK','P56 PARALLEL OK','P56 REOPEN OK','P56 UNDO QUIT OK','P56 UNDO QUIT TIMEOUT','ENGINES RESTORED','RESEARCH UI OK','P55 AUTO OK','P54 LAYOUT OK','P53 TEAM OK','P52 BROKER OK','MANBO P51 OFFLINE UI PASS','P51 SYNTHETIC SCHEMA5 PROJECTS','MANBO V61 OFFLINE UI PASS','MANBO V6 OFFLINE UI PASS','P4 INTENTIONAL MID-COMMIT CRASH','MANBO P4 OFFLINE UI PASS','MANBO P3 OFFLINE RUNTIME UI PASS','MANBO OFFLINE ACCOUNT UI PASS','Fault injection did not terminate'].some(marker=>bundle.includes(marker)))
    throw Error('Development test code still present in packaged main')
}else bun('build','desktop/main.mjs','--target=node','--external=electron','--external=electron-updater','--format=cjs','--outfile=build/main.cjs')
for(const f of ['index.html','preload.cjs','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css','computer-uia.ps1'])copyFileSync('desktop/'+f,'build/'+f)
mkdirSync('build/assets',{recursive:true})
for(const f of ['forge-icon.ico','forge-icon.png','forge-icon-256.png','forge-icon.svg','forge-mark.svg'])copyFileSync('desktop/assets/'+f,'build/assets/'+f)
const packageName=fixture?(policy.mode==='brand-fixture'?'manbo-agent-brand-fixture-':'manbo-agent-fixture-')+policy.appId.split('.').at(-1):'manbo-agent'
writeFileSync('build/package.json',JSON.stringify({name:packageName,productName:fixture?policy.productName:BRAND_NAME,version,main:'main.cjs',
  ...(installerStage?{description:(fixture?policy.productName:BRAND_NAME)+' desktop client',author:'Manbo',dependencies:{'electron-updater':'6.8.12'}}:{})}))
if(process.argv.includes('--package')){
  const src=path.dirname(require('electron'))
  mkdirSync(dest,{recursive:true})
  cpSync(src,dest,{recursive:true,filter:p=>!['electron.exe','default_app.asar'].includes(path.basename(p))})
  const exe=path.join(dest,LEGACY_IDENTITY+'.exe')
  copyFileSync(path.join(src,'electron.exe'),exe)
  // Use the same pinned electron-builder PE resource editor as the NSIS
  // target, on the freshly copied unsigned executable only. Keep the old
  // internal filename while exposing Forge metadata and icon.
  const {editWindowsResources}=require('app-builder-lib/out/util/resEdit.js')
  await editWindowsResources({file:exe,versionStrings:{FileDescription:BRAND_NAME,ProductName:BRAND_NAME,InternalName:LEGACY_IDENTITY,OriginalFilename:LEGACY_IDENTITY+'.exe',CompanyName:'Manbo'},fileVersion:version,productVersion:version,iconPath:path.resolve('desktop/assets/forge-icon.ico')})
  copyClientApp(process.cwd(),path.join(dest,'resources/app'))
  copyUpgrader(process.cwd(),path.join(dest,'resources/app/node_modules'))
  copyNotices(process.cwd(),path.join(dest,'resources/app'))
  console.log(path.resolve(exe))
}
