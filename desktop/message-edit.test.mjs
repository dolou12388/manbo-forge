import {test,expect} from 'bun:test'
import {editMode,editedText,pendingEditScope} from './message-edit.mjs'
const u={role:'user',turnId:'x',text:'original'},a={role:'assistant',turnId:'x'},view={turnId:'x',available:true}
test('replace only current trusted plain-text turn; never replace other historical or private inputs',()=>{
  expect(editMode([u,a],0,view)).toBe('replace')
  expect(editMode([u,a],1,view)).toBeNull()
  expect(editMode([{...u,localResume:1},a],0,view)).toBeNull()
  expect(editMode([u,a,u,a],0,view)).toBe('append')
  expect(editMode([u,a],0,{...view,recovery:'finalize'})).toBe('append')
  expect(editMode([u,a],0,{...view,available:false})).toBe('append')
  for(const extra of [{attachments:[{}]},{documents:[{}]},{references:[{}]},{replyRef:{}},{reply:{}},{scheduledTaskId:'task'}])expect(editMode([{...u,...extra},a],0,view)).toBe('append')
  expect(editMode([u,{...a,team:[{}]}],0,view)).toBe('append')
})
test('only bounded normal chat can be edited; pending binding changes when conversation prefix/model changes',()=>{
  expect(editedText('  edited  ')).toBe('edited')
  for(const value of [null,'','  ','/search abc','/GITHUB abc','x'.repeat(24001)])expect(()=>editedText(value)).toThrow()
  const s={id:'s',root:'r',model:'m',messages:[u,a]}
  expect(pendingEditScope({...s,model:'n'})).not.toBe(pendingEditScope(s))
  expect(pendingEditScope({...s,messages:[u,a,u,a]})).not.toBe(pendingEditScope(s))
})
