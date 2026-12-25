import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {compareVersions} from './release-manifest.mjs'
import {validReleasePolicy} from './release-policy.mjs'
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase()
const fields=['version','digest','appId','keySha256','targetMode']
const versionRe=/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/
function valid(record){
  return record&&typeof record==='object'&&!Array.isArray(record)&&
    fields.every(k=>Object.hasOwn(record,k))&&Object.keys(record).length===fields.length&&
    typeof record.version==='string'&&versionRe.test(record.version)&&
    typeof record.digest==='string'&&/^[A-F0-9]{64}$/.test(record.digest)&&typeof record.appId==='string'&&
    typeof record.keySha256==='string'&&/^[A-F0-9]{64}$/.test(record.keySha256)&&['ed25519','ed25519-fixture','production','fixture'].includes(record.targetMode)
}
const digest=raw=>createHash('sha256').update(raw).digest('hex').toUpperCase()
const temporary=mode=>['ed25519','ed25519-fixture'].includes(mode)
export function checkReleaseFloor(prior,next){
  if(!valid(next)||prior&&!valid(prior))throw Error('更新版本记录无效')
  if(!prior)return true
  if(prior.appId!==next.appId||prior.keySha256!==next.keySha256)throw Error('更新信任记录不匹配')
  if(!temporary(prior.targetMode)&&temporary(next.targetMode))throw Error('禁止回退临时更新模式')
  const order=compareVersions(next.version,prior.version)
  if(order<0||order===0&&(next.digest!==prior.digest||next.targetMode!==prior.targetMode))throw Error('拒绝重放旧版本或替换同版本发布')
  return order>0
}
// This file is a monotonic local denial checkpoint, not a source of authority.
// Losing it cannot enable an unsigned update or replace a compiled key. Its
// integrity is best-effort against local corruption; a compromised same-user
// Windows process or manual installer launch is outside this updater boundary.
export async function rememberVerifiedRelease(root,raw,manifest,currentVersion){
  const target=manifest?.targetPolicy,trust=manifest?.trust
  if(!Buffer.isBuffer(raw)||!validReleasePolicy(target)||!trust||trust.appId!==target.appId||
    trust.mode!==target.mode||!/^([A-F0-9]{64})$/.test(trust.keySha256||''))throw Error('签名发布记录无效')
  const next={version:manifest.version,digest:digest(raw),appId:target.appId,keySha256:trust.keySha256,targetMode:target.mode}
  const dir=path.resolve(root)
  if(!same(await fs.realpath(dir),dir))throw Error('更新记录路径异常')
  const file=path.join(dir,'release-update-floor.json')
  let prior=null
  try{
    const s=await fs.lstat(file)
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>4096||!same(await fs.realpath(file),file))throw Error('更新记录文件异常')
    prior=JSON.parse(await fs.readFile(file,'utf8'))
    if(!valid(prior))throw Error('更新记录文件异常')
  }catch(e){if(e.code!=='ENOENT')throw e}
  const advance=checkReleaseFloor(prior,next)
  if(compareVersions(next.version,currentVersion)<=0||!advance)return
  const tmp=path.join(dir,'release-floor-'+randomUUID()+'.tmp')
  try{
    await fs.writeFile(tmp,JSON.stringify(next)+'\n',{flag:'wx',mode:0o600})
    // Ensure the staged complete record is persisted before replacing old
    // checkpoint; never reset the checkpoint on parse/write failures.
    const fd=await fs.open(tmp,'r+')
    try{await fd.sync()}finally{await fd.close()}
    await fs.rename(tmp,file)
  }finally{try{await fs.unlink(tmp)}catch(e){if(e.code!=='ENOENT')throw e}}
}
