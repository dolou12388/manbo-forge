import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'

// Calling openPath(file) or openExternal(file:) follows the HTML association
// (often an editor), not the user's selected web browser. Resolve HTTPS
// using Electron's Windows registry API, then pass the validated document
// URL as one literal argv element. Never use shell commands or a renderer path.
export async function openHtmlInSystemBrowser(file,stillAuthorized,{getHandler,launch=spawn}){
  if(typeof stillAuthorized!=='function'||stillAuthorized()!==true)throw Error('文件访问权限已失效')
  if(typeof file!=='string'||!/^([a-z]):\\/iu.test(file)||/[\p{Cc}\p{Cf}]/u.test(file)||!/^\.html?$/i.test(path.win32.extname(file)))throw Error('仅支持本地 HTML 文件')
  let handler
  try{handler=(await getHandler('https://example.invalid/')).path}catch{}
  if(typeof handler!=='string'||!/^[a-z]:\\/i.test(handler)||handler.includes('"')||/[\p{Cc}\p{Cf}]/u.test(handler)||!/^\.exe$/i.test(path.win32.extname(handler)))throw Error('无法识别系统默认浏览器')
  if(stillAuthorized()!==true)throw Error('文件访问权限已失效')
  const target=pathToFileURL(file,{windows:true}).href
  // No app secrets/framework environment overrides in a new external process.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:SystemRoot|WINDIR|SystemDrive|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|ProgramData|ProgramFiles(?:\(x86\))?|CommonProgramFiles(?:\(x86\))?|ProgramW6432|Path|PATHEXT|USERNAME|USERDOMAIN|OS|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(k)))
  await new Promise((resolve,reject)=>{
    let child
    try{child=launch(handler,[target],{env,cwd:path.win32.dirname(handler),shell:false,detached:true,stdio:'ignore'})}
    catch{return reject(Error('系统默认浏览器无法打开文件'))}
    child.once('error',()=>reject(Error('系统默认浏览器无法打开文件')))
    child.once('spawn',()=>{child.unref();resolve()})
  })
}
