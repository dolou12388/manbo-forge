import {createHash,createPublicKey,sign,verify} from 'node:crypto'
import {readFileSync,createReadStream} from 'node:fs'
import {load,JSON_SCHEMA} from 'js-yaml'
import {validReleasePolicy} from './release-policy.mjs'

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
const hashOK=s=>typeof s==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(s)&&Buffer.from(s,'base64').length===64
const sizeOK=(size,max)=>Number.isSafeInteger(size)&&size>0&&size<=max
const exactFields=(o,required,optional=[])=>o&&typeof o==='object'&&!Array.isArray(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k))
export function parseVerifiedLatest(raw,policy){
  if(!validReleasePolicy(policy)||!Buffer.isBuffer(raw)||raw.length>MAX_MANIFEST||!raw.length)throw Error('更新发布配置或清单无效')
  const i=raw.lastIndexOf(Buffer.from(marker))
  if(i<0)throw Error('更新清单缺少发布签名')
  const unsigned=raw.subarray(0,i+1)
  const s=raw.subarray(i+Buffer.byteLength(marker)).toString('ascii').trim()
  if(!/^[A-Za-z0-9+/]{86}==$/.test(s)||unsigned.includes(Buffer.from(marker)))throw Error('更新清单签名格式错误')
  const pub=createPublicKey(policy.publicKey)
  if(pub.asymmetricKeyType!=='ed25519'||!verify(null,unsigned,pub,Buffer.from(s,'base64')))throw Error('更新发布签名校验失败')
  const m=load(unsigned.toString('utf8'),{schema:JSON_SCHEMA})
  if(!exactFields(m,['version','files','path','sha512','releaseDate','manboBlockMaps'],['releaseName','releaseNotes'])||!strictVersion.test(m.version)||
    typeof m.releaseDate!=='string'||m.releaseDate.length>50||!Number.isFinite(Date.parse(m.releaseDate))||
    !Array.isArray(m.files)||m.files.length!==1)throw Error('签名更新清单结构无效')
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
  if(!blockMaps[name+'.blockmap'])throw Error('签名清单缺少当前差分文件')
  return Object.freeze({version:m.version,file:Object.freeze({name,sha512:f.sha512,size:f.size,...(f.blockMapSize===undefined?{}:{blockMapSize:f.blockMapSize})}),blockMaps:Object.freeze(blockMaps)})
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
  return info?.version===manifest.version&&Array.isArray(info.files)&&info.files.length===1&&f.url===manifest.file.name&&f.sha512===manifest.file.sha512&&
    f.size===manifest.file.size&&f.blockMapSize===manifest.file.blockMapSize
}
export async function installerMatches(manifest,file,size){
  return typeof file==='string'&&size===manifest.file.size&&await fileHash(file)===manifest.file.sha512
}
