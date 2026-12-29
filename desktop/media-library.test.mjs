import {test,expect} from 'bun:test'
import {randomUUID,createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {stageStudioResult} from './artifact-registry.mjs'
import {keyProfile} from './runtime-state.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
import {configureMedia,checkSpace,mediaUsage,clearUnused,mediaBytes} from './media-store.mjs'
import {libraryView,migrateMedia,lookup,exportImages} from './media-library.mjs'

function fixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'forge-media-'))
  const key='synthetic-account',db={profile:keyProfile(key),key,profiles:{},projects:[],sessions:[]}
  const config=configureMedia(db,dir),[bytes]=syntheticPair()
  for(let i=0;i<2;i++){
    const turnId=randomUUID(),item={name:'manbo_image',callId:1,decision:'allowed',phase:'executing'}
    const answer={role:'assistant',turnId,tools:[item]}
    const s={id:randomUUID(),root:'',projectId:null,messages:[{role:'user',text:key,turnId},answer]}
    db.sessions.push(s);db.active=s.id
    stageStudioResult(db,s,item,answer,{bytes,sha256:createHash('sha256').update(bytes).digest('hex')})
    item.phase='completed'
  }
  return {db,dir,bytes,config}
}
const yes=()=>true
test('resume interrupted migration with durable per-version commits, dedup and rollback',async()=>{
  const {db,bytes,config}=fixture()
  let saves=0
  await expect(migrateMedia(db,false,()=>++saves===1,yes)).rejects.toThrow()
  expect(mediaUsage(db).inline).toBe(1)
  const reopened=JSON.parse(JSON.stringify(db))
  expect(await migrateMedia(reopened,false,yes,yes)).toBe(1)
  expect(mediaUsage(reopened).bytes).toBe(bytes.length+28)
  const {rows}=libraryView(reopened,[db.key])
  expect(rows).toHaveLength(2)
  expect(JSON.stringify(rows)).not.toContain(db.key)
  for(const r of rows)expect(lookup(reopened,r,[]).read()).toEqual(bytes)
  const stored=fs.readFileSync(path.join(config.roots[0],fs.readdirSync(config.roots[0])[0]))
  expect(stored.includes(bytes)).toBe(false)
  expect(await migrateMedia(reopened,true,yes,yes)).toBe(2)
  expect(mediaUsage(reopened).inline).toBe(2)
})
test('only verified orphan content is reclaimable, including after a reference returns',async()=>{
  const {db}=fixture()
  await migrateMedia(db,false,yes,yes)
  const [s]=db.sessions
  s.archived=true
  db.sessions=[s]
  expect(libraryView(db,[]).rows).toHaveLength(0)
  expect(mediaUsage(db).unused).toHaveLength(0)
  db.sessions=[]
  const candidates=mediaUsage(db).unused
  db.sessions=[s]
  expect(clearUnused(db,candidates)).toBe(0)
  db.sessions=[]
  expect(clearUnused(db,candidates)).toBe(1)
})
test('account mismatch, location changes, corruption and export collisions',async()=>{
  const {db,bytes,config,dir}=fixture()
  await migrateMedia(db,false,yes,yes)
  const {rows}=libraryView(db,[])
  expect(exportImages(db,rows,dir,[]).message).toContain('2 / 2')
  expect(exportImages(db,rows,dir,[]).message).toContain('0 / 2')
  const other=path.join(dir,'other');fs.mkdirSync(other)
  configureMedia(db,other,true)
  expect(lookup(db,rows[0],[]).read()).toEqual(bytes)
  const r=db.sessions[0].studioImages[0]
  expect(()=>mediaBytes({...db,profile:keyProfile('foreign')},r)).toThrow()
  const name=path.join(config.roots[0],r.sha256+'.mfg')
  const damaged=fs.readFileSync(name);damaged[15]^=1;fs.writeFileSync(name,damaged)
  expect(()=>lookup(db,rows[0],[]).read()).toThrow()
  fs.renameSync(config.roots[1],config.roots[1]+'-offline')
  expect(()=>checkSpace(db,db.sessions[0])).toThrow()
})
