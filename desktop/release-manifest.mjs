import {createHash,createPublicKey,sign,verify} from 'node:crypto'
import {readFileSync,createReadStream} from 'node:fs'
import {load,JSON_SCHEMA} from 'js-yaml'
import {validReleasePolicy,isEd25519Mode,isUpdateFixture,requiresAuthenticode,STABLE_UPDATE_FEED} from './release-policy.mjs'

import {signedNoteLines} from './changelog-format.mjs'

const marker='\n# MANBO-RELEASE-ED25519 '
const MAX_MANIFEST=65536
const MAX_INSTALLER=1200*1024*1024
const MAX_BLOCKMAP=16*1024*1024
const strictVersion=/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/
export function compareVersions(a,b){
  if(!strictVersion.test(a)||!strictVersion.test(b))throw Error('版本格式不正确')
  const x=a.split('.').map(Number),y=b.split('.').map(Number)
  for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i])
  return 0
}
export const artifactFor=(prefix,v)=>prefix+'-Setup-'+v+'-x64.exe'
const hashOK=s=>typeof s==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(s)&&Buffer.from(s,'base64').length===64&&Buffer.from(s,'base64').toString('base64')===s
const sizeOK=(size,max)=>Number.isSafeInteger(size)&&size>0&&size<=max
const exactFields=(o,required,optional=[])=>o&&typeof o==='object'&&!Array.isArray(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k))
// Bind the update's target trust policy to the signed release metadata. The
// canonical key digest is of SPKI DER (not PEM text or the signature bytes).
export function releaseTrustFor(policy){
  if(!validReleasePolicy(policy))throw Error('Invalid release trust policy')
  const key=createPublicKey(policy.publicKey)
  const keySha256=createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex').toUpperCase()
  return Object.freeze({appId:policy.appId,mode:policy.mode,keySha256,feed:policy.feed,redirectHosts:Object.freeze([...policy.redirectHosts]),
    ...(requiresAuthenticode(policy)?{publisher:policy.publisher,signerSha256:policy.signerSha256}:{})})
}
const baseTrustFields=['appId','mode','keySha256','feed','redirectHosts']
const sameTrust=(actual,expected)=>{
  if(!expected||typeof expected!=='object'||!exactFields(actual,Object.keys(expected)))return false
  return Object.keys(expected).every(k=>k==='redirectHosts'?
    Array.isArray(actual[k])&&actual[k].length===expected[k].length&&expected[k].every((host,i)=>actual[k][i]===host):
    actual[k]===expected[k])
}
const noteOK=n=>typeof n==='string'&&n.length<=32768
const releaseNotesOK=n=>noteOK(n)||Array.isArray(n)&&n.length<=64&&n.every(note=>
  exactFields(note,['version','note'])&&typeof note.version==='string'&&strictVersion.test(note.version)&&noteOK(note.note))
