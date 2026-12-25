param([switch]$SkipBuild)
# Offline acceptance; build/ only. Use a dedicated TEMP on the development drive.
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
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 if(!$SkipBuild){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'Build failed'}}
 foreach($phase in 'p682','p682-reopen'){
   $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.out');$stderr=Join-Path $dir ($phase+'.err')
   $p=Start-Process -FilePath $electron -ArgumentList @('build') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(540000)){$p.Kill();throw "P68.2 timed out. Isolated logs: $dir"}
   $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
   $mark=if($phase -eq 'p682'){'P682 DOCUMENT ACCEPTANCE OK'}else{'P682 REOPEN ACCEPTANCE OK'}
   if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet)){throw "P68.2 failed in $phase (exit $($p.ExitCode)). Isolated logs: $dir"}
   Start-Sleep -Milliseconds 350
 }
 Write-Host "P68.2 isolated evidence: ${dir}-evidence"
}finally{
 foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')}
 Pop-Location
}
