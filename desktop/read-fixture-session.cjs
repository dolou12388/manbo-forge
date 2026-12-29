// Synthetic integration fixtures only. Read the same accepted head as the
// application without any write, cleanup or obsolete-format fallback.
const path=require('node:path')
module.exports=async(store,safeStorage)=>{
 if(!/^manbo-(?:p3-)?test-/.test(path.basename(store)))throw Error('Expected isolated Manbo test directory')
 const {sessionArchive}=await import('./session-archive.mjs')
 return sessionArchive({record:path.join(store,'sessions.dat'),safeStorage,readOnly:true}).read()
}
