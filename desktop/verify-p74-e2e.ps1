param([string[]]$Phases=@('team-budget','team-routing','team','team-reopen','research','research-reopen','slow','slow-reopen','busy','accept','decline','ignore','race','denied','summary503','summary503-reopen','crash','crash-reopen','cancel','revoke','archive','logout','delete','prestop','dependent','pending','capacity','storage','artifact','unavailable','compact','exportwait','ordering','project','device-allow','device-deny','catalog','priority','realistic-rgb','realistic-rgb-reopen','realistic-rgba','realistic-rgba-reopen','terminal-success','terminal-success-reopen','terminal-unknown','terminal-unknown-reopen','terminal-http','terminal-silent','rotate-same','rotate-same-reopen','rotate-invalid','rotate-invalid-json','rotate-invalid-success','rotate-mismatch','rotate-transient','rotate-permission','rotate-logout','rotate-settings','rotate-race','rotate-durable-fail','rotate-long','rotate-long-reopen','envelope-long-device','envelope-long-device-reopen','envelope-object-key','envelope-object-key-reopen','envelope-split-key','envelope-duplicate-key','envelope-jpeg-key','envelope-webp-device','envelope-conflict-key','envelope-url-only-key','envelope-malformed-key','envelope-bad-magic-key','envelope-too-many-key','envelope-limit-key'),[string]$TestBuild)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
$env:TEMP='D:\Manbo-Test-Archive\p74-temp';[void][IO.Directory]::CreateDirectory($env:TEMP);$env:TMP=$env:TEMP
$env:BUN_INSTALL_CACHE_DIR='D:\App\Bun\cache'
$env:PATH='D:\App\Bun\v1.4.2;'+$env:PATH
$env:MANBO_TEST_NODE=(Get-Command node.exe -ErrorAction Stop).Source
$env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
if(!$TestBuild){
 $TestBuild=Join-Path $env:TEMP ('p74-build-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Path $TestBuild|Out-Null
 foreach($name in @('desktop','src','scripts','third_party')){Copy-Item -LiteralPath (Join-Path $root $name) -Destination $TestBuild -Recurse}
 Copy-Item -LiteralPath (Join-Path $root 'package.json'),(Join-Path $root 'tsconfig.json'),(Join-Path $root 'DOCUMENTATION.md') -Destination $TestBuild
 # The bundled release catalogue is checked against public release documents at build time.
 Get-ChildItem -LiteralPath $root -File -Filter 'RELEASE-*.md'|ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $TestBuild}
 New-Item -ItemType Junction -Path (Join-Path $TestBuild 'node_modules') -Target (Join-Path $root 'node_modules')|Out-Null
 Push-Location -LiteralPath $TestBuild;try{& node.exe desktop/verify-p74-stage.mjs $TestBuild;if($LASTEXITCODE){throw 'Failed isolated export boundary probe setup'};& bun.exe desktop/build.mjs;if($LASTEXITCODE){throw 'Failed fixture build'}}finally{Pop-Location}
}
$TestBuild=(Resolve-Path -LiteralPath $TestBuild).Path
if(!(Split-Path -Leaf $TestBuild).StartsWith('p74-build-') -or !(Test-Path -LiteralPath (Join-Path $TestBuild 'build\agent.exe'))){throw 'Only isolated test build roots permitted'}
Write-Host "P74 E2E build: $TestBuild"
foreach($phase in $Phases){
 if($phase -notmatch '^[a-z0-9-]+$'){throw 'bad phase'}
 if(!$phase.EndsWith('-reopen')){$dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'));[void][IO.Directory]::CreateDirectory($dir)}
 elseif(!$dir -or $last -ne $phase.Replace('-reopen','')){throw 'reopen must directly follow matching primary phase'}
 $env:MANBO_V6_TEST_PHASE='p74-e2e-'+$phase;$env:MANBO_P3_TEST_STORE=$dir;$stdout=Join-Path $dir ($phase+'.out');$stderr=Join-Path $dir ($phase+'.err')
 $p=Start-Process -FilePath $electron -WorkingDirectory $TestBuild -ArgumentList @('--force-device-scale-factor=1.5','--disable-background-networking','build') -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru;$null=$p.Handle
 if(!$p.WaitForExit(230000)){$p.Kill();throw "Timeout $phase $dir"};$p.Refresh()
 Get-Content -LiteralPath $stdout,$stderr -Encoding utf8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch "P74 E2E PASS $phase" -Quiet)){throw "Failed $phase exit $($p.ExitCode): $dir"}
 Write-Host "P74 evidence: $dir-evidence";$last=$phase
}
