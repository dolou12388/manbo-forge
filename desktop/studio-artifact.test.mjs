import {test,expect} from 'bun:test'
import {randomUUID,createHash} from 'node:crypto'
import {artifactCatalog,stageStudioResult,readArtifactVersion,studioRefs,studioCapacity,isArtifactVersionCurrent,studioMessageArtifacts} from './artifact-registry.mjs'
import {keyProfile} from './runtime-state.mjs'
import {syntheticPair} from '../scripts/p681-fixture-image.mjs'
const [a,b]=syntheticPair(),digest=x=>createHash('sha256').update(x).digest('hex')
function fixture(){const key='mock-private-owner-key',s={id:randomUUID(),root:'',projectId:null,messages:[],recovery:[],changes:[]}
 return {s,db:{key,profile:keyProfile(key),profiles:{},sessions:[s],active:s.id,projects:[]}}}
function turn(s,callId=1){const id=randomUUID(),item={name:'manbo_image',callId,decision:'allowed',phase:'executing'}
 const answer={role:'assistant',turnId:id,tools:[item]};s.messages.push({role:'user',turnId:id},answer);return {item,answer}}
function write(s,db,pixels,ref){const {answer,item}=turn(s);stageStudioResult(db,s,item,answer,{bytes:pixels,sha256:digest(pixels)},ref);item.phase='completed'}
test('rootless studio keeps exact immutable versions and invalidates on foreign key, session, selected project and retraction',()=>{
 const {db,s}=fixture();write(s,db,a);const [ref]=studioRefs(db,s);expect(ref.label).toMatch(/^I-/);write(s,db,b,ref)
 const [g]=artifactCatalog(db,s).items;expect(g.versions).toHaveLength(2);expect(g.versions[0].number).toBe(2)
 const inline=studioMessageArtifacts(db,s);expect(inline).toHaveLength(2);expect(inline.map(x=>x.turnId)).toEqual([s.messages[3].turnId,s.messages[1].turnId]);expect(JSON.stringify(inline)).not.toContain(a.toString('base64'))
 const request={id:g.id,versionId:ref.versionId};expect(readArtifactVersion(db,s,request).bytes.equals(a)).toBe(true);expect(isArtifactVersionCurrent(db,s,request)).toBe(true)
 for(const other of [{...db,key:'wrong'}, {...db,active:randomUUID()},{...db,profile:keyProfile('wrong')}]){expect(artifactCatalog(other,s).items).toEqual([]);expect(studioMessageArtifacts(other,s)).toEqual([]);expect(()=>readArtifactVersion(other,s,request)).toThrow()}
 s.recovery=[s.messages[3].turnId];expect(studioMessageArtifacts(db,s)).toHaveLength(2);expect(artifactCatalog(db,s).items[0].versions).toHaveLength(2)
 expect(readArtifactVersion(db,s,request).bytes.equals(a)).toBe(true);expect(()=>studioRefs(db,s)).toThrow();expect(()=>studioCapacity(db,s)).toThrow();s.recovery=[]
 s.retractJournal={};expect(artifactCatalog(db,s).items).toEqual([]);delete s.retractJournal
 s.root='Z:\\removed';expect(artifactCatalog(db,s).items).toEqual([]);s.root=''
 s.studioImages[0].data=(s.studioImages[0].data[0]==='A'?'B':'A')+s.studioImages[0].data.slice(1);expect(()=>readArtifactVersion(db,s,request)).toThrow()
})
test('tool text or forged IDs, denied and unfinished calls cannot create trusted outputs; scope capacity bounds apply before paid calls',()=>{
 const {db,s}=fixture(),{item,answer}=turn(s);item.decision='denied';expect(()=>stageStudioResult(db,s,item,answer,{bytes:a,sha256:digest(a)})).toThrow()
 item.decision='allowed';stageStudioResult(db,s,item,answer,{bytes:a,sha256:digest(a)})
 expect(artifactCatalog(db,s).items).toEqual([]);item.phase='completed';expect(artifactCatalog(db,s).items.length).toBe(1)
 item.studioImageVersion='1'.repeat(64);expect(artifactCatalog(db,s).items).toEqual([])
 s.studioImages=Array.from({length:64},()=>({data:''}));expect(()=>studioCapacity(db,s)).toThrow()
})
