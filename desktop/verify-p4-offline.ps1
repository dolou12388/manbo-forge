# Isolated P4 test only: synthetic schema3 record, actual Electron / compiled SDK,
# local Git fixture, no actual credentials or production API.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_P4_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_P4_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$previous=@{}
foreach($name in $names){$previous[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
 if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_P4_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 if(!$env:MANBO_P4_SKIP_BUILD){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'P4 build failed'}}
 foreach($phase in 'seed','run1','run2','run3'){
  $env:MANBO_P4_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.stdout.log');$stderr=Join-Path $dir ($phase+'.stderr.log')
  $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  $null=$p.Handle
  if(!$p.WaitForExit(300000)){$p.Kill();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr;throw "P4 timeout $phase"}
  $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
  $expected=switch($phase){'run1'{73} 'run2'{1} default{0}}
  $mark=switch($phase){'seed'{'P4 SYNTHETIC SCHEMA3 AND LOCAL GIT SEED OK'} 'run1'{'P4 INTENTIONAL APP CRASH WHILE PATCH AWAITING APPROVAL OK'} 'run2'{'P4 INTENTIONAL MID-COMMIT CRASH AFTER FIRST DURABLE FILE OK'} 'run3'{'MANBO P4 OFFLINE UI PASS'}}
  if($p.ExitCode -ne $expected -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet)){throw "P4 failed $phase exit=$($p.ExitCode); logs $dir"}
  Start-Sleep -Milliseconds 400
 }
 Write-Host "Synthetic P4 artifacts: $dir"
}finally{foreach($name in $previous.Keys){[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')};Pop-Location}
