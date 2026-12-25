param([switch]$SkipBuild,[switch]$ClockOnly)
# P71 actual Electron + SDK isolated acceptance. The first phase deliberately
# crashes after an unapproved claim. Clock/fault uses a separate fresh profile.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE')
$previous=@{}
foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 if(!(Test-Path -LiteralPath $electron)){throw 'Prepare project Electron before integration tests.'}
 if($env:TEMP -notmatch '^D:[\\/]'){throw 'Use a dedicated D: TEMP/TMP for P71 fixture'}
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 if(!$SkipBuild){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'Build failed'}}
 $phases=if($ClockOnly){@('p71-schedules-clock')}else{@('p71-schedules','p71-schedules-reopen','p71-schedules-clock')}
 $dir=$null
 foreach($phase in $phases){
   if($phase -ne 'p71-schedules-reopen'){
     $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
     New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
   }
   $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.out');$stderr=Join-Path $dir ($phase+'.err')
   $p=Start-Process -FilePath $electron -ArgumentList @('build') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(540000)){$p.Kill();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8;throw "P71 timed out. Isolated logs: $dir"}
   $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
   $mark=switch($phase){'p71-schedules'{'P71 SCHEDULE CRASH FIXTURE READY'} 'p71-schedules-reopen'{'P71 SCHEDULE REOPEN ACCEPTANCE OK'} 'p71-schedules-clock'{'P71 SCHEDULE CLOCK AND DISK ACCEPTANCE OK'}}
   $expectedExit=if($phase -eq 'p71-schedules'){73}else{0}
   if($p.ExitCode -ne $expectedExit -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet) -or (Select-String -LiteralPath $stderr -SimpleMatch 'OFFLINE FIXTURE ERROR' -Quiet)){
      throw "P71 failed in $phase (exit $($p.ExitCode)). Isolated logs: $dir"
   }
   Write-Host "Phase evidence: ${dir}-evidence"
   Start-Sleep -Milliseconds 500
 }
 Write-Host 'P71 actual isolated schedule acceptance OK'
}finally{
 foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')}
 Pop-Location
}
