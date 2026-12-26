// Electron codec + encrypted synthetic payload probe; does not start Forge or open any account.
const {app,nativeImage,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url')
assert.match(process.env.TEMP,/^D:[\\/]/i)
const dir=fs.mkdtempSync(path.join(process.env.TEMP,'p74-realistic-'))
app.setPath('userData',dir)
app.whenReady().then(async()=>{
 try{
 const {parserProbe,realPng,malformedProbes}= await import(pathToFileURL(path.join(__dirname,'verify-p74-realistic-png.mjs')))
 const data=await parserProbe(nativeImage)
 for(const row of data){
  const png=realPng(row.channels,{interlaced:row.interlaced}).clean
  const state=JSON.stringify({fixture:1,data:png.toString('base64'),count:1})
  let t=Date.now()
  assert.equal(await safeStorage.isAsyncEncryptionAvailable(),true)
  const record=await safeStorage.encryptStringAsync(state)
  fs.writeFileSync(path.join(dir,'sessions-fixture.dat'),record,{flush:true})
  const decrypted=(await safeStorage.decryptStringAsync(fs.readFileSync(path.join(dir,'sessions-fixture.dat')))).result
  assert.equal(decrypted,state)
  row.safeStorageRoundtripMs=Date.now()-t;row.persistedBytes=record.length
 }
 fs.writeFileSync(path.join(dir,'evidence.json'),JSON.stringify({data,malformed:await malformedProbes(),electron:process.versions.electron},null,2))
 console.log('P74 REALISTIC PNG ELECTRON PASS '+dir+' '+JSON.stringify(data));app.exit(0)
 }catch(e){console.error(e.stack);app.exit(1)}
})
