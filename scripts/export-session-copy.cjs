// Offline maintenance only. The source must be a *copy* of a closed profile;
// Electron itself may maintain that copy's Chromium Local State on open.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{pathToFileURL}=require('node:url')
const {app,safeStorage}=require('electron')
async function exportCopy(profile,destination){
 const copy=fs.realpathSync.native(profile),dest=path.resolve(destination),outDir=fs.realpathSync.native(path.dirname(dest))
 if(!/^forge-offline-copy-[a-zA-Z0-9-]+$/.test(path.basename(copy))||fs.lstatSync(profile).isSymbolicLink()||
    !path.isAbsolute(destination)||path.resolve(outDir,path.basename(dest))!==dest||path.relative(copy,dest)===''||
    !path.relative(copy,dest).startsWith('..'+path.sep)&&!path.isAbsolute(path.relative(copy,dest))||
    fs.lstatSync(dest,{throwIfNoEntry:false}))throw Error('Use a separately named offline profile copy and a new path outside it')
 app.setPath('userData',copy)
 await app.whenReady()
 if(!await safeStorage.isAsyncEncryptionAvailable())throw Error('System encryption unavailable')
 const {sessionArchive}=await import(pathToFileURL(path.join(__dirname,'..','desktop','session-archive.mjs')).href)
 const db=await sessionArchive({record:path.join(copy,'sessions.dat'),safeStorage,readOnly:true}).read()
 if(!db)throw Error('No committed archive')
 const raw=JSON.stringify(db),sealed=await safeStorage.encryptStringAsync(raw)
 const tmp=path.join(outDir,'.forge-export-'+randomUUID()+'.tmp')
 let owned=false
 try{
  const handle=await fs.promises.open(tmp,'wx',0o600);owned=true
  try{await handle.writeFile(sealed);await handle.sync()}finally{await handle.close()}
  if((await safeStorage.decryptStringAsync(await fs.promises.readFile(tmp))).result!==raw)throw Error('Export verification failed')
  // NTFS hard-link publication: atomic and fails if the target already exists.
  // Never replace the live installation, source copy, or a previous export.
  await fs.promises.link(tmp,dest)
 }finally{if(owned)await fs.promises.unlink(tmp)}
}
const args=process.argv.slice(2)
if(args.length!==4||args[0]!=='--profile-copy'||args[2]!=='--out')throw Error('Expected --profile-copy <closed-profile-copy> --out <new-encrypted-file>')
exportCopy(args[1],args[3]).then(()=>{console.log('Verified legacy-format encrypted copy created; source not replaced');app.quit()}).catch(e=>{console.error(e.message);app.exit(1)})
