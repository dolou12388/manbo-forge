# Actual Electron/SDK, isolated synthetic schema5 fixture only.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$previous=@{}
foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
 if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 if(!$env:MANBO_P51_SKIP_BUILD){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'P51 build failed'}}
 $phases=if($env:MANBO_P51_MANAGE_ONLY){@('p51-seed','p51-manage')}else{@('p51-seed','p51-manage','p51-run1','p51-run2')}
 foreach($phase in $phases){
  $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.stdout.log');$stderr=Join-Path $dir ($phase+'.stderr.log')
  $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  $null=$p.Handle
  if(!$p.WaitForExit(300000)){$p.Kill();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr;throw "P51 timeout $phase; logs $dir"}
  $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
  $mark=switch($phase){'p51-seed'{'P51 SYNTHETIC SCHEMA5 PROJECTS AND SKILL FIXTURES SEED OK'} 'p51-manage'{'P51 MANAGEMENT OPEN CONTROLLED FOLDERS, REFRESH ADD/REMOVE AND CLEAR STALE SELECTION OK'} 'p51-run1'{'P51 PROJECT B, ROOTLESS GLOBAL/SYSTEM, OTHER KEY, PERSISTENT PREFERENCES AND PROVENANCE OK'} 'p51-run2'{'MANBO P51 OFFLINE UI PASS'}}
  if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet)){throw "P51 failed $phase exit=$($p.ExitCode); logs $dir"}
  Start-Sleep -Milliseconds 400
 }
 Write-Host "Synthetic P51 artifacts: $dir"
}finally{foreach($n in $previous.Keys){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')};Pop-Location}
