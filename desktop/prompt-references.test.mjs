import {test,expect} from 'bun:test'
import {addReference,applyPromptSelection,directCommand,localCommands,promptTrigger,referenceBinding,referenceSendIssue} from './prompt-references.mjs'
test('recognizes triggers at collapsed caret, not literal paths/email/direct search arguments',()=>{
 expect(promptTrigger('/ski',4)).toMatchObject({kind:'commands',query:'ski',start:0})
 expect(promptTrigger('请看@src/main',11)).toMatchObject({kind:'workspace',query:'src/main',start:2})
 expect(promptTrigger('abc@example.com',15)).toBeNull()
 expect(promptTrigger('src/main.ts',11)).toBeNull()
 expect(promptTrigger('/search @example',16)).toBeNull()
 expect(promptTrigger('hi @file',5,8)).toBeNull()
 expect(promptTrigger('url https://foo',15)).toBeNull()
 expect(promptTrigger('先看 @有空格的 文件','先看 @有空格的 文件'.length)?.kind).toBe('workspace')
 expect(directCommand('/search public')?.[2]).toBe('public')
 expect(localCommands(promptTrigger('/se',3)).map(r=>r.label)).toEqual(['/search'])
 expect(localCommands(promptTrigger('工作 /se',6))).toEqual([])
})
test('selection removes only exact trigger and preserves all other typed material',()=>{
 const text='请参考 @readme 后续任务',caret=text.indexOf(' 后续'),trigger=promptTrigger(text,caret)
 expect(applyPromptSelection(text,trigger)).toEqual({text:'请参考  后续任务',caret:4})
 expect(applyPromptSelection('/sea',promptTrigger('/sea',4),'/search ')).toEqual({text:'/search ',caret:8})
 expect(applyPromptSelection('different',trigger)).toBeNull()
})
test('only valid broker tokens form chips, bounded 8 unique; direct and team not permitted',()=>{
 const token=n=>({token:'token'+n,kind:'file',label:'file'+n,detail:'src/file'+n})
 let entries=[]
 for(let i=0;i<8;i++)entries=addReference(entries,token(i)).entries
 expect(entries).toHaveLength(8)
 expect(addReference(entries,token(1)).duplicate).toBeTrue()
 expect(addReference(entries,token(9))).toHaveProperty('error')
 expect(addReference([], {kind:'file',label:'forged'})).toHaveProperty('error')
 expect(referenceSendIssue(entries,['/search','search','q'],false)).toMatch(/搜索引擎/)
 expect(referenceSendIssue(entries,null,true)).toMatch(/关闭子代理/)
 expect(referenceSendIssue(entries,null,false)).toBe('')
})
test('renderer scope invalidates when active owner/session/root/model changes or archived',()=>{
 const state={rendererScope:'owner-a',projects:[{id:'p',archived:false}]},session={id:'a',projectId:'p',root:'D:\\Synthetic',model:'fixture-a'}
 const a=referenceBinding(state,session)
 for(const s of [{...session,id:'b'},{...session,model:'fixture-b'},{...session,root:'D:\\Other'}])expect(referenceBinding(state,s)).not.toBe(a)
 expect(referenceBinding({...state,rendererScope:'owner-b'},session)).not.toBe(a)
 expect(referenceBinding({...state,projects:[{id:'p',archived:true}]},session)).toBeNull()
 expect(referenceBinding(state,{...session,archived:true})).toBeNull()
})
