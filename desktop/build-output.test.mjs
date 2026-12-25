import {test,expect} from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {reserveBuildOutput} from './build-output.mjs'
test('requires fresh explicit local output, never merges or writes in an input tree',()=>{
  if(process.platform!=='win32') return
  const temp=fs.realpathSync.native(os.tmpdir())
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(temp,'manbo-output-check-')))
  try{
    const prefix='manbo-installer-',good=path.join(root,prefix+'test')
    expect(()=>reserveBuildOutput(undefined,prefix,root)).toThrow()
    expect(()=>reserveBuildOutput('manbo-installer-relative',prefix,root)).toThrow()
    expect(()=>reserveBuildOutput(path.join(root,'wrong'),prefix,root)).toThrow()
    fs.mkdirSync(path.join(root,'build'))
    expect(()=>reserveBuildOutput(path.join(root,'build',prefix+'nested'),prefix,root)).toThrow()
    // A physical fixture path is accepted even if TEMP itself is a DOS alias.
    // Conversely, an explicitly redirected output parent MUST remain rejected.
    const alias=path.join(root,'alias'),actual=path.join(root,'actual')
    fs.mkdirSync(actual)
    fs.symlinkSync(actual,alias,'junction')
    expect(()=>reserveBuildOutput(path.join(alias,prefix+'outside'),prefix,root)).toThrow('junction')
    expect(fs.existsSync(path.join(actual,prefix+'outside'))).toBe(false)
    expect(reserveBuildOutput(good,prefix,root)).toBe(good)
    fs.writeFileSync(path.join(good,'preserve'),'unchanged')
    expect(()=>reserveBuildOutput(good,prefix,root)).toThrow()
    expect(fs.readFileSync(path.join(good,'preserve'),'utf8')).toBe('unchanged')
  }finally{fs.rmSync(root,{recursive:true,force:true})}
})
