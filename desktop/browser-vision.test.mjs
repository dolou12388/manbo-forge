import {test,expect} from 'bun:test'
import {checkedBrowserImage,stripBrowserImageContent} from './browser-vision.mjs'
const base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT/8AAAAASUVORK5CYII='
test('browser screenshot accepts bounded real PNG, rejects invalid, non-PNG, oversized or forged header',()=>{
  expect(checkedBrowserImage({mimeType:'image/png',base64})).toEqual({mimeType:'image/png',base64,width:1,height:1})
  expect(()=>checkedBrowserImage({mimeType:'image/jpeg',base64})).toThrow()
  expect(()=>checkedBrowserImage({mimeType:'image/png',base64:'a'.repeat(80)})).toThrow()
  expect(()=>checkedBrowserImage({mimeType:'image/png',base64:'a'.repeat(1572868)})).toThrow()
  const bytes=Buffer.from(base64,'base64');bytes.writeUInt32BE(99999,16)
  expect(()=>checkedBrowserImage({mimeType:'image/png',base64:bytes.toString('base64')})).toThrow()
})
test('native checkpoint strips approved viewport data while preserving text and unmodified original',()=>{
  const file={type:'file',uri:'data:image/png;base64,'+base64,mime:'image/png'}
  const old={messages:[{content:[{type:'text',text:'hello'},file]}]}
  const result=stripBrowserImageContent(old)
  expect(JSON.stringify(result)).not.toContain('data:image/png')
  expect(result.messages[0].content[0]).toEqual({type:'text',text:'hello'})
  expect(result.messages[0].content[1].type).toBe('text')
  expect(old.messages[0].content[1]).toBe(file)
})
