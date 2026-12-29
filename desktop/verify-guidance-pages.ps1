param([switch]$SkipBuild)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE')
$previous=@{};foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 if(!(Test-Path -LiteralPath $electron)){throw 'Prepare Electron before integration test.'}
 if($env:TEMP -notmatch '^D:[\\/]' -or $env:TMP -notmatch '^D:[\\/]'){throw 'Use dedicated D: TEMP/TMP for guidance pages fixture'}
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 if(!$SkipBuild){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'Build failed'}}
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 $env:MANBO_V6_TEST_PHASE='guidance-pages'
 $stdout=Join-Path $dir 'guidance-pages.out';$stderr=Join-Path $dir 'guidance-pages.err'
 $p=Start-Process -FilePath $electron -ArgumentList @('build') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(300000)){if(!$p.HasExited){$p.Kill()};Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8;throw "Guidance pages timed out. Isolated logs: $dir"}
 $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'GUIDANCE PAGES ACCEPTANCE OK' -Quiet) -or (Select-String -LiteralPath $stderr -SimpleMatch 'OFFLINE FIXTURE ERROR' -Quiet)){throw "Guidance pages failed exit=$($p.ExitCode). Logs: $dir"}
 Write-Host "Guidance pages report: $dir\guidance-pages-report.json"
}finally{
 foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')}
 Pop-Location
}
