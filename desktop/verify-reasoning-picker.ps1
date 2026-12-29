param([switch]$SkipBuild)
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot
if($env:TEMP -notmatch '^D:[\\/]'){throw 'Use dedicated D: TEMP/TMP before running the reasoning fixture'}
$names='MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE'
$prior=@{};foreach($n in $names){$prior[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $project
try{
 $env:MANBO_UI_TEST=$env:MANBO_P2_OFFLINE_TEST=$env:MANBO_P3_OFFLINE_TEST=$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 if(!$SkipBuild){& (Get-Command bun.exe -ErrorAction Stop).Source desktop/build.mjs --ui; if($LASTEXITCODE){throw 'Build failed'}}
 $d=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $d|Out-Null;$env:MANBO_P3_TEST_STORE=$d
 foreach($phase in 'reasoning-picker','reasoning-picker-reopen'){
  $env:MANBO_V6_TEST_PHASE=$phase;$out=Join-Path $d ($phase+'.out');$err=Join-Path $d ($phase+'.err')
  $p=Start-Process -FilePath (Join-Path $project 'node_modules\electron\dist\electron.exe') -ArgumentList 'build' -WorkingDirectory $project -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  $null=$p.Handle
  if(!$p.WaitForExit(65000)){$p.Kill();throw "Isolated fixture timed out: $d"}
  $p.Refresh();Get-Content -LiteralPath $out,$err -Encoding UTF8
  $mark=if($phase -eq 'reasoning-picker'){'EFFORT PICKER OK'}else{'EFFORT REOPEN OK'}
  if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $out -SimpleMatch $mark -Quiet)){throw "Fixture failed: $d"}
 }
 "Evidence: $d"
}finally{foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$prior[$n],'Process')};Pop-Location}
