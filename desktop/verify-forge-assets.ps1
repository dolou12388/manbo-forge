$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$assets=Join-Path $PSScriptRoot 'assets'
$dir=Join-Path ([IO.Path]::GetTempPath()) ('manbo-forge-assets-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$oldTemp=$env:TEMP;$oldTmp=$env:TMP
try {
 $env:TEMP=$dir;$env:TMP=$dir
 Copy-Item -LiteralPath (Join-Path $assets 'generate-forge-icons.py') -Destination $dir
 & python (Join-Path $dir 'generate-forge-icons.py')
 if($LASTEXITCODE){throw 'Generator failed'}
 foreach($name in 'forge-icon.svg','forge-mark.svg','forge-icon.png','forge-icon-256.png','forge-icon.ico'){
   $actual=(Get-FileHash -LiteralPath (Join-Path $assets $name) -Algorithm SHA256).Hash
   $again=(Get-FileHash -LiteralPath (Join-Path $dir $name) -Algorithm SHA256).Hash
   if($actual -ne $again){throw "Non-reproducible asset: $name"}
   "$name SHA256 $actual"
 }
 $src=@'
using System;
using System.Runtime.InteropServices;
public static class ManboForgeNativeIconCheck {
 [StructLayout(LayoutKind.Sequential)] struct ICONINFO { [MarshalAs(UnmanagedType.Bool)] public bool fIcon; public uint xHotspot,yHotspot; public IntPtr hbmMask,hbmColor; }
 [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType,bmWidth,bmHeight,bmWidthBytes; public ushort bmPlanes,bmBitsPixel; public IntPtr bmBits; }
 [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr LoadImageW(IntPtr instance,string name,uint type,int width,int height,uint flags);
 [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr h,out ICONINFO info);
 [DllImport("gdi32.dll",CharSet=CharSet.Unicode)] static extern int GetObjectW(IntPtr h,int len,out BITMAP data);
 [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
 [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
 public static string Inspect(string file,int size) {
  IntPtr h=LoadImageW(IntPtr.Zero,file,1,size,size,0x10);
  if(h==IntPtr.Zero) throw new InvalidOperationException("LoadImage "+Marshal.GetLastWin32Error());
  try {
   ICONINFO info; if(!GetIconInfo(h,out info))throw new InvalidOperationException("GetIconInfo");
   try {
    BITMAP b; if(GetObjectW(info.hbmColor,Marshal.SizeOf<BITMAP>(),out b)==0)throw new InvalidOperationException("GetObject");
    return b.bmWidth+"x"+b.bmHeight+" "+b.bmBitsPixel+"bpp";
   } finally {if(info.hbmColor!=IntPtr.Zero)DeleteObject(info.hbmColor);if(info.hbmMask!=IntPtr.Zero)DeleteObject(info.hbmMask);}
  } finally {DestroyIcon(h);}
 }
}
'@
 if(!('ManboForgeNativeIconCheck' -as [type])){Add-Type -TypeDefinition $src}
 $f=(Resolve-Path -LiteralPath (Join-Path $assets 'forge-icon.ico')).Path
 foreach($size in 16,24,32,48,64,96,128,256){
   $result=[ManboForgeNativeIconCheck]::Inspect($f,$size)
   if($result -ne "$($size)x$($size) 32bpp"){throw "wrong dimensions $size -> $result"}
   "Windows LoadImage $result"
 }
 'FORGE ASSETS OK'
}finally{
 [Environment]::SetEnvironmentVariable('TEMP',$oldTemp,'Process')
 [Environment]::SetEnvironmentVariable('TMP',$oldTmp,'Process')
}
