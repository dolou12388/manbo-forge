param([switch]$SkipBuild,[switch]$UIOnly,[string]$EvidenceRoot='D:\Manbo-Test-Archive\p75-document-reference-evidence')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
if(!(Test-Path -LiteralPath $EvidenceRoot)){New-Item -ItemType Directory -Path $EvidenceRoot|Out-Null}
$EvidenceRoot=(Resolve-Path -LiteralPath $EvidenceRoot).Path
if($EvidenceRoot -notmatch '^D:\\'){throw 'Evidence must be isolated on D:'}
$names=@('TEMP','TMP','MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE','FORGE_LARGE_REFS_UI_ONLY')
$previous=@{}
foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
  $bun='D:\App\Bun\v1.4.2\bun.exe'
  $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
  if(!(Test-Path -LiteralPath $electron)){throw 'Prepare project Electron before integration tests.'}
  $env:TEMP=$EvidenceRoot;$env:TMP=$EvidenceRoot
  $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
  if($UIOnly){$env:FORGE_LARGE_REFS_UI_ONLY='1'}else{Remove-Item Env:FORGE_LARGE_REFS_UI_ONLY -ErrorAction SilentlyContinue}
  Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $dir=Join-Path $EvidenceRoot ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
  if(!$SkipBuild){
    if($UIOnly){& $bun desktop/build.mjs --ui}else{& $bun desktop/build.mjs}
    if($LASTEXITCODE -ne 0){throw 'Build failed'}
  }
  foreach($phase in 'large-file-refs','large-file-refs-reopen'){
    $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.out');$stderr=Join-Path $dir ($phase+'.err')
    $p=Start-Process -FilePath $electron -ArgumentList @('build') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
    $null=$p.Handle
    if(!$p.WaitForExit(260000)){$p.Kill();throw "Large-file acceptance timed out. Isolated logs: $dir"}
    $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
    if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch "LARGE FILE REFS ACCEPTANCE OK $phase" -Quiet)){throw "Large-file acceptance failed in $phase (exit $($p.ExitCode)). Isolated logs: $dir"}
    Start-Sleep -Milliseconds 350
  }
  Write-Host "Large-file isolated evidence: $dir-evidence"
}finally{
  foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')}
  Pop-Location
}
