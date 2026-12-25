param([switch]$SkipBuild)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$prev=@{};foreach($n in $names){$prev[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source;$electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 if(!$SkipBuild){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'P63 build failed'}}
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 Write-Host "Test artifacts: $dir"
 $markers=@{'p51-seed'='P51 SYNTHETIC SCHEMA5 PROJECTS AND SKILL FIXTURES SEED OK';'p51-p63-browser'='P63_BROWSER_ELECTRON_OK';'p51-p63-browser-reopen'='P63_GLOBAL_DENY_REOPEN_OK'}
 foreach($phase in @('p51-seed','p51-p63-browser','p51-p63-browser-reopen')){
   $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.stdout.log');$stderr=Join-Path $dir ($phase+'.stderr.log')
   $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(180000)){throw "Timeout $phase, test PID $($p.Id), logs $dir"}
   $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
   if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $markers[$phase] -Quiet)){throw "Failed $phase exit=$($p.ExitCode), logs $dir"}
 }
}finally{foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$prev[$n],'Process')};Pop-Location}
