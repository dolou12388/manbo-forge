# Receives CSS viewport points for a single isolated HWND, returns real Win32
# non-client hit codes. No focus, mouse/keyboard injection, or desktop capture.
param([Parameter(Mandatory)][string]$Evidence)
$ErrorActionPreference='Stop'
$f=Get-Content -LiteralPath $Evidence -Encoding UTF8 -Raw | ConvertFrom-Json
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ForgeSettingsHit {
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int l,t,r,b; }
 [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
 [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd,ref Point pt);
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",SetLastError=true)] public static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr wp,IntPtr lp,uint flags,uint ms,out IntPtr result);
}
"@
$old=[ForgeSettingsHit]::SetThreadDpiAwarenessContext([IntPtr](-4))
try{
 $h=[IntPtr]([long]$f.hwnd)
 [uint32]$owner=0
 $null=[ForgeSettingsHit]::GetWindowThreadProcessId($h,[ref]$owner)
 if($owner -ne $f.pid){throw 'Expected isolated fixture HWND'}
 $r=New-Object ForgeSettingsHit+Rect
 if(![ForgeSettingsHit]::GetClientRect($h,[ref]$r)){throw 'No fixture client bounds'}
 $o=New-Object ForgeSettingsHit+Point
 if(![ForgeSettingsHit]::ClientToScreen($h,[ref]$o)){throw 'No fixture client origin'}
 $result=[ordered]@{}
 foreach($prop in $f.points.PSObject.Properties){
   $pt=$prop.Value
   $x=$o.X+[int][Math]::Round($pt[0]*($r.r-$r.l)/$f.viewport[0])
   $y=$o.Y+[int][Math]::Round($pt[1]*($r.b-$r.t)/$f.viewport[1])
   if($x -lt -32768 -or $x -gt 32767 -or $y -lt -32768 -or $y -gt 32767){throw 'Point outside Win32 hit-test range'}
   $lp=[IntPtr]([int]((($y -band 65535) -shl 16) -bor ($x -band 65535)))
   $hit=[IntPtr]::Zero
   if([ForgeSettingsHit]::SendMessageTimeout($h,0x84,[IntPtr]::Zero,$lp,2,2000,[ref]$hit) -eq [IntPtr]::Zero){throw 'Fixture WM_NCHITTEST timed out'}
   $result[$prop.Name]=@($hit.ToInt32(),$x,$y)
 }
 ConvertTo-Json -InputObject $result -Compress
}finally{if($old -ne [IntPtr]::Zero){$null=[ForgeSettingsHit]::SetThreadDpiAwarenessContext($old)}}
