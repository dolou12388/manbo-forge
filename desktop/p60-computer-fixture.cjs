// dev-only synthetic native transport; no real desktop window is enumerated or used.
const assert=require('node:assert/strict')
const calls=[]
const target={kind:'notepad',hwnd:'42',pid:10001,birth:'1234',cls:'Notepad'}
exports.calls=calls
exports.invoke=async(req,signal)=>{
 signal?.throwIfAborted()
 calls.push(req.action)
 if(req.action==='list')return [target]
 assert.deepEqual(req.target,target)
 if(req.action==='observe')return {snapshot:'p60-native-snapshot',controls:[{key:'synthetic-key',label:'P60_SYNTHETIC_EDIT_FIELD',role:'edit',actions:['type']}]}
 if(req.action==='type'){
   assert.equal(req.key,'synthetic-key');assert.equal(req.snapshot,'p60-native-snapshot');assert.equal(req.text,'P60_SYNTHETIC_INPUT')
   return {performed:true}
 }
 throw Error('unexpected synthetic native call')
}
