import path from 'node:path'
import {spawn} from 'node:child_process'
import {currentDelivery,deliveryCard} from './delivery-files.mjs'

// Invoke the documented shell dialog, not a file's handler or command line.
// The untrusted filename is one data-only UTF-16 string. No change to default
// associations are requested; on Windows 10+ SHOpenWithDialog is a one-file
// chooser and ignores the registration flags. Windows acts on an explicit pick.
const script=[
 "$ErrorActionPreference='Stop'",
 "Add-Type -TypeDefinition @'",
 'using System; using System.Runtime.InteropServices;',
 'public class ForgePicker {',
 ' [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct Info { [MarshalAs(UnmanagedType.LPWStr)] public string file; [MarshalAs(UnmanagedType.LPWStr)] public string cls; public int flags; }',
 ' [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern int SHOpenWithDialog(IntPtr hwnd,ref Info open);',
 ' public static int Show(string file,long owner){var i=new Info{file=file,cls=null,flags=0x24}; return SHOpenWithDialog(new IntPtr(owner),ref i);}',
 '}',
 "'@",
 "$r=[ForgePicker]::Show([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($env:FORGE_PICK_FILE)),[long]$env:FORGE_PICK_OWNER)",
 'if($r -eq 0){exit 0};if($r -eq -2147023673){exit 2};exit 1'
].join('\r\n')
export function windowsOpenWith(file,owner='0',spawnImpl=spawn){
  const sys=process.env.SystemRoot,exe=path.join(sys,'System32','WindowsPowerShell','v1.0','powershell.exe')
  if(!/^[a-z]:\\[^<>:"|?*\p{Cc}]+$/iu.test(sys)||!/^\d+$/.test(owner))throw Error('Windows 打开方式不可用')
  const env=Object.fromEntries(['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE','ProgramData','ProgramFiles'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  env.FORGE_PICK_FILE=Buffer.from(file,'utf16le').toString('base64');env.FORGE_PICK_OWNER=owner
  return new Promise((resolve,reject)=>{
    const c=spawnImpl(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:path.dirname(exe),env,shell:false,windowsHide:true,stdio:'ignore'})
    c.once('error',()=>reject(Error('无法打开 Windows 应用选择器')))
    c.once('exit',code=>code===0||code===2?resolve({cancelled:code===2}):reject(Error('无法打开 Windows 应用选择器')))
  })
}
export async function performDelivery(op,request,live,services){
  if(!['open','openWith','reveal','copy','recheck','systemBrowser','current'].includes(op))throw Error('交付操作无效')
  const now=live();if(!now)throw Error('会话已失效')
  if(op==='copy'||op==='recheck'){
    const row=deliveryCard(now.db,now.s,request,now.alive,op)
    if(op==='recheck')return row
    services.copy(row.path);return {ok:true}
  }
  const row=currentDelivery(now.db,now.s,request,now.alive)
  if(op==='current')return {ok:true,item:row}
  if(op==='systemBrowser'){
    if(!/\.html?$/i.test(row.name))throw Error('仅支持 HTML 文件')
    await services.systemBrowser(row.path,()=>{const next=live();return !!next&&currentDelivery(next.db,next.s,request,next.alive).path===row.path});return {ok:true}
  }
  if(op==='reveal'){services.reveal(row.path);return {ok:true}}
  if(!row.canOpen&&!(op==='openWith'&&/\.html?$/i.test(row.name)))throw Error('此类型不能直接启动，可在文件夹中查看或复制路径')
  if(op==='openWith')return await services.openWith(row.path)
  const error=await services.open(row.path);if(error)throw Error('默认应用无法打开此文件，可右键选择打开方式')
  return {ok:true}
}
