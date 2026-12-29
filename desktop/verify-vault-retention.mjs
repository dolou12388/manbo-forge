// node --expose-gc desktop/verify-vault-retention.mjs. Synthetic data only.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {DocumentVault} from './document-vault.mjs'
import {ImageVault} from './attachments/vault.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const baseline=process.argv.includes('--baseline')
const root=await fs.mkdtemp(path.join(os.tmpdir(),'forge-vault-retention-'))
const tokens=new Map(),safeStorage={
  async isAsyncEncryptionAvailable(){return true},
  async encryptStringAsync(text){const key=randomBytes(32);tokens.set(key.toString('hex'),text);return key},
  async decryptStringAsync(bytes){return {result:tokens.get(bytes.toString('hex'))}}
}
const scope='synthetic-owner'
const doc=new DocumentVault({directory:path.join(root,'doc'),safeStorage,
  parse:async()=>({kind:'text',sections:[{label:'Text',text:'example'.repeat(2000)}],warnings:[],truncated:false})})
const img=new ImageVault({directory:path.join(root,'img'),safeStorage,normalize:async(d,mime)=>{
  const one={mime,width:d.width,height:d.height,data:d.clean.toString('base64')}
  return {full:one,thumb:one}
}})
async function probe(){
  const file=await doc.import(scope,{name:'example.md',bytes:new Uint8Array(64000)})
  const image=await img.import(scope,{mime:'image/png',bytes:syntheticPair()[0]})
  const value=await doc.preview(scope,file),picture=await img.preview(scope,image,{full:true})
  assert.ok(value.sections[0].text.length>0&&picture.bytes.length>0)
  return [new WeakRef(value),new WeakRef(picture.bytes)]
}
const refs=await probe()
for(let n=0;n<5;n++){await new Promise(r=>setImmediate(r));global.gc()}
const retained=refs.map(ref=>ref.deref()!==undefined)
console.log(JSON.stringify({baseline,root,documentRetained:retained[0],imageBytesRetained:retained[1]}))
assert.deepEqual(retained,[baseline,baseline])
// Keep both vaults live through the entire collection check.
assert.ok(doc.preview&&img.preview)
