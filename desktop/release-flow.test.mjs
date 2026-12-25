import {expect,test} from 'bun:test'
import {options,publishFlow} from '../scripts/release.mjs'
const args=['--version','999999.0.0']
test('release is local by default and rejects ambiguous modes',()=>{
  expect(options(args).publish).toBeUndefined()
  for(const invalid of [['--version','0.18.4'],['--version','01.2.3'],[...args,'--yes'],[...args,...args],[...args,'--plan','--publish']])
    expect(()=>options(invalid)).toThrow()
})
async function scenario(fault,stop){
  const seen=[]
  const ops=new Proxy({}, {get:(_,key)=>async()=>{seen.push(key);if(key===fault)throw Error(key)}})
  try{await publishFlow(ops,async key=>{seen.push(key);if(key===stop)throw Error(key)},()=>{})}
  catch(e){expect(e.message).toBe(fault||stop)}
  return seen
}
test('each external step follows its own approval and validation',async()=>{
  expect(await scenario()).toEqual(['preflight','SEAL','seal','audit','DRAFT','proof','draft','upload','checkDraft','PUBLISH','publish','verifyPublic','render','SWITCH','switchEdge','verifyEdge','report'])
  for(const name of ['SEAL','DRAFT','PUBLISH','SWITCH'])expect((await scenario(null,name)).at(-1)).toBe(name)
})
test('failure never advances a release and only a switched edge is reverted',async()=>{
  for(const name of ['preflight','seal','audit','proof','draft','upload','checkDraft','publish','verifyPublic','render','switchEdge'])
    expect((await scenario(name)).at(-1)).toBe(name)
  expect((await scenario('verifyEdge')).slice(-2)).toEqual(['verifyEdge','rollback'])
  expect(await scenario('report')).not.toContain('rollback')
})

test('journal I/O failure after cutover does not suppress rollback',async()=>{
  let rolledBack=false
  const ops=new Proxy({rollback(){rolledBack=true}},{get:(obj,k)=>obj[k]||(()=>{})})
  await expect(publishFlow(ops,async()=>{},(name,s)=>{
    if(name==='switchEdge'&&s==='ok')throw Error('disk full')
  })).rejects.toThrow('disk full')
  expect(rolledBack).toBe(true)
})
