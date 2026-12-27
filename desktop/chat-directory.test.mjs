import {test,expect} from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {dayFolder,defaultBase,planChat,discardPlan,materializeChat} from './chat-directory.mjs'
import {normalizeProjects,projectFor,attachProject} from './project-state.mjs'
import {makeNative,snapshotFor} from './runtime-state.mjs'
import {permissionScope} from './permission-policy.mjs'

function fixture(){
  const docs=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'forge-chat-test-')))
  const s={id:randomUUID(),messages:[],root:'',projectId:null}
  const db={profile:'user-123',key:'fixture',active:s.id,sessions:[s],projects:[]}
  return {docs,s,db}
}

test('independent chats plan unique local-date paths lazily and keep them across normalization',()=>{
  const {docs,s,db}=fixture(),now=new Date(2026,0,2,0,1)
  expect(dayFolder(now)).toBe('2026-01-02')
  expect(planChat(db,s,docs,now)).toBe(true)
  expect(fs.readdirSync(docs)).toEqual([])
  expect(permissionScope(db,s)).toBeNull()
  const first=s.root
  expect(path.dirname(first)).toBe(path.join(docs,'Manbo Forge','2026-01-02'))
  expect(materializeChat(db,s,docs)).toBe(true)
  expect(permissionScope(db,s)?.root).toBe(first)
  expect(materializeChat(db,s,docs)).toBe(false)
  const second={id:randomUUID(),messages:[]}
  db.sessions.push(second)
  planChat(db,second,docs,now)
  expect(second.root).not.toBe(first)
  const restored=JSON.parse(JSON.stringify(db))
  normalizeProjects(restored)
  expect(projectFor(restored,restored.sessions[0]).automatic).toBe(true)
  expect(restored.sessions[0].root).toBe(first)
})
test('custom parent is profile specific and never replaces a materialized workspace',()=>{
  const {docs,s,db}=fixture()
  db.chatDirectories={[db.profile]:docs}
  expect(defaultBase({...db,profile:'user-456'},docs)).toBe(path.join(docs,'Manbo Forge'))
  planChat(db,s,docs)
  materializeChat(db,s,docs)
  const first=s.root
  db.chatDirectories={}
  expect(planChat(db,s,docs)).toBe(false)
  expect(path.dirname(path.dirname(first))).toBe(docs)
  expect(s.root).toBe(first)
})
test('a preexisting target cannot be adopted or authorized',()=>{
  const {docs,s,db}=fixture()
  planChat(db,s,docs)
  fs.mkdirSync(s.root,{recursive:true})
  expect(()=>materializeChat(db,s,docs)).toThrow()
  expect(permissionScope(db,s)).toBeNull()
  expect(s.pendingDirectory).toBe(true)
})
test('choosing an explicit folder before the first message leaves no default project',()=>{
  const {docs,s,db}=fixture()
  planChat(db,s,docs)
  discardPlan(db,s)
  attachProject(db,s,docs)
  expect(planChat(db,s,docs)).toBe(false)
  expect(db.projects.length).toBe(1)
  expect(fs.readdirSync(docs)).toEqual([])
})
test('validated legacy text history continues in a fresh folder, mismatched snapshots remain untouched',()=>{
  const {docs,s,db}=fixture()
  s.messages=[{role:'user',text:'hello'}]
  const data={info:{id:'native',metadata:{manboSession:s.id}},messages:[]}
  s.native=makeNative(db,s,data,[])
  expect(planChat({...db,profile:'other'},s,docs)).toBe(false)
  expect(s.root).toBe('')
  expect(planChat(db,s,docs)).toBe(true)
  expect(snapshotFor(db,s)).toEqual(data)
  expect(s.messages[0].text).toBe('hello')
})
