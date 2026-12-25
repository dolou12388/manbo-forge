import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import path from 'node:path'
import {isEd25519Mode,requiresAuthenticode,validReleasePolicy,isUpdateFixture} from './release-policy.mjs'
import {installerMatches} from './release-manifest.mjs'
const exec=promisify(execFile)
const powershell=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
const psEnv=file=>({...process.env,PSModulePath:path.join(path.dirname(powershell()),'Modules'),MANBO_VERIFY_INSTALLER:file})
// Hold an OS read-sharing-only file handle through final verification and
// installer spawn. No write/delete sharing; the holder exits on stdin EOF.
export function lockInstallerFile(file){
  return new Promise((resolve,reject)=>{
    const script="$ErrorActionPreference='Stop';$h=[IO.File]::Open($env:MANBO_VERIFY_INSTALLER,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);try{[Console]::WriteLine('LOCKED');[Console]::ReadLine()|Out-Null}finally{$h.Dispose()}"
    const child=spawn(powershell(),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore'],env:psEnv(file)})
    let done=false,output=''
    const timer=setTimeout(()=>{if(!done){done=true;child.kill();reject(Error('安装包无法安全锁定'))}},60000)
    child.once('error',()=>{if(!done){done=true;clearTimeout(timer);reject(Error('安装包锁定失败'))}})
    child.once('exit',()=>{if(!done){done=true;clearTimeout(timer);reject(Error('安装包锁定失败'))}})
    child.stdout.on('data',data=>{
      if(done)return
      output+=String(data)
      if(output.length>128){done=true;clearTimeout(timer);child.kill();reject(Error('安装包锁定失败'));return}
      if(output.trim()==='LOCKED'&&/\r?\n$/.test(output)){done=true;clearTimeout(timer);resolve({alive:()=>child.exitCode===null&&!child.killed,release:()=>child.stdin.end()})}
    })
  })
}
// Raw Windows trust result distinguishes exactly CERT_E_UNTRUSTEDROOT
// from an actual bad digest, missing signature or other UnknownError.
// Only the compiled fixture path can invoke this isolated verification.
const fixtureTrustCode=String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ManboFixtureTrust {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 struct FileInfo {public UInt32 cbStruct;public IntPtr path;public IntPtr file;public IntPtr subject;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 struct TrustData {public UInt32 cbStruct;public IntPtr policy;public IntPtr sip;public UInt32 ui;public UInt32 revocation;public UInt32 choice;public IntPtr pFile;public UInt32 action;public IntPtr state;public IntPtr url;public UInt32 flags;public UInt32 context;public IntPtr signatureSettings;}
 [DllImport("wintrust.dll",ExactSpelling=true,PreserveSig=true,SetLastError=false)]
 static extern UInt32 WinVerifyTrust(IntPtr hwnd,ref Guid action,ref TrustData data);
 public static string Code(string file) {
  IntPtr p=Marshal.StringToCoTaskMemUni(file);
  var info=new FileInfo{cbStruct=(UInt32)Marshal.SizeOf(typeof(FileInfo)),path=p,file=IntPtr.Zero,subject=IntPtr.Zero};
  IntPtr f=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(FileInfo)));
  Marshal.StructureToPtr(info,f,false);
  var d=new TrustData{cbStruct=(UInt32)Marshal.SizeOf(typeof(TrustData)),ui=2,revocation=0,choice=1,pFile=f,action=1,flags=0x1000,context=0};
  var a=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
  try{return WinVerifyTrust(new IntPtr(-1),ref a,ref d).ToString("X8");}
  finally{d.action=2;WinVerifyTrust(new IntPtr(-1),ref a,ref d);Marshal.FreeHGlobal(f);Marshal.FreeCoTaskMem(p);}
 }
}
"@
$trustCode=[ManboFixtureTrust]::Code($env:MANBO_VERIFY_INSTALLER)
`
export async function inspectAuthenticode(file,fixture=false){
  const start="[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';$s=Get-AuthenticodeSignature -LiteralPath $env:MANBO_VERIFY_INSTALLER;$c=$s.SignerCertificate;$h=if($c){[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($c.RawData)).Replace('-','')}else{''};$trustCode='';"
  const script=start+(fixture?fixtureTrustCode:'')+";[pscustomobject]@{status=$s.Status.ToString();publisher=if($c){$c.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false)}else{''};sha256=$h;trustCode=$trustCode}|ConvertTo-Json -Compress"
  const {stdout}=await exec(powershell(),['-NoProfile','-NonInteractive','-Command',script],{
    windowsHide:true,timeout:30000,maxBuffer:65536,env:psEnv(file)})
  return JSON.parse(stdout.trim())
}
export function acceptedInstallerSignature(policy,result){
  if(result?.publisher!==policy.publisher||result?.sha256!==policy.signerSha256)return false
  // Production requires Windows trusted Authenticode status AND the exact
  // publisher/certificate pin. Fixture-only explicitly permits a signature
  // from its pinned throwaway self-signed cert without trusting system roots.
  return result.status==='Valid'||policy.mode==='fixture'&&['UnknownError','NotTrusted'].includes(result.status)&&result.trustCode==='800B0109'
}
export async function verifyInstallerSignature(policy,file,inspect=inspectAuthenticode){
  try{return requiresAuthenticode(policy)&&acceptedInstallerSignature(policy,await inspect(file,policy.mode==='fixture'))}catch{return false}
}

// Deliberately NOT a permissive Authenticode verifier. Temporary update
// acceptance additionally requires an authenticated manifest with the exact
// installer digest, and a genuine absence of a Windows signature. An invalid
// signature, unknown status, untrusted certificate or incorrect publisher
// must NEVER be converted into an unsigned preview success.
export function acceptsReleaseSignature(target,result){
  if(!validReleasePolicy(target))return false
  return isEd25519Mode(target)
    ? result?.status==='NotSigned'&&result.publisher===''&&result.sha256===''
    : requiresAuthenticode(target)&&acceptedInstallerSignature(target,result)
}
export async function verifyReleaseArtifact(manifest,file,size,inspect=inspectAuthenticode){
  try{
    const target=manifest?.targetPolicy
    if(!validReleasePolicy(target)||!await installerMatches(manifest,file,size))return false
    return acceptsReleaseSignature(target,await inspect(file,target.mode==='fixture'))
  }catch{return false}
}
