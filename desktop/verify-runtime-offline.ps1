# Synthetic test profile only; does not launch installed app or call live APIs.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_P3_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$previous=@{}
foreach ($name in $names){$previous[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
Push-Location -LiteralPath $root
try{
  $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
  $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
  if(!(Test-Path -LiteralPath $bun) -or !(Test-Path -LiteralPath $electron)){throw 'Local Bun/Electron unavailable'}
  $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1'
  Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
  $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  $env:MANBO_P3_TEST_STORE=$dir
  if(!$env:MANBO_P3_SKIP_BUILD){
    & $bun desktop/build.mjs
    if($LASTEXITCODE -ne 0){throw 'Candidate build failed'}
  }
  foreach($phase in 'seed','run1','run2'){
    $env:MANBO_P3_TEST_PHASE=$phase
    $stdout=Join-Path $dir ($phase+'.stdout.log')
    $stderr=Join-Path $dir ($phase+'.stderr.log')
    $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
    $null=$p.Handle
    if(!$p.WaitForExit(240000)){$p.Kill();Get-Content -LiteralPath $stdout,$stderr -ErrorAction SilentlyContinue;throw "P3 test timeout: $phase"}
    $p.Refresh()
    Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
    $expected=if($phase -eq 'run1'){73}else{0}
    $marker=switch($phase){'seed'{'P3 SYNTHETIC V0.3.0 SEED OK'} 'run1'{'P3 ABRUPT APP EXIT WITH DURABLE PENDING APPROVAL OK'} 'run2'{'MANBO P3 OFFLINE RUNTIME UI PASS'}}
    if($p.ExitCode -ne $expected -or !(Select-String -LiteralPath $stdout -SimpleMatch $marker -Quiet)){
      throw "P3 test failed in $phase (exit $($p.ExitCode)); isolated logs: $dir"
    }
    Start-Sleep -Milliseconds 400
  }
  Write-Host "Synthetic P3 artifacts: $dir"
}finally{
  foreach($name in $previous.Keys){[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')}
  Pop-Location
}
