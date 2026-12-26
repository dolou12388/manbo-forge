param([switch]$SkipBuild)
# All media is synthetic: capture source is a fixture-owned WebContents.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE')
$before=@{}
foreach($name in $names){$before[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
Push-Location -LiteralPath $root
try {
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
 $null=New-Item -ItemType Directory -Path $dir
 $env:MANBO_UI_TEST=$env:MANBO_P2_OFFLINE_TEST=$env:MANBO_P3_OFFLINE_TEST=$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 $env:MANBO_P3_TEST_STORE=$dir
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 if(!$SkipBuild){& bun.exe desktop/build.mjs; if($LASTEXITCODE -ne 0){throw 'P68.3 fixture build failed'}}
 foreach($phase in 'p683','p683-reopen'){
   $env:MANBO_V6_TEST_PHASE=$phase
   $out=Join-Path $dir ($phase+'.out');$err=Join-Path $dir ($phase+'.err')
   $argsList=@('--force-device-scale-factor=1.5','--disable-background-networking','build')
   $p=Start-Process -FilePath $electron -ArgumentList $argsList -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(420000)){$p.Kill();throw "P68.3 timed out. Logs: $dir"}
   $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $out,$err
   $expected=if($phase -eq 'p683'){'P683 MEDIA ACCEPTANCE OK'}else{'P683 MEDIA REOPEN OK'}
   if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $out -SimpleMatch $expected -Quiet)){throw "P68.3 failed ($phase, exit $($p.ExitCode)). Logs: $dir"}
 }
 Write-Host "P68.3 isolated evidence: ${dir}-evidence"
}finally{
 foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$before[$name],'Process')}
 Pop-Location
}
