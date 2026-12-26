param([switch]$SkipBuild,[string[]]$Phases=@('p73-studio','p73-studio-reopen','p73-studio-device','p73-studio-failure','p73-studio-failure-reopen'))
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_TEST_NODE','MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE','TEMP','TMP')
$previous=@{}
foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 if(!$env:TEMP -or $env:TEMP -notmatch '^D:[\\/]'){$env:TEMP='D:\Manbo-Test-Archive\p73-temp'}
 [void][IO.Directory]::CreateDirectory($env:TEMP);$env:TMP=$env:TEMP
 $env:MANBO_TEST_NODE=(Get-Command node.exe -ErrorAction Stop).Source
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 if(!(Test-Path -LiteralPath $electron)){throw 'Prepare Electron before running integration tests.'}
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 if(!$SkipBuild){$bun=(Get-Command bun.exe -ErrorAction Stop).Source;& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'Build failed'}}
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($dir);$env:MANBO_P3_TEST_STORE=$dir
 foreach($phase in $Phases){
   $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.out');$stderr=Join-Path $dir ($phase+'.err')
   $p=Start-Process -FilePath $electron -ArgumentList @('--force-device-scale-factor=1.5','--disable-background-networking','build') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(540000)){$p.Kill();throw "P73 acceptance timed out: $dir"}
   $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
   $mark="P73 STUDIO OK $phase"
   if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet)){throw "Failed $phase, exit $($p.ExitCode). Evidence: $dir"}
 }
 Write-Host "P73 studio evidence: $dir-evidence"
}finally{foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')};Pop-Location}
