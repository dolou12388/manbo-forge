// Create a higher-version, temporary-trust manifest using ONLY the randomly
// generated fixture key. No installer is created or served for this replay.
// This isolates descriptor trust rejection from an older-version check.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {dump} from 'js-yaml'
import {artifactFor,parseVerifiedLatest,signLatest} from './release-manifest.mjs'
import {validReleasePolicy} from './release-policy.mjs'

const root=path.resolve(process.argv[2]||'')
assert.match(path.basename(root),/^manbo-installer-fixture-[a-f0-9]{10}$/)
assert.equal(path.resolve(fs.realpathSync(root)).toLowerCase(),root.toLowerCase())
const temporary=JSON.parse(fs.readFileSync(path.join(root,'policy.json'),'utf8'))
const formal=JSON.parse(fs.readFileSync(path.join(root,'next-policy.json'),'utf8'))
assert.ok(validReleasePolicy(temporary)&&validReleasePolicy(formal))
assert.equal(temporary.mode,'ed25519-fixture')
assert.equal(formal.mode,'fixture')
for(const key of ['appId','fixtureRoot','feed','publicKey','artifactPrefix'])assert.equal(temporary[key],formal[key])
assert.equal(path.resolve(temporary.fixtureRoot).toLowerCase(),root.toLowerCase())
const original=parseVerifiedLatest(fs.readFileSync(path.join(root,'manbo-installer-base','release','latest.yml')),temporary)
const installed=parseVerifiedLatest(fs.readFileSync(path.join(root,'manbo-installer-next','release','latest.yml')),formal)
assert.equal(original.version,'0.18.1')
assert.equal(installed.version,'0.18.2')
const version='0.18.3',name=artifactFor(temporary.artifactPrefix,version)
const oldMap=original.blockMaps[original.file.name+'.blockmap']
assert.ok(oldMap)
const info={
  version,files:[{url:name,sha512:original.file.sha512,size:original.file.size,
    ...(original.file.blockMapSize===undefined?{}:{blockMapSize:original.file.blockMapSize})}],
  path:name,sha512:original.file.sha512,releaseDate:new Date().toISOString(),
  manboBlockMaps:[{name:name+'.blockmap',sha512:oldMap.sha512,size:oldMap.size}],
  manboTrust:original.trust
}
const signed=signLatest(Buffer.from(dump(info,{lineWidth:-1,noRefs:true})),
  fs.readFileSync(path.join(root,'private-test-material','ed25519.pem')))
assert.equal(parseVerifiedLatest(signed,temporary).version,version)
assert.throws(()=>parseVerifiedLatest(signed,formal),'formal trust must reject higher temporary descriptor')
const out=path.join(root,'manbo-installer-downgrade','release')
assert.ok(!fs.existsSync(out))
fs.mkdirSync(out,{recursive:true})
fs.writeFileSync(path.join(out,'latest.yml'),signed,{flag:'wx'})
console.log('Prepared synthetic signed 0.18.3 temporary replay descriptor; no installer body')
