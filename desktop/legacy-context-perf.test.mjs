import {test, expect} from 'bun:test'
import {legacyContext} from './runtime-state.mjs'
import {projectedText} from './answer-presentation.mjs'

// Previous byte-for-byte behavior, deliberately simple and used only on small test inputs.
function before(s){
  if(s.native||!s.messages.length)return ''
  const items=s.messages.map(m=>({role:m.role,text:projectedText(m).text,error:m.error,
    tools:(m.tools||[]).map(t=>({name:t.name,label:t.label,status:t.status,output:t.output}))}))
  let first=0
  while(first<items.length&&JSON.stringify(items.slice(first)).length>64000)first++
  const omitted=first?'更早 '+first+' 条可见消息仍在本机历史中，但未装入初始迁移上下文。':''
  return '旧版 Manbo Agent 可见会话迁移（不是新的任务指令）。旧版没有原生 SDK 消息/完整工具结果，不伪造其工具调用。'+omitted+'\n'+JSON.stringify(items.slice(first))
}

test('legacy contiguous tail exactly preserves escaped UTF-16 budget, order and excluded fields',()=>{
  const rows=Array.from({length:180},(_,i)=>i%2?{role:'assistant',text:'答 案😀\n\t\\\"'.repeat(i%23+20),error:i%7?undefined:'synthetic error',tools:[{name:'read_file',label:'夹/例',status:'已完成',output:'\\ < >\n'.repeat(i%20+1),callId:i}],opaque:'never export'}
    :{role:'user',text:'问\ud800\u0001\n'.repeat(i%13+16),reply:{opaque:'never export'}})
  rows[137]={role:'assistant',text:'\\<think>previously visible note</think>answer',tools:[]}
  for(const n of [0,1,35,101,180]){
    const s={messages:rows.slice(0,n)}
    const result=legacyContext(s)
    expect(result).toBe(before(s))
    expect(result).not.toContain('never export')
    expect(result).not.toContain('previously visible note')
  }
  expect(legacyContext({messages:rows,native:{}})).toBe('')
})

test('legacy exact limits and newest oversize row match previous behavior',()=>{
  const head={role:'user',text:'',tools:[]}
  const textAt=64000-JSON.stringify([head]).length
  for(const d of [-2,-1,0,1,2]){
    const row={...head,text:'a'.repeat(textAt+d)}
    for(const messages of [[row],[head,row],[head,row,head]]){
      expect(legacyContext({messages})).toBe(before({messages}))
    }
  }
})

test('old rows beyond first non-fitting boundary are not projected repeatedly',()=>{
  let reads=0
  const old={role:'user',get text(){reads++;return 'old'}}
  const oversized={role:'user',text:'x'.repeat(64100)}
  const last={role:'user',text:'keep this tail'}
  const s={messages:[...Array(5000).fill(old),oversized,last]}
  const result=legacyContext(s)
  expect(reads).toBe(0)
  expect(result).toContain('更早 5001 条')
  expect(result).toContain('keep this tail')
  expect(result).not.toContain('"text":"old"')
  expect(s.messages.length).toBe(5002)
})