function targetTrust(actual,current){
  if(!actual||typeof actual!=='object'||Array.isArray(actual))throw Error('Signed release trust is required')
  let target=current
  if(actual.mode!==current.mode){
    // Only an explicitly signed upgrade to dual trust is allowed. In
    // particular, a dual-trust install never accepts any temporary-mode
    // manifest, irrespective of the target version or shared Ed25519 key.
    const upgrade=isUpdateFixture(current)?'fixture':'production'
    if(!isEd25519Mode(current)||actual.mode!==upgrade||!exactFields(actual,[...baseTrustFields,'publisher','signerSha256']))throw Error('Release trust mode change not allowed')
    // A production migration leaves the preview channel permanently; the
    // verified target is compiled against the independent stable feed. The
    // current updater still fetches these migration bytes through preview.
    target={...current,mode:upgrade,feed:isUpdateFixture(current)?current.feed:STABLE_UPDATE_FEED,publisher:actual.publisher,signerSha256:actual.signerSha256}
  }
  // Reject incomplete or unknown trust fields, key/identity/feed changes
  // (except the fixed one-way preview to stable migration), and
  // any attempt to expand the existing redirect allowlist. No legacy absent
  // trust descriptor is accepted: a manifest without it cannot bind a target
  // certificate or prove that an Ed25519-only installer is not being served.
  const trust=releaseTrustFor(target)
  if(!sameTrust(actual,trust))throw Error('Signed release trust differs from approved policy')
  return {trust,targetPolicy:Object.freeze({...target,redirectHosts:Object.freeze([...target.redirectHosts])})}
}
export function parseVerifiedLatest(raw,policy){
  if(!validReleasePolicy(policy)||!Buffer.isBuffer(raw)||raw.length>MAX_MANIFEST||!raw.length)throw Error('更新发布配置或清单无效')
  const i=raw.lastIndexOf(Buffer.from(marker))
  if(i<0)throw Error('更新清单缺少发布签名')
  const unsigned=raw.subarray(0,i+1)
  // The line after the signed bytes has exactly one canonical signature and
  // LF, not arbitrary trim-able data. Otherwise a replay proxy could change
  // unsigned trailing whitespace to poison the same-version high-water mark.
  const tail=raw.subarray(i+Buffer.byteLength(marker)),s=tail.subarray(0,-1).toString('ascii')
  if(tail.at(-1)!==10||!tail.equals(Buffer.from(s+'\n','ascii'))||!hashOK(s)||unsigned.includes(Buffer.from(marker)))throw Error('更新清单签名格式错误')
  const pub=createPublicKey(policy.publicKey)
  if(pub.asymmetricKeyType!=='ed25519'||!verify(null,unsigned,pub,Buffer.from(s,'base64')))throw Error('更新发布签名校验失败')
  const m=load(new TextDecoder('utf-8',{fatal:true}).decode(unsigned),{schema:JSON_SCHEMA})
  if(!exactFields(m,['version','files','path','sha512','releaseDate','manboBlockMaps','manboTrust'],['releaseName','releaseNotes'])||typeof m.version!=='string'||!strictVersion.test(m.version)||
    (Object.hasOwn(m,'releaseName')&&(typeof m.releaseName!=='string'||m.releaseName.length>512))||
    (Object.hasOwn(m,'releaseNotes')&&!releaseNotesOK(m.releaseNotes))||
    typeof m.releaseDate!=='string'||m.releaseDate.length>50||!Number.isFinite(Date.parse(m.releaseDate))||
    !Array.isArray(m.files)||m.files.length!==1)throw Error('签名更新清单结构无效')
  const {trust,targetPolicy}=targetTrust(m.manboTrust,policy)
  const f=m.files[0],name=artifactFor(policy.artifactPrefix,m.version)
  if(!exactFields(f,['url','sha512','size'],['blockMapSize'])||f.url!==name||m.path!==name||m.sha512!==f.sha512||!hashOK(f.sha512)||!sizeOK(f.size,MAX_INSTALLER)||
    f.blockMapSize!==undefined&&!sizeOK(f.blockMapSize,MAX_BLOCKMAP))throw Error('签名安装包字段无效')
  const maps=m.manboBlockMaps
  if(!Array.isArray(maps)||maps.length>12)throw Error('更新差分清单无效')
  const blockMaps={}
  for(const item of maps){
    if(!exactFields(item,['name','sha512','size'])||typeof item.name!=='string'||!item.name.startsWith(policy.artifactPrefix+'-Setup-')||
      !item.name.endsWith('-x64.exe.blockmap')||!strictVersion.test(item.name.slice(policy.artifactPrefix.length+7,-17))||
      Object.hasOwn(blockMaps,item.name)||!hashOK(item.sha512)||!sizeOK(item.size,MAX_BLOCKMAP))throw Error('更新差分文件字段无效')
    blockMaps[item.name]=Object.freeze({name:item.name,sha512:item.sha512,size:item.size})
  }
  if(f.blockMapSize!==undefined&&f.blockMapSize!==blockMaps[name+'.blockmap']?.size)throw Error('Blockmap size metadata mismatch')
  if(!blockMaps[name+'.blockmap'])throw Error('签名清单缺少当前差分文件')
  return Object.freeze({version:m.version,releaseNotes:Object.freeze(signedNoteLines(m.version,m.releaseNotes)),file:Object.freeze({name,sha512:f.sha512,size:f.size,...(f.blockMapSize===undefined?{}:{blockMapSize:f.blockMapSize})}),blockMaps:Object.freeze(blockMaps),trust,targetPolicy})
}
export function signLatest(raw,privateKey){
  const unsigned=raw.at(-1)===10?raw:Buffer.concat([raw,Buffer.from('\n')])
  if(unsigned.includes(Buffer.from(marker)))throw Error('不能再次签名已签名清单')
  return Buffer.concat([unsigned,Buffer.from('# MANBO-RELEASE-ED25519 '+sign(null,unsigned,privateKey).toString('base64')+'\n')])
}
export const bufferHash=raw=>createHash('sha512').update(raw).digest('base64')
export async function fileHash(file){const h=createHash('sha512');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('base64')}
export function matchesUpdaterInfo(manifest,info){
  const f=info?.files?.[0]
  return !!f&&info?.version===manifest.version&&Array.isArray(info.files)&&info.files.length===1&&info.path===manifest.file.name&&info.sha512===manifest.file.sha512&&
    f.url===manifest.file.name&&f.sha512===manifest.file.sha512&&f.size===manifest.file.size&&f.blockMapSize===manifest.file.blockMapSize&&sameTrust(info.manboTrust,manifest.trust)
}
export async function installerMatches(manifest,file,size){
  return typeof file==='string'&&size===manifest.file.size&&await fileHash(file)===manifest.file.sha512
}
