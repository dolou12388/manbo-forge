param([switch]$SkipBuild,[switch]$Regression)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$prev=@{};foreach($n in $names){$prev[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
 if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 if(!$SkipBuild){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'P60 build failed'}}
 function Run-PhaseSet($phases,$markers){
  $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
  Write-Host "Test artifacts: $dir"
  foreach($phase in $phases){
   $env:MANBO_V6_TEST_PHASE=$phase
   $stdout=Join-Path $dir ($phase+'.stdout.log');$stderr=Join-Path $dir ($phase+'.stderr.log')
   $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(240000)){throw "Timeout $phase, test PID $($p.Id), logs $dir"}
   $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
   if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $markers[$phase] -Quiet)){throw "Failed $phase exit=$($p.ExitCode), logs $dir"}
  }
 }
 Run-PhaseSet @('p51-seed','p51-p60-interaction') @{'p51-seed'='P51 SYNTHETIC SCHEMA5 PROJECTS AND SKILL FIXTURES SEED OK';'p51-p60-interaction'='P60_INTERACTION_ELECTRON_OK'}
 if($Regression){
  Run-PhaseSet @('p51-seed','p51-roster','p51-roster-reopen','p51-roster-policy') @{'p51-seed'='P51 SYNTHETIC';'p51-roster'='P58 ROSTER UI OK';'p51-roster-reopen'='P58 ROSTER REOPEN OK';'p51-roster-policy'='P58 ROSTER POLICY OK'}
  Run-PhaseSet @('p51-seed','p51-peer','p51-peer-reopen') @{'p51-seed'='P51 SYNTHETIC';'p51-peer'='P58 PEER UI OK';'p51-peer-reopen'='P58 PEER REOPEN OK'}
 }
}finally{foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$prev[$n],'Process')};Pop-Location}