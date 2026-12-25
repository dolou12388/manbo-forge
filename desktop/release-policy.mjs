import {createPublicKey} from 'node:crypto'
import {isIP} from 'node:net'
const publicHost=h=>typeof h==='string'&&h===h.toLowerCase()&&!isIP(h)&&/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/.test(h)&&!/(?:^|\.)(?:localhost|local|localdomain|internal|private|lan|test|invalid|onion|home|corp|arpa)$/.test(h)
const cleanHosts=h=>Array.isArray(h)&&h.length<=12&&Array.from(h).every(publicHost)&&new Set(h).size===h.length
// The release policy is a compile-time constant injected by the installer
// builder, never read from runtime flags, environment, app-update.yml or IPC.
export const BRAND_NAME='Manbo Forge'
export const LEGACY_IDENTITY='Manbo Agent'
export const TEMPORARY_UPDATE_FEED='https://dl.manbo.cloud/updates/preview/'
export const STABLE_UPDATE_FEED='https://dl.manbo.cloud/updates/stable/'
export const defaultPolicy=Object.freeze({mode:'production',enabled:false,appId:'cloud.manbo.agent',productName:BRAND_NAME,exeName:LEGACY_IDENTITY,artifactPrefix:'Manbo-Agent'})
export const isEd25519Mode=p=>['ed25519','ed25519-fixture'].includes(p?.mode)
export const isUpdateFixture=p=>['fixture','ed25519-fixture'].includes(p?.mode)
export const isInstallerFixture=p=>isUpdateFixture(p)||p?.mode==='brand-fixture'
const fixturePath=(root,name)=>typeof root==='string'&&/^[A-Za-z]:[\\/]/.test(root)&&!/[\"'$\x00-\x1f]/.test(root)&&
  !root.split(/[\\/]/).some(part=>part==='..'||part==='.')&&root.replace(/\\/g,'/').split('/').at(-1)===name
const fixtureId=p=>typeof p?.appId==='string'?/^cloud\.manbo\.agent\.fixture\.([a-f0-9]{1,64})$/.exec(p.appId)?.[1]:undefined
const fixtureIdentity=p=>{
  const id=fixtureId(p)
  return !!id&&p.productName==='Manbo Agent Fixture '+id&&p.exeName===p.productName&&p.artifactPrefix==='Manbo-Agent-Fixture-'+id&&fixturePath(p.fixtureRoot,'manbo-installer-fixture-'+id)
}
const productionIdentity=p=>p.appId==='cloud.manbo.agent'&&p.productName===BRAND_NAME&&p.exeName===LEGACY_IDENTITY&&p.artifactPrefix==='Manbo-Agent'
export function validBrandFixture(p){
  if(p?.mode!=='brand-fixture'||p.enabled!==false||typeof p.appId!=='string')return false
  const match=/^cloud\.manbo\.agent\.brandfixture\.([a-f0-9]{10})$/.exec(p.appId||'')
  if(!match)return false
  const id=match[1]
  return p.exeName==='Manbo Agent Brand Fixture '+id&&[p.exeName,'Manbo Forge Brand Fixture '+id].includes(p.productName)&&
    p.artifactPrefix==='Manbo-Brand-Fixture-'+id&&fixturePath(p.fixtureRoot,'manbo-brand-fixture-'+id)
}
const raw=typeof MANBO_DISTRIBUTION_POLICY==='undefined'?defaultPolicy:MANBO_DISTRIBUTION_POLICY
export const distribution=Object.freeze({...raw,...(Array.isArray(raw?.redirectHosts)?{redirectHosts:Object.freeze([...raw.redirectHosts])}:{})})
const identityKeys=['mode','enabled','appId','productName','exeName','artifactPrefix']
const trustKeys=['publicKey','feed','redirectHosts']
const authenticodeKeys=['signerSha256','publisher']
const exactFields=(p,keys)=>p&&typeof p==='object'&&!Array.isArray(p)&&keys.every(k=>Object.hasOwn(p,k))&&Object.keys(p).every(k=>keys.includes(k))
export function validDistributionPolicy(p){
  if(!p||typeof p!=='object'||Array.isArray(p)||typeof p.enabled!=='boolean')return false
  if(p.enabled)return validReleasePolicy(p)
  if(p.mode==='brand-fixture')return exactFields(p,[...identityKeys,'fixtureRoot'])&&validBrandFixture(p)
  return p.mode==='production'&&exactFields(p,identityKeys)&&productionIdentity(p)
}
export function validReleasePolicy(p=distribution){
  if(!p||!['ed25519','ed25519-fixture','production','fixture'].includes(p.mode)||p.enabled!==true)return false
  const temporary=isEd25519Mode(p),fixture=isUpdateFixture(p)
  if(!exactFields(p,[...identityKeys,...trustKeys,...(temporary?[]:authenticodeKeys),...(fixture?['fixtureRoot']:[])])||
    typeof p.publicKey!=='string'||p.publicKey.length>1024||!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(p.publicKey)||
    !/^[A-Za-z0-9-]{3,80}$/.test(p.artifactPrefix||'')||typeof p.feed!=='string'||!cleanHosts(p.redirectHosts))return false
  if(!temporary&&(!/^[A-F0-9]{64}$/.test(p.signerSha256||'')||typeof p.publisher!=='string'||!p.publisher.trim()||p.publisher.length>512||/[\x00-\x1f\x7f]/.test(p.publisher)))return false
  try{
    if(createPublicKey(p.publicKey).asymmetricKeyType!=='ed25519')return false
    const u=new URL(p.feed)
    if(u.username||u.password||u.hash||u.search||!u.pathname.endsWith('/')||u.href!==p.feed)return false
    if(fixture)return fixtureIdentity(p)&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port&&p.redirectHosts.length===0&&
      (temporary||p.publisher==='Manbo Isolated Update Fixture '+fixtureId(p))
    return productionIdentity(p)&&u.protocol==='https:'&&(!u.port||u.port==='443')&&publicHost(u.hostname)&&(!temporary||p.feed===TEMPORARY_UPDATE_FEED)
  }catch{return false}
}
export const requiresAuthenticode=p=>['production','fixture'].includes(p?.mode)&&validReleasePolicy(p)
