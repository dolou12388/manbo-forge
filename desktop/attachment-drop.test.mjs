import {test,expect} from 'bun:test'
import {carriesFiles,acceptsFileDrop} from './attachment-drop.mjs'
test('detect OS file drags while preserving ordinary text and links',()=>{
  expect(carriesFiles({types:['Files'],files:[]})).toBe(true)
  expect(carriesFiles({types:[],items:[{kind:'file'}]})).toBe(true)
  expect(carriesFiles({files:[{}]})).toBe(true)
  expect(carriesFiles({types:['text/plain','text/uri-list'],items:[{kind:'string'}]})).toBe(false)
  expect(carriesFiles(null)).toBe(false)
})
test('only the current, enabled conversation accepts events outside its menus',()=>{
  const target={closest:()=>null},boundary={dataset:{dropSession:'active'},contains:t=>t===target}
  const e={currentTarget:boundary,target,dataTransfer:{types:['Files']}}
  expect(acceptsFileDrop(e,'active',true)).toBe(true)
  expect(acceptsFileDrop(e,'other',true)).toBe(false)
  expect(acceptsFileDrop(e,'active',false)).toBe(false)
  expect(acceptsFileDrop({...e,target:{}},'active',true)).toBe(false)
  target.closest=()=>({})
  expect(acceptsFileDrop(e,'active',true)).toBe(false)
  expect(acceptsFileDrop({...e,dataTransfer:{types:['text/plain']}},'active',true)).toBe(false)
})
