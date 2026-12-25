# Standalone synthetic codec/Windows encryption acceptance. No production login,
# app profile, updater, model network or installation is used.
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$electron=Join-Path $repo 'node_modules\electron\dist\electron.exe'
if(!(Test-Path -LiteralPath $electron)){throw 'Prepare Electron first'}
$parent=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$dir=Join-Path $parent ('manbo-image-fixture-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($dir)|Out-Null
$names=@('APPDATA','LOCALAPPDATA','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE');$old=@{}
foreach($k in $names){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
try{
  foreach($k in @('APPDATA','LOCALAPPDATA')){$x=Join-Path $dir $k;[IO.Directory]::CreateDirectory($x)|Out-Null;[Environment]::SetEnvironmentVariable($k,$x,'Process')}
  foreach($k in @('MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE')){Remove-Item -LiteralPath ('Env:'+$k) -ErrorAction SilentlyContinue}
  $stdout=Join-Path $dir 'codec.stdout';$stderr=Join-Path $dir 'codec.stderr'
  $proc=Start-Process -FilePath $electron -ArgumentList @('desktop/attachments/verify-codec.cjs',('"'+$dir+'"')) -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $null=$proc.Handle;if(!$proc.WaitForExit(120000)){$proc.Kill();throw 'Synthetic codec verification timed out'}
  $proc.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
  if($proc.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'P68 IMAGE CODEC PASS' -Quiet)){throw 'Codec acceptance failed'}
  Write-Host "Isolated fixture: $dir"
}finally{foreach($k in $names){if($null -eq $old[$k]){Remove-Item -LiteralPath ('Env:'+$k) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}}}
