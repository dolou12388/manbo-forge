import {createPublicKey} from 'node:crypto'
import {isIP} from 'node:net'
const publicHost=h=>typeof h==='string'&&!isIP(h)&&/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/i.test(h)&&!/(?:^|\.)(?:localhost|local|localdomain|internal|private|lan|test|invalid|onion|home|corp|arpa)$/i.test(h)
// The release policy is a compile-time constant injected by the installer
// builder, never read from runtime flags, environment, app-update.yml or IPC.
export const BRAND_NAME='Manbo Forge'
export const LEGACY_IDENTITY='Manbo Agent'
export const defaultPolicy=Object.freeze({mode:'production',enabled:false,appId:'cloud.manbo.agent',productName:BRAND_NAME,exeName:LEGACY_IDENTITY,artifactPrefix:'Manbo-Agent'})
export const isInstallerFixture=policy=>['fixture','brand-fixture'].includes(policy?.mode)
export function validBrandFixture(p){
  if(p?.mode!=='brand-fixture'||p.enabled!==false)return false
  const match=/^cloud\.manbo\.agent\.brandfixture\.([a-f0-9]{10})$/.exec(p.appId||'')
  if(!match)return false
  const id=match[1]
  return p.exeName==='Manbo Agent Brand Fixture '+id&&[p.exeName,'Manbo Forge Brand Fixture '+id].includes(p.productName)&&
    p.artifactPrefix==='Manbo-Brand-Fixture-'+id&&typeof p.fixtureRoot==='string'&&/^[A-Za-z]:[\\/]/.test(p.fixtureRoot)&&!/[\"'$\r\n]/.test(p.fixtureRoot)&&!p.fixtureRoot.split(/[\\/]/).includes('..')&&
    p.fixtureRoot.replace(/\\/g,'/').split('/').at(-1)==='manbo-brand-fixture-'+id
}
const raw=typeof MANBO_DISTRIBUTION_POLICY==='undefined'?defaultPolicy:MANBO_DISTRIBUTION_POLICY
export const distribution=Object.freeze({...raw})
const identityKeys=['mode','enabled','appId','productName','exeName','artifactPrefix']
const updateKeys=['publicKey','signerSha256','publisher','feed','redirectHosts']
export function validDistributionPolicy(p){
  if(!p||typeof p!=='object'||Array.isArray(p)||typeof p.enabled!=='boolean')return false
  const allowed=[...identityKeys,...(p.enabled?updateKeys:[]),...(isInstallerFixture(p)?['fixtureRoot']:[])]
  if(!identityKeys.every(k=>Object.hasOwn(p,k))||Object.keys(p).some(k=>!allowed.includes(k)))return false
  if(!p.enabled)return validBrandFixture(p)||p.mode==='production'&&p.appId==='cloud.manbo.agent'&&p.productName===BRAND_NAME&&p.exeName===LEGACY_IDENTITY&&p.artifactPrefix==='Manbo-Agent'
  return validReleasePolicy(p)
}
export function validReleasePolicy(p=distribution){
  if(!p||Object.keys(p).some(k=>![...identityKeys,...updateKeys,...(isInstallerFixture(p)?['fixtureRoot']:[])].includes(k))||p.enabled!==true||typeof p.publicKey!=='string'||!p.publicKey.includes('PUBLIC KEY')||
    !/^[A-Za-z0-9-]{3,80}$/.test(p.artifactPrefix||'')||!/^[A-F0-9]{64}$/.test(p.signerSha256||'')||typeof p.publisher!=='string'||!p.publisher.trim()||typeof p.feed!=='string')return false
  try{
    if(!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(p.publicKey)||createPublicKey(p.publicKey).asymmetricKeyType!=='ed25519')return false
    const u=new URL(p.feed)
    if(u.username||u.password||u.hash||u.search||!u.pathname.endsWith('/'))return false
    if(p.mode==='fixture')return u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port&&
      /^cloud\.manbo\.agent\.fixture\.[a-f0-9]+$/.test(p.appId||'')&&/^Manbo Agent Fixture [a-f0-9]+$/.test(p.productName||'')&&p.exeName===p.productName&&
      /^[A-Za-z]:[\\/]/.test(p.fixtureRoot||'')&&p.publisher.startsWith('Manbo Isolated Update Fixture ')
    return p.mode==='production'&&p.appId==='cloud.manbo.agent'&&p.productName===BRAND_NAME&&p.exeName===LEGACY_IDENTITY&&
      u.protocol==='https:'&&(!u.port||u.port==='443')&&publicHost(u.hostname)&&Array.isArray(p.redirectHosts)&&p.redirectHosts.length<=12&&p.redirectHosts.every(publicHost)
  }catch{return false}
}
